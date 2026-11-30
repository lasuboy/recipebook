// Uses an in-memory database, so tests never touch app.db.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
// Deliberately no init() call: requiring the models must work on a fresh database.
const { db } = require('../db');
const recipes = require('../models/recipes');
const menu = require('../models/menu');
const dates = require('../lib/dates');
const { translator } = require('../lib/i18n');

function validRecipe(overrides = {}) {
    return {
        name: 'Lasagne',
        description: 'Family favourite',
        preptime_minutes: '60',
        portions: '4',
        preparation: 'Make sauce\nLayer\nBake',
        ingredients: [
            { quantity: '500', unit: 'g', name: 'Jauheliha' },
            { quantity: '1,5', unit: 'dl', name: 'Kerma', note: 'kuohu' },
        ],
        ...overrides,
    };
}

test.beforeEach(() => {
    db.exec('DELETE FROM menu_entries; DELETE FROM recipe_ingredients; DELETE FROM recipes; DELETE FROM ingredients;');
});

test('schema is fully migrated', () => {
    assert.equal(db.pragma('user_version', { simple: true }), 5);
});

test('parseQuantity understands decimals with comma and fractions', () => {
    assert.equal(recipes.parseQuantity('1,5'), 1.5);
    assert.equal(recipes.parseQuantity('1/2'), 0.5);
    assert.equal(recipes.parseQuantity('1 1/2'), 1.5);
    assert.equal(recipes.parseQuantity(''), null);
    assert.ok(Number.isNaN(recipes.parseQuantity('abc')));
});

test('validate reports missing fields and bad ingredient rows', () => {
    const { errors } = recipes.validate({ name: ' ', preparation: '', portions: '0', ingredients: [{ quantity: 'x', name: 'Salt' }] });
    assert.equal(errors.name, 'errors.required');
    assert.equal(errors.preparation, 'errors.required');
    assert.equal(errors.portions, 'errors.positiveInteger');
    assert.equal(errors.ingredients, 'errors.ingredientRows');
});

test('validate skips blank rows and handles qs objects (more than 20 rows)', () => {
    const rows = {};
    for (let i = 0; i < 25; i++) rows[i] = { name: `Item ${i}` };
    rows[25] = { name: '', quantity: '', unit: '', note: '' };
    const { values, errors } = recipes.validate(validRecipe({ ingredients: rows }));
    assert.deepEqual(errors, {});
    assert.equal(values.ingredients.length, 25);
    assert.equal(values.ingredients[24].name, 'Item 24');
});

test('create, get, update and remove a recipe', () => {
    const { values } = recipes.validate(validRecipe());
    const id = recipes.create(values);
    const saved = recipes.get(id);
    assert.equal(saved.name, 'Lasagne');
    assert.deepEqual(saved.ingredients.map((i) => [i.name, i.quantity]), [['Jauheliha', 500], ['Kerma', 1.5]]);

    const { values: changed } = recipes.validate(validRecipe({
        name: 'Lasagne 2',
        ingredients: [{ name: 'Kerma' }, { name: 'Kerma', note: 'for topping' }],
    }));
    assert.equal(recipes.update(id, changed), true);
    assert.equal(recipes.get(id).ingredients.length, 2, 'same ingredient may appear twice');
    assert.deepEqual(recipes.ingredientNames(), ['Kerma'], 'unused ingredients are cleaned up');

    assert.equal(recipes.remove(id), true);
    assert.equal(recipes.get(id), null);
    assert.equal(recipes.update(id, changed), false);
});

test('ingredient names are shared case-insensitively, including ä/ö', () => {
    recipes.create(recipes.validate(validRecipe({ ingredients: [{ name: 'Äyriäinen' }] })).values);
    recipes.create(recipes.validate(validRecipe({ ingredients: [{ name: 'äyriäinen' }] })).values);
    assert.deepEqual(recipes.ingredientNames(), ['Äyriäinen']);
});

test('search matches name, description and ingredients, Unicode-aware', () => {
    recipes.create(recipes.validate(validRecipe()).values);
    recipes.create(recipes.validate(validRecipe({ name: 'Pulla', description: 'Sweet', ingredients: [{ name: 'Vehnäjauho' }] })).values);
    assert.deepEqual(recipes.search({ q: 'lasag' }).map((r) => r.name), ['Lasagne']);
    assert.deepEqual(recipes.search({ q: 'VEHNÄ' }).map((r) => r.name), ['Pulla']);
    assert.deepEqual(recipes.search({ q: 'favourite kerma' }).map((r) => r.name), ['Lasagne']);
    assert.deepEqual(recipes.search({ q: '100%' }), [], 'LIKE wildcards are escaped');
    assert.equal(recipes.search().length, 2);
});

test('menu validation', () => {
    const { errors } = menu.validate({ date: '2026-02-31', meal: 'brunch', leftover_days: '9' });
    assert.equal(errors.date, 'errors.date');
    assert.equal(errors.meal, 'errors.meal');
    assert.equal(errors.leftover_days, 'errors.leftoverDays');
    assert.equal(errors.recipe_id, 'errors.recipeOrTitle');
    assert.equal(menu.validate({ date: '2026-12-01', meal: 'dinner', recipe_id: '999' }).errors.recipe_id, 'errors.recipeNotFound');
});

test('leftovers appear on following days, also across week boundaries', () => {
    const id = recipes.create(recipes.validate(validRecipe()).values);
    // Saturday with 3 leftover days: Sun, Mon, Tue.
    const { values, errors } = menu.validate({ date: '2026-11-28', meal: 'dinner', recipe_id: String(id), leftover_days: '3' });
    assert.deepEqual(errors, {});
    menu.add(values);
    menu.add(menu.validate({ date: '2026-11-30', meal: 'lunch', title: 'Takeaway pizza' }).values);

    const week = menu.days('2026-11-30', 7); // Mon..Sun
    const monday = week[0].entries;
    assert.deepEqual(monday.map((e) => [e.meal, e.name, e.is_leftover]), [
        ['lunch', 'Takeaway pizza', false],
        ['dinner', 'Lasagne', true],
    ]);
    assert.equal(monday[1].cooked_on, '2026-11-28');
    assert.equal(week[1].entries.length, 1, 'Tuesday still has leftovers');
    assert.equal(week[2].entries.length, 0, 'Wednesday is free');
});

test('deleting a recipe removes it from the menu', () => {
    const id = recipes.create(recipes.validate(validRecipe()).values);
    menu.add(menu.validate({ date: '2026-12-01', meal: 'dinner', recipe_id: String(id) }).values);
    recipes.remove(id);
    assert.equal(menu.days('2026-12-01', 1)[0].entries.length, 0);
});

test('date helpers', () => {
    assert.equal(dates.startOfWeek('2026-11-29'), '2026-11-23'); // Sunday -> Monday
    assert.equal(dates.addDays('2026-03-28', 2), '2026-03-30'); // across DST change
    assert.equal(dates.isoWeek('2026-11-29'), 48);
    assert.equal(dates.isoWeek('2027-01-01'), 53);
    assert.equal(dates.isValidISODate('2026-02-29'), false);
});

test('translations, including Finnish plurals', () => {
    const fi = translator('fi');
    assert.equal(fi('common.days', { count: 1 }), '1 päivä');
    assert.equal(fi('common.days', { count: 3 }), '3 päivää');
    assert.equal(translator('en')('common.portions', { count: 2 }), '2 portions');
    assert.equal(fi('missing.key'), 'missing.key');
});
