// Finds schema.org Recipe data (JSON-LD) in a page and converts it to the recipe form's
// fields. Most recipe sites include this data for search engines.
// See https://schema.org/Recipe and https://developers.google.com/search/docs/appearance/structured-data/recipe
const { htmlToText, inlineText } = require('./text');
const { parseIngredientLine } = require('./ingredients');

const LD_JSON_RE = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;

function parseJson(text) {
    const cleaned = text.trim()
        .replace(/^<!--/, '').replace(/-->$/, '')
        .replace(/^\/\*\s*<!\[CDATA\[\s*\*\//, '').replace(/\/\*\s*\]\]>\s*\*\/$/, '')
        .trim();
    try {
        return JSON.parse(cleaned);
    } catch {
        // Some sites put raw line breaks inside strings, which JSON does not allow.
        try {
            return JSON.parse(cleaned.replace(/[\r\n\t]+/g, ' '));
        } catch {
            return null;
        }
    }
}

function hasType(node, type) {
    const types = [].concat(node?.['@type'] ?? []);
    return types.some((t) => String(t).replace(/^.*[/:]/, '').toLowerCase() === type.toLowerCase());
}

/** Depth-first search through JSON-LD (arrays, @graph, mainEntity, ...) for a Recipe node. */
function findRecipeNode(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 8) return null;
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = findRecipeNode(item, depth + 1);
            if (found) return found;
        }
        return null;
    }
    if (hasType(value, 'Recipe')) return value;
    for (const child of Object.values(value)) {
        const found = findRecipeNode(child, depth + 1);
        if (found) return found;
    }
    return null;
}

function findRecipe(html) {
    for (const match of html.matchAll(LD_JSON_RE)) {
        const node = findRecipeNode(parseJson(match[1]));
        if (node) return node;
    }
    return null;
}

/** ISO 8601 duration ("PT1H30M", "P0DT2H") to whole minutes, or null. */
function durationMinutes(value) {
    const match = /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i
        .exec(String(value ?? '').trim());
    if (!match) return null;
    const [, d = 0, h = 0, m = 0, s = 0] = match;
    const minutes = Math.round(Number(d) * 1440 + Number(h) * 60 + Number(m) + Number(s) / 60);
    return minutes > 0 ? minutes : null;
}

function totalMinutes(node) {
    const total = durationMinutes(node.totalTime);
    if (total) return total;
    const sum = (durationMinutes(node.prepTime) ?? 0) + (durationMinutes(node.cookTime) ?? 0);
    return sum > 0 ? sum : null;
}

/** recipeYield may be 4, "4", "4 annosta", "8, 8 annosta" or ["4", "4 servings"]. */
function portions(value) {
    for (const item of [].concat(value ?? [])) {
        const match = /\d+/.exec(String(item));
        if (match && Number(match[0]) > 0 && Number(match[0]) <= 1000) return Number(match[0]);
    }
    return null;
}

/** Flattens recipeInstructions (text, HowToStep, HowToSection, ItemList) to lines. */
function instructionLines(value, depth = 0) {
    if (value == null || depth > 5) return [];
    if (typeof value === 'string') return htmlToText(value).split('\n');
    if (Array.isArray(value)) return value.flatMap((item) => instructionLines(item, depth + 1));
    if (typeof value === 'object') {
        if (hasType(value, 'HowToSection') || value.itemListElement) {
            const heading = value.name ? [`${inlineText(value.name)}:`] : [];
            return [...heading, ...instructionLines(value.itemListElement, depth + 1)];
        }
        return instructionLines(value.text ?? value.name ?? '', depth + 1);
    }
    return [];
}

function ingredientLines(node) {
    const list = node.recipeIngredient ?? node.ingredients ?? [];
    return [].concat(list)
        .flatMap((item) => (typeof item === 'string' ? htmlToText(item).split('\n') : []))
        .map((line) => line.trim())
        .filter(Boolean);
}

/**
 * Converts a page to recipe form values. Returns null if the page has no recipe data.
 * `warnings` lists i18n key suffixes (recipe.import.warnings.*) for missing parts.
 */
function extractRecipe(html, sourceUrl) {
    const node = findRecipe(html);
    if (!node) return null;

    const ingredients = ingredientLines(node).slice(0, 100).map(parseIngredientLine);
    const preparation = instructionLines(node.recipeInstructions)
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');

    const values = {
        name: inlineText(node.name).slice(0, 200),
        description: htmlToText(node.description) || null,
        preptime_minutes: totalMinutes(node),
        portions: portions(node.recipeYield),
        preparation,
        source: sourceUrl,
        ingredients: ingredients.map(({ quantity, unit, name, note, original }) => ({
            quantity, unit, name, note, original,
        })),
    };

    const warnings = [];
    if (!values.name) warnings.push('noName');
    if (!ingredients.length) warnings.push('noIngredients');
    if (!preparation) warnings.push('noInstructions');

    return { values, warnings };
}

module.exports = {
    extractRecipe,
    durationMinutes,
    portions,
};
