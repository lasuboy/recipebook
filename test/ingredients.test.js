process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db');
const recipes = require('../models/recipes');
const ingredients = require('../models/ingredients');

function addRecipe(name, rows) {
    const { values, errors } = recipes.validate({ name, preparation: 'Cook.', ingredients: rows });
    assert.deepEqual(errors, {});
    return recipes.create(values);
}

function idOf(name) {
    return db.prepare('SELECT id FROM ingredients WHERE fold(name) = fold(?)').pluck().get(name);
}

let soup, sauce;
test.beforeEach(() => {
    db.exec('DELETE FROM recipes; DELETE FROM ingredients;');
    soup = addRecipe('Keitto', [
        { name: 'Kerma', quantity: '2', unit: 'dl', note: 'rasvaton' },
        { name: 'Sipuli', quantity: '1' },
    ]);
    sauce = addRecipe('Kastike', [{ name: 'kermaa', quantity: '3', unit: 'dl' }]);
});

test('list counts recipes and filters by name', () => {
    assert.deepEqual(ingredients.list().map((i) => [i.name, i.recipe_count]),
        [['Kerma', 1], ['kermaa', 1], ['Sipuli', 1]]);
    assert.deepEqual(ingredients.list({ q: 'KERM' }).map((i) => i.name), ['Kerma', 'kermaa']);
});

test('rename keeps the recipes pointing at the ingredient', () => {
    const result = ingredients.rename(idOf('Sipuli'), 'Keltasipuli');
    assert.equal(result.status, 'renamed');
    assert.equal(recipes.get(soup).ingredients[1].name, 'Keltasipuli');
});

test('renaming to an existing name asks first, then merges', () => {
    const id = idOf('kermaa');
    assert.equal(ingredients.rename(id, 'KERMA').status, 'conflict');
    assert.equal(recipes.get(sauce).ingredients[0].name, 'kermaa', 'nothing changed yet');

    const result = ingredients.rename(id, 'KERMA', { merge: true });
    assert.equal(result.status, 'merged');
    assert.equal(result.target.id, idOf('Kerma'));
    assert.equal(recipes.get(sauce).ingredients[0].name, 'Kerma');
    assert.equal(ingredients.get(idOf('Kerma')).recipes.length, 2);
});

test('changing only the case is a rename, not a conflict', () => {
    assert.equal(ingredients.rename(idOf('kermaa'), 'Kermaa').status, 'renamed');
});

test('delete with a replacement keeps amounts, units and notes', () => {
    const result = ingredients.remove(idOf('Kerma'), { replaceWith: 'Ruokakerma' });
    assert.equal(result.status, 'replaced');
    assert.deepEqual(recipes.get(soup).ingredients[0],
        { quantity: 2, unit: 'dl', note: 'rasvaton', name: 'Ruokakerma', alternatives: [] });
    assert.equal(idOf('Kerma'), undefined);

    // Replacing with an existing ingredient reuses it.
    ingredients.remove(idOf('kermaa'), { replaceWith: 'ruokakerma' });
    assert.equal(recipes.get(sauce).ingredients[0].name, 'Ruokakerma');
});

test('delete without a replacement removes the rows from the recipes', () => {
    assert.equal(ingredients.remove(idOf('Sipuli')).status, 'deleted');
    assert.deepEqual(recipes.get(soup).ingredients.map((i) => i.name), ['Kerma']);
});

test('cannot replace an ingredient with itself', () => {
    assert.equal(ingredients.remove(idOf('Kerma'), { replaceWith: 'kerma' }).status, 'sameIngredient');
    assert.equal(recipes.get(soup).ingredients[0].name, 'Kerma');
});

test('missing ingredient', () => {
    assert.equal(ingredients.rename(9999, 'X').status, 'notFound');
    assert.equal(ingredients.remove(9999).status, 'notFound');
    assert.equal(ingredients.get(9999), null);
});
