process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db');
const recipes = require('../models/recipes');
const ingredients = require('../models/ingredients');
const menu = require('../models/menu');
const planner = require('../models/planner');
const shopping = require('../models/shopping');

const MONDAY = '2026-11-30';

function addRecipe(name, rows) {
    const { values, errors } = recipes.validate({ name, preparation: 'Cook.', ingredients: rows });
    assert.deepEqual(errors, {});
    return recipes.create(values);
}

function idOf(name) {
    return db.prepare('SELECT id FROM ingredients WHERE fold(name) = fold(?)').pluck().get(name);
}

function rowsOf(recipeId) {
    return recipes.get(recipeId).ingredients.map((i) => [i.name, ...i.alternatives]);
}

test.beforeEach(() => db.exec('DELETE FROM menu_entries; DELETE FROM recipes; DELETE FROM ingredients;'));

test('validate parses alternatives and drops blanks, duplicates and the row itself', () => {
    const { values, errors } = recipes.validate({
        name: 'Kala', preparation: 'x',
        ingredients: [
            { name: 'Sitruunamehua', alternatives: ' limemehua, , LIMEMEHUA, sitruunamehua ' },
            { name: '', alternatives: 'voita' },
        ],
    });
    assert.deepEqual(values.ingredients[0].alternatives, ['limemehua']);
    assert.equal(values.ingredients[1].error, 'errors.ingredientName', 'alternatives need a main ingredient');
    assert.equal(errors.ingredients, 'errors.ingredientRows');
});

test('alternatives are saved, read back, searchable and cleaned up', () => {
    const id = addRecipe('Kala', [
        { name: 'Sitruunamehua', quantity: '1', unit: 'rkl', alternatives: 'limemehua, appelsiinimehua' },
        { name: 'Lohta' },
    ]);
    const saved = recipes.get(id);
    assert.deepEqual(saved.ingredients[0],
        { quantity: 1, unit: 'rkl', note: null, name: 'Sitruunamehua', alternatives: ['limemehua', 'appelsiinimehua'] });
    assert.deepEqual(recipes.search({ q: 'lime' }).map((r) => r.id), [id]);

    const { values } = recipes.validate({ name: 'Kala', preparation: 'x', ingredients: [{ name: 'Lohta' }] });
    recipes.update(id, values);
    assert.deepEqual(recipes.ingredientNames(), ['Lohta'], 'unused alternatives are deleted');
});

test('planner: an alternative counts for include, and avoids an exclude', () => {
    const fish = addRecipe('Kala', [{ name: 'Lohta' }, { name: 'Kermaa', alternatives: 'kaurakermaa' }]);
    const pasta = addRecipe('Pasta', [{ name: 'Pastaa' }, { name: 'Kermaa' }]);
    const ids = (filter) => planner.filterRecipes(filter).candidates.map((c) => c.id);

    assert.deepEqual(ids({ include: ['kaurakerma'] }), [fish]);
    assert.deepEqual(ids({ exclude: ['kerma'] }), [fish], 'oat cream can replace cream');
    assert.deepEqual(ids({ exclude: ['kerma', 'kaurakerma'] }), [], 'no option left');
});

test('shopping list keeps rows with alternatives apart', () => {
    const fish = addRecipe('Kala', [{ name: 'Sitruunamehua', quantity: '1', unit: 'rkl', alternatives: 'limemehua' }]);
    const tea = addRecipe('Tee', [{ name: 'Sitruunamehua', quantity: '2', unit: 'rkl' }]);
    const salad = addRecipe('Salaatti', [{ name: 'Sitruunamehua', quantity: '3', unit: 'rkl', alternatives: 'Limemehua' }]);
    for (const id of [fish, tea, salad]) {
        const { values } = menu.validate({ date: MONDAY, meal: 'dinner', recipe_id: String(id) });
        menu.add(values);
    }
    const list = shopping.forWeek(MONDAY);
    assert.deepEqual(list.items.map((i) => [shopping.itemName(i, 'tai'), i.amounts[0].quantity]),
        [['Sitruunamehua', 2], ['Sitruunamehua tai limemehua', 4]]);
});

test('renaming or merging into an alternative keeps rows valid', () => {
    const id = addRecipe('Kala', [
        { name: 'Sitruunamehua', alternatives: 'limemehua' },
        { name: 'Limettiä', alternatives: 'sitruunaa' },
    ]);
    // Merge "limemehua" into "Sitruunamehua": the alternative would equal its row, so it goes.
    ingredients.rename(idOf('limemehua'), 'sitruunamehua', { merge: true });
    assert.deepEqual(rowsOf(id), [['Sitruunamehua'], ['Limettiä', 'sitruunaa']]);

    // Replace "Limettiä" with its own alternative: the alternative becomes the row's ingredient.
    ingredients.remove(idOf('Limettiä'), { replaceWith: 'sitruunaa' });
    assert.deepEqual(rowsOf(id), [['Sitruunamehua'], ['sitruunaa']]);
});

test('removing an ingredient promotes the first alternative', () => {
    const id = addRecipe('Kala', [
        { name: 'Sitruunamehua', quantity: '1', unit: 'rkl', alternatives: 'limemehua, etikkaa' },
        { name: 'Lohta', alternatives: 'kirjolohta' },
    ]);
    const used = ingredients.get(idOf('kirjolohta')).recipes;
    assert.deepEqual(used.map((r) => [r.uses, r.alternative_uses]), [[1, 1]]);

    ingredients.remove(idOf('Sitruunamehua'));
    ingredients.remove(idOf('kirjolohta'));
    assert.deepEqual(rowsOf(id), [['limemehua', 'etikkaa'], ['Lohta']]);
    assert.equal(recipes.get(id).ingredients[0].quantity, 1, 'amount stays');
});

test('emptied warning counts only rows without alternatives', () => {
    addRecipe('Kala', [{ name: 'Lohta', alternatives: 'kirjolohta' }]);
    addRecipe('Keitto', [{ name: 'Lohta' }]);
    const recipesUsing = ingredients.get(idOf('Lohta')).recipes;
    assert.deepEqual(recipesUsing.map((r) => [r.name, r.removable_rows, r.ingredient_count]),
        [['Kala', 0, 1], ['Keitto', 1, 1]]);
});
