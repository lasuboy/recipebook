// Random week planner: picks recipes for chosen days, filtered by ingredients.
// Nothing here writes to the database; saving goes through models/menu.js.
const { db } = require('../db');
const menu = require('./menu');
const dates = require('../lib/dates');

const MAX_TERMS = 20;

function fold(text) {
    return String(text ?? '').toLocaleLowerCase();
}

/** Lowercased text with every non-letter/digit turned into a single space. */
function words(text) {
    return fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** "kana, Sipuli,, kana" -> ["kana", "sipuli"] */
function parseTerms(value) {
    const list = [].concat(value ?? []).join(',').split(/[,;\n]/);
    return [...new Set(list.map((t) => words(t)).filter(Boolean))].slice(0, MAX_TERMS);
}

/**
 * True if a word in the ingredient name starts with the term, so Finnish inflections
 * still match: "sipuli" matches "Sipulia" but not "valkosipulinkynttä".
 * Multi-word terms ("kanan paisti") must match consecutive word starts.
 */
function termMatches(ingredientName, term) {
    const haystack = ` ${words(ingredientName)}`;
    if (haystack.includes(` ${term}`)) return true;
    // Finnish words ending in -i often change stem when inflected (lohi -> lohta, lohen),
    // so also try the stem without the final "i". Excludes may be allergies; missing a
    // match is worse than one extra match, which the page shows to the user anyway.
    return term.length >= 4 && term.endsWith('i') && haystack.includes(` ${term.slice(0, -1)}`);
}

/**
 * Filters all recipes by ingredient terms.
 * include: recipe must contain an ingredient matching any term (mode "any") or every term (mode "all").
 *          An alternative ingredient counts ("sitruuna- tai limemehua" matches "lime").
 * exclude: recipe must not need an ingredient matching any of these terms. A row whose
 *          alternative avoids every excluded term does not block the recipe.
 * Returns { candidates: [{id, name, ...}], matches: { term: [ingredient names] } }.
 */
function filterRecipes({ include = [], exclude = [], mode = 'any' } = {}) {
    const recipes = db.prepare('SELECT id, name, preptime_minutes, portions FROM recipes ORDER BY id').all();
    const links = db.prepare(`
        SELECT ri.recipe_id, ri.id AS row_id, i.name FROM recipe_ingredients ri
        JOIN ingredients i ON i.id = ri.ingredient_id
        UNION ALL
        SELECT ri.recipe_id, ri.id, i.name FROM recipe_ingredient_alternatives a
        JOIN recipe_ingredients ri ON ri.id = a.recipe_ingredient_id
        JOIN ingredients i ON i.id = a.ingredient_id
    `).all();

    // recipe id -> Map(row id -> [the row's ingredient and its alternatives])
    const rowsByRecipe = new Map();
    for (const { recipe_id: id, row_id: rowId, name } of links) {
        if (!rowsByRecipe.has(id)) rowsByRecipe.set(id, new Map());
        const rows = rowsByRecipe.get(id);
        if (!rows.has(rowId)) rows.set(rowId, []);
        rows.get(rowId).push(name);
    }

    const matches = {};
    const allNames = [...new Set(links.map((l) => l.name))];
    for (const term of [...include, ...exclude]) {
        matches[term] = allNames.filter((name) => termMatches(name, term)).sort().slice(0, 10);
    }

    const isExcluded = (name) => exclude.some((term) => termMatches(name, term));
    const hasTerm = (rows, term) => rows.some((options) => options.some((name) => termMatches(name, term)));
    const candidates = recipes.filter((recipe) => {
        const rows = [...(rowsByRecipe.get(recipe.id)?.values() ?? [])];
        if (rows.some((options) => options.every(isExcluded))) return false;
        if (include.length === 0) return true;
        return mode === 'all'
            ? include.every((term) => hasTerm(rows, term))
            : include.some((term) => hasTerm(rows, term));
    });

    return { candidates, matches };
}

/** Fisher–Yates shuffle on a copy; `rng` is injectable for tests. */
function shuffle(list, rng = Math.random) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

/**
 * Builds the week's rows. Each row has a status:
 *   "planned"  – the menu already has this meal that day (existing: the entry), untouched
 *   "leftover" – covered by leftovers of an earlier pick in this plan (from: that row's date)
 *   "off"      – day not selected for planning
 *   "picked"   – recipeId chosen (kept: true if the user locked it)
 *   "empty"    – selected, but no matching recipe was left
 *
 * @param start    Monday, "YYYY-MM-DD"
 * @param selected Set of dates to fill
 * @param kept     { date: { recipeId, leftovers } } rows the user locked or changed
 * @param existing Map date -> menu entry for days that already have this meal
 * @param avoid    recipe ids not to pick at random (e.g. already on the menu this week)
 */
function planWeek({ start, selected, candidates, kept = {}, existing = new Map(), avoid = new Set(), rng = Math.random }) {
    const keptIds = new Set(Object.values(kept).map((k) => k.recipeId));
    const pool = shuffle(candidates.filter((c) => !avoid.has(c.id) && !keptIds.has(c.id)), rng);

    const rows = [];
    let coveredUntil = null; // last date covered by leftovers
    let coveredFrom = null;
    for (let i = 0; i < 7; i++) {
        const date = dates.addDays(start, i);
        let row;
        if (existing.has(date)) {
            row = { date, status: 'planned', existing: existing.get(date) };
        } else if (coveredUntil && date <= coveredUntil) {
            row = { date, status: 'leftover', from: coveredFrom };
        } else if (!selected.has(date)) {
            row = { date, status: 'off' };
        } else if (kept[date]) {
            row = { date, status: 'picked', recipeId: kept[date].recipeId, leftovers: kept[date].leftovers, kept: true };
        } else {
            const next = pool.shift();
            row = next
                ? { date, status: 'picked', recipeId: next.id, leftovers: 0, kept: false }
                : { date, status: 'empty' };
        }
        if (row.status === 'picked' && row.leftovers > 0) {
            coveredFrom = row;
            coveredUntil = dates.addDays(date, row.leftovers);
        }
        rows.push(row);
    }
    return rows;
}

/** Days of the week that already have `meal` planned (cooked or as leftovers), and the recipes used. */
function existingForWeek(start, meal) {
    const existing = new Map();
    const usedRecipeIds = new Set();
    for (const day of menu.days(start, 7)) {
        for (const entry of day.entries) {
            if (entry.recipe_id) usedRecipeIds.add(entry.recipe_id);
            if (entry.meal === meal && !existing.has(day.date)) existing.set(day.date, entry);
        }
    }
    return { existing, usedRecipeIds };
}

module.exports = {
    parseTerms,
    termMatches,
    filterRecipes,
    shuffle,
    planWeek,
    existingForWeek,
};
