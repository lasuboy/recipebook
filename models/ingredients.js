const { db } = require('../db');

const MAX_NAME = 200;

function likePattern(word) {
    return '%' + word.toLocaleLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
}

/** Every ingredient with the number of recipes using it, alphabetically. */
function list({ q = '' } = {}) {
    const text = String(q).trim();
    return db.prepare(`
        SELECT i.id, i.name, COUNT(DISTINCT ri.recipe_id) AS recipe_count
        FROM ingredients i
        LEFT JOIN recipe_ingredients ri ON ri.ingredient_id = i.id
        ${text ? "WHERE fold(i.name) LIKE ? ESCAPE '\\'" : ''}
        GROUP BY i.id
        ORDER BY fold(i.name)
    `).all(...(text ? [likePattern(text)] : []));
}

const selectIngredient = db.prepare('SELECT id, name FROM ingredients WHERE id = ?');
const selectRecipes = db.prepare(`
    SELECT r.id, r.name, COUNT(*) AS uses,
        (SELECT COUNT(*) FROM recipe_ingredients x WHERE x.recipe_id = r.id) AS ingredient_count
    FROM recipe_ingredients ri
    JOIN recipes r ON r.id = ri.recipe_id
    WHERE ri.ingredient_id = ?
    GROUP BY r.id
    ORDER BY fold(r.name)
`);

/** The ingredient and the recipes that use it, or null. */
function get(id) {
    const ingredient = selectIngredient.get(id);
    if (!ingredient) return null;
    ingredient.recipes = selectRecipes.all(id);
    return ingredient;
}

const findByName = db.prepare('SELECT id, name FROM ingredients WHERE fold(name) = fold(?)');
const insertIngredient = db.prepare('INSERT INTO ingredients (name) VALUES (?)');
const renameIngredient = db.prepare('UPDATE ingredients SET name = ? WHERE id = ?');
const deleteIngredient = db.prepare('DELETE FROM ingredients WHERE id = ?');
const moveRows = db.prepare('UPDATE recipe_ingredients SET ingredient_id = ? WHERE ingredient_id = ?');
const deleteRows = db.prepare('DELETE FROM recipe_ingredients WHERE ingredient_id = ?');
// Changing an ingredient changes the recipes that use it, so their timestamp follows.
const touchRecipes = db.prepare(`
    UPDATE recipes SET updated_at = datetime('now')
    WHERE id IN (SELECT recipe_id FROM recipe_ingredients WHERE ingredient_id = ?)
`);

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
    moveRows.run(other.id, id);
    deleteIngredient.run(id);
    return { status: 'merged', target: other };
});

/**
 * Deletes an ingredient. With `replaceWith` (a name, existing or new) the recipes keep
 * their amounts, units and notes but use the replacement; without it the ingredient
 * rows are removed from the recipes.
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
        moveRows.run(targetId, id);
        deleteIngredient.run(id);
        return { status: 'replaced', target: existing ?? { id: targetId, name: replaceWith } };
    }
    deleteRows.run(id);
    deleteIngredient.run(id);
    return { status: 'deleted' };
});

module.exports = {
    cleanName,
    list,
    get,
    rename,
    remove,
};
