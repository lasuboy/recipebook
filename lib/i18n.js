const fs = require('fs');
const path = require('path');

const LOCALES_DIR = path.join(__dirname, '..', 'locales');
const FALLBACK = 'en';

// Every locales/<code>.json file is a supported language; add a file to add a language.
const catalogs = Object.fromEntries(
    fs.readdirSync(LOCALES_DIR)
        .filter((file) => file.endsWith('.json'))
        .map((file) => [
            path.basename(file, '.json'),
            JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, file), 'utf8')),
        ])
);
const SUPPORTED = Object.keys(catalogs);
const DEFAULT_LANG = SUPPORTED.includes(process.env.DEFAULT_LANG) ? process.env.DEFAULT_LANG : FALLBACK;

function lookup(catalog, key) {
    return key.split('.').reduce((node, part) => (node == null ? undefined : node[part]), catalog);
}

/**
 * Returns a t(key, vars) function; "{name}" placeholders are replaced from vars.
 * A catalog entry may be { "one": "...", "other": "..." }; the form is then chosen
 * with Intl.PluralRules from vars.count.
 */
function translator(lang) {
    const plurals = new Intl.PluralRules(lang);
    return function t(key, vars = {}) {
        let text = lookup(catalogs[lang], key) ?? lookup(catalogs[FALLBACK], key);
        if (text && typeof text === 'object' && 'other' in text) {
            text = text[plurals.select(Number(vars.count))] ?? text.other;
        }
        if (typeof text !== 'string') return key;
        return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
    };
}

function readCookie(req, name) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
        const [key, ...rest] = part.trim().split('=');
        if (key === name) return decodeURIComponent(rest.join('='));
    }
    return null;
}

/** Picks a language from ?lang=, the "lang" cookie, or Accept-Language, in that order. */
function resolveLanguage(req) {
    const candidates = [req.query?.lang, readCookie(req, 'lang')];
    for (const lang of candidates) {
        if (SUPPORTED.includes(lang)) return lang;
    }
    return req.acceptsLanguages(...SUPPORTED) || DEFAULT_LANG;
}

// Dates and numbers are formatted from the "format" section of the locale files, not
// with Intl.DateTimeFormat or Intl.NumberFormat: the Node.js inside the Linux executable
// carries English locale data only, so Intl would show Finnish users English weekdays and
// US dates there. A language without its own "format" section uses English formats.
function formatData(lang) {
    return { ...catalogs[FALLBACK].format, ...catalogs[lang]?.format };
}

function fill(pattern, values) {
    return pattern.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
}

/** Formatting helpers bound to a language, shared by views and the JSON API. */
function formatters(lang) {
    const format = formatData(lang);
    return {
        // At most two decimals and no thousands separators: Finnish uses a space
        // ("1 500"), which would not survive being put back into a form field and parsed again.
        formatNumber: (n) => {
            if (n == null || !Number.isFinite(Number(n))) return '';
            const rounded = Math.round(Number(n) * 100) / 100;
            return String(Object.is(rounded, -0) ? 0 : rounded).replace('.', format.decimal);
        },
        /**
         * Formats a "YYYY-MM-DD" date. Options follow Intl.DateTimeFormat's names but only
         * these combinations: weekday ("long"/"short") alone, day + month (+ year), or a
         * weekday with day + month. The default is a long weekday with day and month.
         */
        formatDate: (iso, options = { weekday: 'long', day: 'numeric', month: 'numeric' }) => {
            const [year, month, day] = String(iso).split('-').map(Number);
            // Monday = 0, like the weekday lists in the locale files.
            const weekdayIndex = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
            const date = options.day || options.month
                ? fill(options.year ? format.dayMonthYear : format.dayMonth, { day, month, year })
                : null;
            if (!options.weekday) return date ?? fill(format.dayMonthYear, { day, month, year });
            const short = options.weekday === 'short';
            if (!date) return (short ? format.weekdaysShort : format.weekdays)[weekdayIndex];
            const weekday = (short ? format.weekdaysShort : format.weekdaysWithDate)[weekdayIndex];
            return fill(format.weekdayDate, { weekday, date });
        },
    };
}

// Sort key: lower case, accents removed, and å, ä, ö after z as in the Finnish and
// Swedish alphabets. The characters after "z" in ASCII stand in for them.
function sortKey(text) {
    return String(text ?? '').normalize('NFC').toLocaleLowerCase()
        .replace(/å/g, '{').replace(/ä/g, '|').replace(/ö/g, '}')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Compares texts for sorting names, ignoring case and accents, with å, ä and ö last.
 * Used instead of localeCompare(…, 'fi'), which needs locale data the executable lacks.
 */
function compareText(a, b) {
    const left = sortKey(a);
    const right = sortKey(b);
    return left < right ? -1 : left > right ? 1 : 0;
}

function middleware(req, res, next) {
    const lang = resolveLanguage(req);
    req.lang = lang;
    req.t = translator(lang);
    Object.assign(res.locals, { lang, t: req.t, languages: SUPPORTED }, formatters(lang));
    next();
}

module.exports = {
    SUPPORTED,
    middleware,
    translator,
    formatters,
    compareText,
    resolveLanguage,
};
