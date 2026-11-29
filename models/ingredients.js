const { db } = require('../db');

const MAX_NAME = 200;

function likePattern(word) {
    return '%' + word.toLocaleLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

// Where an ingredient is used: as a row's own ingredient or as an alternative to it.
const USAGE = `
    SELECT ri.recipe_id, ri.ingredient_id, 0 AS is_alternative
    FROM recipe_ingredients ri
    UNION ALL
    SELECT ri.recipe_id, a.ingredient_id, 1 AS is_alternative
    FROM recipe_ingredient_alternatives a
    JOIN recipe_ingredients ri ON ri.id = a.recipe_ingredient_id
`;

/** Every ingredient with the number of recipes using it, alphabetically. */
function list({ q = '' } = {}) {
    const text = String(q).trim();
    return db.prepare(`
        SELECT i.id, i.name, i.skip_shopping, COUNT(DISTINCT u.recipe_id) AS recipe_count
        FROM ingredients i
        LEFT JOIN (${USAGE}) u ON u.ingredient_id = i.id
        ${text ? "WHERE fold(i.name) LIKE ? ESCAPE '\\'" : ''}
        GROUP BY i.id
        ORDER BY fold(i.name)
    `).all(...(text ? [likePattern(text)] : []));
}

const selectIngredient = db.prepare('SELECT id, name, skip_shopping FROM ingredients WHERE id = ?');
// removable_rows: rows that would disappear if the ingredient is removed without a
// replacement (rows with alternatives keep their first alternative instead).
const selectRecipes = db.prepare(`
    SELECT r.id, r.name, COUNT(*) AS uses, SUM(u.is_alternative) AS alternative_uses,
        (SELECT COUNT(*) FROM recipe_ingredients x WHERE x.recipe_id = r.id) AS ingredient_count,
        (SELECT COUNT(*) FROM recipe_ingredients x
            WHERE x.recipe_id = r.id AND x.ingredient_id = @id
              AND NOT EXISTS (SELECT 1 FROM recipe_ingredient_alternatives a WHERE a.recipe_ingredient_id = x.id)
        ) AS removable_rows
    FROM (${USAGE}) u
    JOIN recipes r ON r.id = u.recipe_id
    WHERE u.ingredient_id = @id
    GROUP BY r.id
    ORDER BY fold(r.name)
`);

/** The ingredient and the recipes that use it, or null. */
function get(id) {
    const ingredient = selectIngredient.get(id);
    if (!ingredient) return null;
    ingredient.recipes = selectRecipes.all({ id });
    return ingredient;
}

const findByName = db.prepare('SELECT id, name FROM ingredients WHERE fold(name) = fold(?)');
const insertIngredient = db.prepare('INSERT INTO ingredients (name) VALUES (?)');
const renameIngredient = db.prepare('UPDATE ingredients SET name = ? WHERE id = ?');
const updateSkipShopping = db.prepare('UPDATE ingredients SET skip_shopping = ? WHERE id = ?');
const deleteIngredient = db.prepare('DELETE FROM ingredients WHERE id = ?');
// Changing an ingredient changes the recipes that use it, so their timestamp follows.
const touchRecipes = db.prepare(`
    UPDATE recipes SET updated_at = datetime('now')
    WHERE id IN (SELECT recipe_id FROM (${USAGE}) WHERE ingredient_id = ?)
`);

const moveStatements = [
    // An alternative that would become the same as the row's ingredient, or as another
    // alternative of the row, is dropped instead of moved.
    db.prepare(`
        DELETE FROM recipe_ingredient_alternatives
        WHERE ingredient_id = @from AND (
            recipe_ingredient_id IN (SELECT id FROM recipe_ingredients WHERE ingredient_id = @to)
            OR recipe_ingredient_id IN (
                SELECT recipe_ingredient_id FROM recipe_ingredient_alternatives WHERE ingredient_id = @to)
        )
    `),
    db.prepare('UPDATE recipe_ingredient_alternatives SET ingredient_id = @to WHERE ingredient_id = @from'),
    // Rows whose alternative is the replacement: the replacement becomes the row's ingredient.
    db.prepare(`
        DELETE FROM recipe_ingredient_alternatives
        WHERE ingredient_id = @to
          AND recipe_ingredient_id IN (SELECT id FROM recipe_ingredients WHERE ingredient_id = @from)
    `),
    db.prepare('UPDATE recipe_ingredients SET ingredient_id = @to WHERE ingredient_id = @from'),
];

/** Moves every use of ingredient `from` to ingredient `to`. */
function moveUsages(from, to) {
    for (const statement of moveStatements) statement.run({ from, to });
}

const removeStatements = [
    db.prepare('DELETE FROM recipe_ingredient_alternatives WHERE ingredient_id = @id'),
    // A row with alternatives keeps its first alternative as its ingredient.
    db.prepare(`
        UPDATE recipe_ingredients SET ingredient_id = (
            SELECT a.ingredient_id FROM recipe_ingredient_alternatives a
            WHERE a.recipe_ingredient_id = recipe_ingredients.id
            ORDER BY a.position LIMIT 1
        )
        WHERE ingredient_id = @id
          AND EXISTS (SELECT 1 FROM recipe_ingredient_alternatives a WHERE a.recipe_ingredient_id = recipe_ingredients.id)
    `),
    db.prepare(`
        DELETE FROM recipe_ingredient_alternatives
        WHERE id IN (
            SELECT a.id FROM recipe_ingredient_alternatives a
            JOIN recipe_ingredients ri ON ri.id = a.recipe_ingredient_id
            WHERE a.ingredient_id = ri.ingredient_id
        )
    `),
    db.prepare('DELETE FROM recipe_ingredients WHERE ingredient_id = @id'),
];

/** Removes every use of an ingredient from the recipes. */
function removeUsages(id) {
    for (const statement of removeStatements) statement.run({ id });
}

function cleanName(raw) {
    const text = String(raw ?? '').trim();
    return text === '' ? null : text.slice(0, MAX_NAME);
}

/** Another ingredient with the same name (case-insensitive), if any. */
function findOther(name, id) {
    const found = findByName.get(name);
    return found && found.id !== id ? found : null;
}

/**
 * Renames an ingredient. If another ingredient already has that name, nothing changes
 * unless `merge` is true; then every recipe row moves to the existing ingredient.
 * Returns { status: 'renamed' | 'merged' | 'conflict' | 'notFound', target? }.
 */
const rename = db.transaction((id, name, { merge = false } = {}) => {
    if (!selectIngredient.get(id)) return { status: 'notFound' };
    const other = findOther(name, id);
    if (!other) {
        renameIngredient.run(name, id);
        return { status: 'renamed' };
    }
    if (!merge) return { status: 'conflict', target: other };
    touchRecipes.run(id);
    moveUsages(id, other.id);
    deleteIngredient.run(id);
    return { status: 'merged', target: other };
});

/**
 * Deletes an ingredient. With `replaceWith` (a name, existing or new) the recipes keep
 * their amounts, units and notes but use the replacement; without it the ingredient
 * rows are removed from the recipes; a row with alternatives keeps the first of them.
 * Returns { status: 'deleted' | 'replaced' | 'notFound' | 'sameIngredient', target? }.
 */
const remove = db.transaction((id, { replaceWith = null } = {}) => {
    if (!selectIngredient.get(id)) return { status: 'notFound' };
    const existing = replaceWith ? findByName.get(replaceWith) : null;
    if (existing && existing.id === id) return { status: 'sameIngredient' };
    touchRecipes.run(id);
    if (replaceWith) {
        const targetId = existing
            ? existing.id
            : Number(insertIngredient.run(replaceWith).lastInsertRowid);
        moveUsages(id, targetId);
        deleteIngredient.run(id);
        return { status: 'replaced', target: existing ?? { id: targetId, name: replaceWith } };
    }
    removeUsages(id);
    deleteIngredient.run(id);
    return { status: 'deleted' };
});

/**
 * Sets whether the ingredient is left off the shopping list (e.g. water, which is never
 * bought). Returns false if the ingredient does not exist.
 */
function setSkipShopping(id, skip) {
    return updateSkipShopping.run(skip ? 1 : 0, id).changes > 0;
}

module.exports = {
    cleanName,
    setSkipShopping,
    list,
    get,
    rename,
    remove,
};
