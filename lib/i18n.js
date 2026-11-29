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

/** Formatting helpers bound to a language, shared by views and the JSON API. */
function formatters(lang) {
    // No thousands separators: Finnish uses a space ("1 500"), which would not survive
    // being put back into a form field and parsed again.
    const numberFormat = new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: false });
    return {
        formatNumber: (n) => (n == null ? '' : numberFormat.format(n)),
        // Dates are "YYYY-MM-DD"; noon avoids any DST edge when building the Date.
        formatDate: (iso, options = { weekday: 'long', day: 'numeric', month: 'numeric' }) =>
            new Intl.DateTimeFormat(lang, options).format(new Date(`${iso}T12:00:00`)),
    };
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
    resolveLanguage,
};
