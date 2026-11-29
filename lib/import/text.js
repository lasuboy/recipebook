// Text clean-up shared by the importer: HTML entities, tags and whitespace.

const NAMED_ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    auml: 'ä', ouml: 'ö', aring: 'å', Auml: 'Ä', Ouml: 'Ö', Aring: 'Å', uuml: 'ü', Uuml: 'Ü',
    eacute: 'é', egrave: 'è', aacute: 'á', agrave: 'à', ccedil: 'ç', ntilde: 'ñ', szlig: 'ß',
    hellip: '…', ndash: '–', mdash: '—', deg: '°', reg: '®', copy: '©', trade: '™',
    frac12: '½', frac14: '¼', frac34: '¾', times: '×', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
};

function decodeOnce(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (match, entity) => {
        if (entity[0] === '#') {
            const code = entity[1] === 'x' || entity[1] === 'X'
                ? parseInt(entity.slice(2), 16)
                : parseInt(entity.slice(1), 10);
            return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
        }
        return NAMED_ENTITIES[entity] ?? match;
    });
}

/** Decodes HTML entities. Repeats because some sites encode twice ("&amp;gt;"). */
function decodeEntities(text) {
    let current = String(text ?? '');
    for (let i = 0; i < 3; i++) {
        const next = decodeOnce(current);
        if (next === current) break;
        current = next;
    }
    return current;
}

/**
 * Converts a value that may contain HTML into plain text. Block-level tags and <br>
 * become line breaks; other tags are removed.
 */
function htmlToText(value) {
    if (value == null) return '';
    // Only things that look like real tags are removed, so text such as "< 50 °C" survives.
    const TAG = /<\/?[a-z][a-z0-9]*\b[^<>]*>/gi;
    const stripTags = (text) => text
        .replace(/<\s*br\s*\/?>/gi, '\n')
        .replace(/<\/?\s*(p|div|li|h[1-6])\b[^<>]*>/gi, '\n')
        .replace(TAG, '');
    // Strip tags, decode entities, then strip again for tags that were themselves encoded.
    return stripTags(decodeEntities(stripTags(String(value))))
        .replace(/ /g, ' ')
        .split('\n')
        .map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
        .join('\n')
        .replace(/\n{2,}/g, '\n')
        .trim();
}

/** Plain text on a single line. */
function inlineText(value) {
    return htmlToText(value).replace(/\s*\n\s*/g, ' ').trim();
}

module.exports = {
    decodeEntities,
    htmlToText,
    inlineText,
};
