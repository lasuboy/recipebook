// Splits an ingredient line such as "1 prk (3,3 dl) kuohukermaa" or "690G Passata" into
// amount, unit, name and note. Recipe sites only give the whole line as text, so this is a
// best guess; the user checks the result in the form before saving.
const { inlineText } = require('./text');

// Known units, matched case-insensitively ("690G" -> "g"). Finnish words include the
// partitive forms used after numbers ("2 rasiaa").
const UNITS = [
    // metric
    'mg', 'g', 'kg', 'ml', 'cl', 'dl', 'l',
    // Finnish abbreviations
    'rkl', 'tl', 'mm', 'kpl', 'prk', 'pkt', 'pss', 'tlk', 'rs', 'ps', 'plo', 'nippu', 'nippua',
    // Finnish words
    'rasia', 'rasiaa', 'purkki', 'purkkia', 'pussi', 'pussia', 'paketti', 'pakettia', 'pullo', 'pulloa',
    'tölkki', 'tölkkiä', 'ruukku', 'ruukkua', 'oksa', 'oksaa', 'viipale', 'viipaletta', 'siivu', 'siivua',
    'pala', 'palaa', 'levy', 'levyä', 'annos', 'annosta', 'kourallinen', 'kourallista', 'ripaus',
    'hyppysellinen', 'teelusikallinen', 'ruokalusikallinen',
    // English
    'cup', 'cups', 'tbsp', 'tsp', 'tablespoon', 'tablespoons', 'teaspoon', 'teaspoons', 'oz', 'ounce',
    'ounces', 'lb', 'lbs', 'pound', 'pounds', 'pinch', 'handful', 'can', 'cans', 'clove', 'cloves',
    'slice', 'slices', 'piece', 'pieces', 'pc', 'pcs', 'package', 'packages', 'pkg', 'bunch', 'bunches',
];
const UNIT_SET = new Set(UNITS);

const UNICODE_FRACTIONS = {
    '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5',
    '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};

const NUMBER = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?`;
// amount, optional range ("2-3", "2–3"), then the rest
const QUANTITY_RE = new RegExp(String.raw`^(${NUMBER})(?:\s*[-–]\s*(${NUMBER}))?\s*(.*)$`);

function toNumber(text) {
    const value = text.trim().replace(',', '.');
    const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(value);
    if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    const fraction = /^(\d+)\/(\d+)$/.exec(value);
    if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : NaN;
    return Number(value);
}

function normalizeFractions(text) {
    // "1½" -> "1 1/2", "½" -> "1/2"
    return text.replace(/(\d?)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (match, whole, fraction) =>
        (whole ? whole + ' ' : '') + UNICODE_FRACTIONS[fraction]
    );
}

function joinNotes(...notes) {
    const text = notes.filter(Boolean).join(', ');
    return text || null;
}

/**
 * @returns {{ quantity: number|null, unit: string|null, name: string, note: string|null, original: string }}
 */
function parseIngredientLine(line) {
    const original = inlineText(line);
    // Leading "+", "-", "*" or "•" are list markers ("+suolaa ja pippuria").
    let text = normalizeFractions(original.replace(/^[+\-*•·]\s*/, ''));

    let quantity = null;
    let unit = null;
    const notes = [];

    // "n. 2 dl", "noin 2 dl", "ca. 2 dl", "about 2 cups": keep the word as a note.
    const approx = /^(n\.|noin|n|ca\.?|about|approx\.?)\s+(?=\d)/i.exec(text);
    if (approx) {
        notes.push(approx[1]);
        text = text.slice(approx[0].length);
    }

    const match = QUANTITY_RE.exec(text);
    if (match) {
        const [, first, second, rest] = match;
        quantity = toNumber(first);
        if (second) notes.push(`${first}–${second}`.replace(/\./g, ','));
        text = rest;

        // The unit may be glued to the number ("1tl") and is matched as a whole word.
        const unitMatch = /^([a-zåäö]+)\.?(?=\s|\(|,|$)/i.exec(text);
        if (unitMatch && UNIT_SET.has(unitMatch[1].toLowerCase())) {
            unit = unitMatch[1].toLowerCase();
            text = text.slice(unitMatch[0].length);
        }

        // Some sites write "0 kg" for "as much as needed": keep only the name.
        if (!(quantity > 0) || !Number.isFinite(quantity)) {
            quantity = null;
            unit = null;
        }
    }

    // Text in parentheses becomes a note: "(à 200 g) tuorejuustoa" -> note "à 200 g".
    text = text.replace(/\(([^()]*)\)/g, (m, inner) => {
        if (inner.trim()) notes.push(inner.trim());
        return ' ';
    }).replace(/\s+/g, ' ').trim();

    // "tomatoes, chopped" -> name "tomatoes", note "chopped"
    let name = text;
    const comma = text.indexOf(',');
    if (comma > 0) {
        name = text.slice(0, comma).trim();
        notes.push(text.slice(comma + 1).trim());
    }

    // Finnish preparation words at the end ("valkosipulinkynttä hienonnettuna",
    // "kuorta raastettuna") go to the note. These participles end in -ttuna/-ttynä
    // (or -tuina/-tyinä in plural); a long stem avoids catching ordinary words.
    const preparation = /\s+([a-zåäö]{4,}(?:ttuna|ttynä|ttuina|ttyinä))$/i.exec(name);
    if (preparation) {
        name = name.slice(0, preparation.index).trim();
        notes.unshift(preparation[1].toLowerCase());
    }

    if (!name) {
        // Nothing left for a name: fall back to the whole line so no information is lost.
        return { quantity: null, unit: null, name: original.slice(0, 200), note: null, original };
    }

    return {
        quantity,
        unit,
        name: name.slice(0, 200),
        note: joinNotes(...notes)?.slice(0, 200) ?? null,
        original,
    };
}

module.exports = {
    parseIngredientLine,
};
