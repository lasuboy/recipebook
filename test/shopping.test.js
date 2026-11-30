process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db');
const recipes = require('../models/recipes');
const menu = require('../models/menu');
const shopping = require('../models/shopping');
const dates = require('../lib/dates');

const MONDAY = '2026-11-30';

function addRecipe(name, ingredients) {
    const { values, errors } = recipes.validate({ name, preparation: 'Cook.', ingredients });
    assert.deepEqual(errors, {});
    return recipes.create(values);
}

function plan(date, recipeId, extra = {}) {
    const { values, errors } = menu.validate({ date, meal: 'dinner', recipe_id: recipeId ? String(recipeId) : '', ...extra });
    assert.deepEqual(errors, {});
    menu.add(values);
}

let soup, sauce;
test.before(() => {
    soup = addRecipe('Kanakeitto', [
        { name: 'Kanaa', quantity: '400', unit: 'g' },
        { name: 'Kermaa', quantity: '2', unit: 'dl' },
        { name: 'Suolaa' },
    ]);
    sauce = addRecipe('Kermakastike', [
        { name: 'kermaa', quantity: '500', unit: 'ml' },
        { name: 'Kermaa', quantity: '1', unit: 'prk' },
        { name: 'Kanaa', quantity: '0,7', unit: 'kg' },
        { name: 'Sipuli', quantity: '1' },
    ]);
});

test.beforeEach(() => db.exec('DELETE FROM menu_entries'));

function item(list, name) {
    return list.items.find((i) => i.name.toLocaleLowerCase() === name.toLocaleLowerCase());
}

test('combines the same ingredient across recipes and converts units', () => {
    plan(MONDAY, soup);
    plan(dates.addDays(MONDAY, 2), sauce);
    const list = shopping.forWeek(MONDAY);

    // 400 g + 0,7 kg = 1,1 kg (largest unit used)
    assert.deepEqual(item(list, 'kanaa').amounts, [{ quantity: 1.1, unit: 'kg' }]);
    // 2 dl + 500 ml = 7 dl; "prk" cannot be added to volumes
    assert.deepEqual(item(list, 'kermaa').amounts, [{ quantity: 7, unit: 'dl' }, { quantity: 1, unit: 'prk' }]);
    assert.deepEqual(item(list, 'sipuli').amounts, [{ quantity: 1, unit: null }]);
    assert.equal(item(list, 'suolaa').unmeasured, true);
    assert.deepEqual(item(list, 'kanaa').recipes, ['Kanakeitto', 'Kermakastike']);
    assert.deepEqual(list.items.map((i) => i.name), ['Kanaa', 'Kermaa', 'Sipuli', 'Suolaa'], 'sorted by name');
});

test('a dish planned twice counts twice; leftovers do not add more', () => {
    plan(MONDAY, soup, { leftover_days: '2' });
    plan(dates.addDays(MONDAY, 4), soup);
    const list = shopping.forWeek(MONDAY);
    assert.deepEqual(item(list, 'kanaa').amounts, [{ quantity: 800, unit: 'g' }]);
    assert.equal(list.dishes.length, 2);
});

test('only dishes cooked in the week count; dishes without a recipe are listed separately', () => {
    plan('2026-11-29', sauce, { leftover_days: '2' }); // cooked the Sunday before, leftovers into this week
    plan(dates.addDays(MONDAY, 6), soup);
    plan(dates.addDays(MONDAY, 1), null, { title: 'Noutopizza' });
    plan(dates.addDays(MONDAY, 7), sauce); // next Monday
    const list = shopping.forWeek(MONDAY);
    assert.deepEqual(item(list, 'kanaa').amounts, [{ quantity: 400, unit: 'g' }]);
    assert.deepEqual(list.noRecipe, ['Noutopizza']);
    assert.equal(item(list, 'sipuli'), undefined);
});

test('empty week', () => {
    const list = shopping.forWeek(MONDAY);
    assert.deepEqual(list.items, []);
    assert.equal(list.end, '2026-12-06');
});

test('resolveWeek and amountText', () => {
    const thisWeek = dates.startOfWeek(dates.today());
    assert.equal(shopping.resolveWeek(undefined), thisWeek);
    assert.equal(shopping.resolveWeek('next'), dates.addDays(thisWeek, 7));
    assert.equal(shopping.resolveWeek('2026-12-03'), MONDAY);

    const format = (n) => String(n).replace('.', ',');
    assert.equal(shopping.amountText({ amounts: [{ quantity: 1.5, unit: 'kg' }, { quantity: 2, unit: null }] }, format), '1,5 kg, 2');
});

