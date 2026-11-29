const { db } = require('../db');

const MAX_TEXT = 20000;
const MAX_ALTERNATIVES = 5;

// Escape LIKE wildcards so a search for "50%" matches literally.
function likePattern(word) {
    return '%' + word.toLocaleLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

// Accepts "1.5", "1,5", "1/2" and "1 1/2". Returns null for empty, NaN for invalid.
function parseQuantity(raw) {
    const text = String(raw ?? '').trim().replace(',', '.');
    if (text === '') return null;
    const mixed = text.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    const fraction = text.match(/^(\d+)\/(\d+)$/);
    if (fraction) return Number(fraction[1]) / Number(fraction[2]);
    return /^\d*\.?\d+$/.test(text) ? Number(text) : NaN;
}

function parsePositiveInt(raw) {
    const text = String(raw ?? '').trim();
    if (text === '') return null;
    return /^\d+$/.test(text) && Number(text) > 0 ? Number(text) : NaN;
}

function cleanText(raw, max = MAX_TEXT) {
    const text = String(raw ?? '').trim();
    return text === '' ? null : text.slice(0, max);
}

// qs turns ingredients[0][name]=... into an array, but into an object once an index
// exceeds its array limit (20). Object.values keeps numeric key order in both cases.
function toList(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : Object.values(value);
}

/**
 * Alternative ingredient names from a comma-separated string or a list, without blanks,
 * duplicates (case-insensitive) or the row's own ingredient.
 */
function parseAlternatives(raw, mainName) {
    const parts = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
    const seen = new Set(mainName ? [mainName.toLocaleLowerCase()] : []);
    const result = [];
    for (const part of parts) {
        const name = cleanText(part, 200);
        if (!name || seen.has(name.toLocaleLowerCase())) continue;
        seen.add(name.toLocaleLowerCase());
        result.push(name);
    }
    return result.slice(0, MAX_ALTERNATIVES);
}

/**
 * Validates raw form/JSON input. Returns { values, errors } where errors maps a field
 * name to an i18n key. `values` is also suitable for re-rendering the form.
 */
function validate(input) {
    const errors = {};
    const values = {
        name: cleanText(input.name, 200),
        description: cleanText(input.description),
        preptime_minutes: parsePositiveInt(input.preptime_minutes),
        portions: parsePositiveInt(input.portions),
        preparation: cleanText(input.preparation),
        source: cleanText(input.source, 1000),
        ingredients: [],
    };

    if (!values.name) errors.name = 'errors.required';
    if (!values.preparation) errors.preparation = 'errors.required';
    if (Number.isNaN(values.preptime_minutes)) errors.preptime_minutes = 'errors.positiveInteger';
    if (Number.isNaN(values.portions)) errors.portions = 'errors.positiveInteger';

    for (const row of toList(input.ingredients)) {
        const name = cleanText(row?.name, 200);
        const rawQuantity = String(row?.quantity ?? '').trim();
        const unit = cleanText(row?.unit, 50);
        const note = cleanText(row?.note, 200);
        const alternatives = parseAlternatives(row?.alternatives, name);
        if (!name && !rawQuantity && !unit && !note && !alternatives.length) continue; // blank row
        const quantity = parseQuantity(rawQuantity);
        const item = { name, quantity, quantity_input: rawQuantity, unit, note, alternatives };
        if (!name) item.error = 'errors.ingredientName';
        else if (Number.isNaN(quantity) || quantity === 0) item.error = 'errors.quantity';
        values.ingredients.push(item);
    }

    if (values.ingredients.length === 0) errors.ingredients = 'errors.noIngredients';
    else if (values.ingredients.some((i) => i.error)) errors.ingredients = 'errors.ingredientRows';

    return { values, errors };
}

const findIngredient = db.prepare('SELECT id FROM ingredients WHERE fold(name) = fold(?)');
const insertIngredient = db.prepare('INSERT INTO ingredients (name) VALUES (?)');
const insertRecipeIngredient = db.prepare(`
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit, note, position)
    VALUES (?, ?, ?, ?, ?, ?)
`);
const insertAlternative = db.prepare(`
    INSERT INTO recipe_ingredient_alternatives (recipe_ingredient_id, ingredient_id, position)
    VALUES (?, ?, ?)
`);
// Alternatives go with their rows through ON DELETE CASCADE.
const deleteRecipeIngredients = db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?');
// Ingredients no recipe uses any more would otherwise linger in autocomplete forever.
const deleteUnusedIngredients = db.prepare(`
    DELETE FROM ingredients
    WHERE id NOT IN (SELECT ingredient_id FROM recipe_ingredients)
      AND id NOT IN (SELECT ingredient_id FROM recipe_ingredient_alternatives)
`);

function ingredientId(name) {
    // fold() instead of COLLATE NOCASE so "Äyriäinen" and "äyriäinen" are the same ingredient.
    const existing = findIngredient.get(name);
    return existing ? existing.id : insertIngredient.run(name).lastInsertRowid;
}

function writeIngredients(recipeId, ingredients) {
    deleteRecipeIngredients.run(recipeId);
    ingredients.forEach((item, index) => {
        const rowId = insertRecipeIngredient.run(
            recipeId, ingredientId(item.name), item.quantity, item.unit, item.note, index + 1
        ).lastInsertRowid;
        (item.alternatives ?? []).forEach((name, altIndex) => {
            insertAlternative.run(rowId, ingredientId(name), altIndex + 1);
        });
    });
}

const insertRecipe = db.prepare(`
    INSERT INTO recipes (name, description, preptime_minutes, portions, preparation, source)
    VALUES (@name, @description, @preptime_minutes, @portions, @preparation, @source)
`);
const updateRecipe = db.prepare(`
    UPDATE recipes SET
        name = @name, description = @description, preptime_minutes = @preptime_minutes,
        portions = @portions, preparation = @preparation, source = @source,
        updated_at = datetime('now')
    WHERE id = @id
`);

/** @param values validated values from validate() */
const create = db.transaction((values) => {
    const { ingredients, ...recipe } = values;
    const id = Number(insertRecipe.run(recipe).lastInsertRowid);
    writeIngredients(id, ingredients);
    return id;
});

/** Returns false if the recipe does not exist. */
const update = db.transaction((id, values) => {
    const { ingredients, ...recipe } = values;
    if (updateRecipe.run({ ...recipe, id }).changes === 0) return false;
    writeIngredients(id, ingredients);
    deleteUnusedIngredients.run();
    return true;
});

const remove = db.transaction((id) => {
    const deleted = db.prepare('DELETE FROM recipes WHERE id = ?').run(id).changes > 0;
    deleteUnusedIngredients.run();
    return deleted;
});

const selectRecipe = db.prepare('SELECT * FROM recipes WHERE id = ?');
const selectIngredients = db.prepare(`
    SELECT ri.id, ri.quantity, ri.unit, ri.note, i.name
    FROM recipe_ingredients ri
    JOIN ingredients i ON i.id = ri.ingredient_id
    WHERE ri.recipe_id = ?
    ORDER BY ri.position
`);

const selectAlternatives = db.prepare(`
    SELECT a.recipe_ingredient_id, i.name
    FROM recipe_ingredient_alternatives a
    JOIN recipe_ingredients ri ON ri.id = a.recipe_ingredient_id
    JOIN ingredients i ON i.id = a.ingredient_id
    WHERE ri.recipe_id = ?
    ORDER BY a.position
`);

/** The recipe with its ingredients; each ingredient has `alternatives` (names, maybe empty). */
function get(id) {
    const recipe = selectRecipe.get(id);
    if (!recipe) return null;
    const alternatives = new Map();
    for (const { recipe_ingredient_id: rowId, name } of selectAlternatives.all(id)) {
        if (!alternatives.has(rowId)) alternatives.set(rowId, []);
        alternatives.get(rowId).push(name);
    }
    recipe.ingredients = selectIngredients.all(id).map(({ id: rowId, ...row }) => ({
        ...row, alternatives: alternatives.get(rowId) ?? [],
    }));
    return recipe;
}

/**
 * Lists recipes, newest first. Every word in `q` must appear in the name, description
 * or an ingredient name (case-insensitive, Unicode-aware).
 */
function search({ q = '', limit = 200 } = {}) {
    const words = String(q).trim().split(/\s+/).filter(Boolean).slice(0, 10);
    const conditions = words.map(() => `(
        fold(r.name) LIKE ? ESCAPE '\\'
        OR fold(r.description) LIKE ? ESCAPE '\\'
        OR EXISTS (
            SELECT 1 FROM recipe_ingredients ri
            JOIN ingredients i ON i.id = ri.ingredient_id
            WHERE ri.recipe_id = r.id AND fold(i.name) LIKE ? ESCAPE '\\'
        )
        OR EXISTS (
            SELECT 1 FROM recipe_ingredients ri
            JOIN recipe_ingredient_alternatives a ON a.recipe_ingredient_id = ri.id
            JOIN ingredients i ON i.id = a.ingredient_id
            WHERE ri.recipe_id = r.id AND fold(i.name) LIKE ? ESCAPE '\\'
        )
    )`);
    const params = words.flatMap((w) => {
        const pattern = likePattern(w);
        return [pattern, pattern, pattern, pattern];
    });
    const sql = `
        SELECT r.id, r.name, r.description, r.preptime_minutes, r.portions, r.created_at,
            (SELECT COUNT(*) FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
        FROM recipes r
        ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ?
    `;
    return db.prepare(sql).all(...params, limit);
}

/** id + name of every recipe, alphabetically, for menu pickers. */
function listNames() {
    return db.prepare('SELECT id, name FROM recipes ORDER BY fold(name)').all();
}

function ingredientNames() {
    return db.prepare('SELECT name FROM ingredients ORDER BY fold(name)').pluck().all();
}

module.exports = {
    validate,
    parseQuantity,
    create,
    update,
    remove,
    get,
    search,
    listNames,
    ingredientNames,
};