test('ingredients marked as not bought are left out', () => {
    const ingredients = require('../models/ingredients');
    const water = addRecipe('Puuro', [
        { name: 'Vettä', quantity: '4', unit: 'dl' },
        { name: 'Kaurahiutaleita', quantity: '2', unit: 'dl' },
    ]);
    plan(MONDAY, water);
    const waterId = db.prepare("SELECT id FROM ingredients WHERE name = 'Vettä'").get().id;
    assert.ok(item(shopping.forWeek(MONDAY), 'vettä'));

    assert.equal(ingredients.setSkipShopping(waterId, true), true);
    const list = shopping.forWeek(MONDAY);
    assert.equal(item(list, 'vettä'), undefined);
    assert.ok(item(list, 'kaurahiutaleita'));
    assert.equal(ingredients.get(waterId).skip_shopping, 1);

    ingredients.setSkipShopping(waterId, false);
    assert.ok(item(shopping.forWeek(MONDAY), 'vettä'));
    assert.equal(ingredients.setSkipShopping(999999, true), false);
});

test('items can be checked as bought; changing the week resets the checks', () => {
    const rice = addRecipe('Riisi', [{ name: 'Riisiä', quantity: '3', unit: 'dl' }]);
    plan(MONDAY, soup);
    let list = shopping.forWeek(MONDAY);
    const kanaa = item(list, 'kanaa');
    assert.equal(kanaa.checked, false);

    assert.equal(shopping.setChecked(MONDAY, kanaa.key, true, list.fingerprint).status, 'ok');
    list = shopping.forWeek(MONDAY);
    assert.equal(item(list, 'kanaa').checked, true);
    assert.equal(list.checkedCount, 1);
    assert.equal(shopping.setChecked(MONDAY, 'no-such-item', true, list.fingerprint).status, 'notFound');

    // A dish without a recipe adds no ingredients, so the checks stay.
    plan(dates.addDays(MONDAY, 1), null, { title: 'Pizza' });
    assert.equal(shopping.forWeek(MONDAY).checkedCount, 1);
    assert.equal(shopping.checkedWeeks(MONDAY)[0].recipeIds.has(soup), true);

    // Adding a dish with a recipe resets them, and an old page cannot check anything.
    const before = shopping.forWeek(MONDAY).fingerprint;
    plan(dates.addDays(MONDAY, 2), rice);
    list = shopping.forWeek(MONDAY);
    assert.equal(list.checkedCount, 0);
    assert.notEqual(list.fingerprint, before);
    assert.equal(shopping.setChecked(MONDAY, kanaa.key, true, before).status, 'changed');
    assert.equal(shopping.forWeek(MONDAY).checkedCount, 0);
    assert.deepEqual(shopping.checkedWeeks(MONDAY), []);

    // Unchecking and clearing.
    shopping.setChecked(MONDAY, kanaa.key, true, list.fingerprint);
    assert.equal(shopping.setChecked(MONDAY, kanaa.key, false, list.fingerprint).checkedCount, 0);
    shopping.setChecked(MONDAY, kanaa.key, true, list.fingerprint);
    shopping.clearChecks(MONDAY);
    assert.equal(shopping.forWeek(MONDAY).checkedCount, 0);
});

test('editing the ingredients of a recipe on the menu resets the checks', () => {
    const salad = addRecipe('Salaatti', [{ name: 'Salaattia', quantity: '1', unit: 'ps' }]);
    plan(MONDAY, salad);
    let list = shopping.forWeek(MONDAY);
    shopping.setChecked(MONDAY, item(list, 'salaattia').key, true, list.fingerprint);

    // Changing only the instructions keeps the checks.
    let { values } = recipes.validate({ name: 'Salaatti', preparation: 'Toss well.', ingredients: [{ name: 'Salaattia', quantity: '1', unit: 'ps' }] });
    recipes.update(salad, values);
    assert.equal(shopping.forWeek(MONDAY).checkedCount, 1);

    ({ values } = recipes.validate({ name: 'Salaatti', preparation: 'Toss.', ingredients: [{ name: 'Salaattia', quantity: '2', unit: 'ps' }] }));
    recipes.update(salad, values);
    list = shopping.forWeek(MONDAY);
    assert.equal(list.checkedCount, 0);
    assert.equal(item(list, 'salaattia').checked, false);
});
