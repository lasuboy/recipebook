process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db');
const recipes = require('../models/recipes');
const menu = require('../models/menu');
const planner = require('../models/planner');
const dates = require('../lib/dates');

function addRecipe(name, ingredientNames) {
    const { values, errors } = recipes.validate({
        name, preparation: 'Cook.', ingredients: ingredientNames.map((n) => ({ name: n })),
    });
    assert.deepEqual(errors, {});
    return recipes.create(values);
}

// Deterministic "random": always picks the last remaining item, so the shuffle keeps order.
const noShuffle = () => 0.9999;

const MONDAY = '2026-11-30';
const WEEK = Array.from({ length: 7 }, (_, i) => dates.addDays(MONDAY, i));

let chicken, beef, fish, egg;
test.before(() => {
    chicken = addRecipe('Kanakeitto', ['Kanaa', 'Perunaa', 'Sipulia']);
    beef = addRecipe('Jauhelihakastike', ['Jauhelihaa', 'Sipuli']);
    fish = addRecipe('Lohikeitto', ['Lohta', 'Perunaa', 'Kermaa']);
    egg = addRecipe('Munakas', ['Kananmunaa', 'Maitoa']);
});

test.beforeEach(() => db.exec('DELETE FROM menu_entries'));

test('parseTerms splits, lowercases and removes duplicates', () => {
    assert.deepEqual(planner.parseTerms(' Kana, sipuli,,KANA ; Peruna '), ['kana', 'sipuli', 'peruna']);
    assert.deepEqual(planner.parseTerms(['kana', 'lohi']), ['kana', 'lohi']);
    assert.deepEqual(planner.parseTerms(undefined), []);
});

test('termMatches matches word starts, including Finnish inflections', () => {
    assert.equal(planner.termMatches('Sipulia', 'sipuli'), true);
    assert.equal(planner.termMatches('valkosipulinkynttä', 'sipuli'), false);
    assert.equal(planner.termMatches('Kanan paistileikettä', 'kanan paisti'), true);
    assert.equal(planner.termMatches('Kananmunaa', 'kana'), true, 'known overlap shown to the user');
    assert.equal(planner.termMatches('Lohta', 'lohi'), true, 'stem change: lohi -> lohta');
    assert.equal(planner.termMatches('Riisiä', 'riisi'), true);
    assert.equal(planner.termMatches('voita', 'voi'), true);
});

test('filterRecipes: include any / all and exclude', () => {
    const names = (opts) => planner.filterRecipes(opts).candidates.map((r) => r.name).sort();

    assert.deepEqual(names({}), ['Jauhelihakastike', 'Kanakeitto', 'Lohikeitto', 'Munakas']);
    assert.deepEqual(names({ include: ['peruna'] }), ['Kanakeitto', 'Lohikeitto']);
    assert.deepEqual(names({ include: ['peruna', 'sipuli'], mode: 'any' }), ['Jauhelihakastike', 'Kanakeitto', 'Lohikeitto']);
    assert.deepEqual(names({ include: ['peruna', 'sipuli'], mode: 'all' }), ['Kanakeitto']);
    assert.deepEqual(names({ exclude: ['lohi', 'kananmuna'] }), ['Jauhelihakastike', 'Kanakeitto']);
    assert.deepEqual(names({ include: ['peruna'], exclude: ['kerma'] }), ['Kanakeitto']);
    assert.deepEqual(names({ include: ['tofu'] }), []);

    const { matches } = planner.filterRecipes({ include: ['kana'], exclude: ['xyz'] });
    assert.deepEqual(matches.kana, ['Kanaa', 'Kananmunaa']);
    assert.deepEqual(matches.xyz, []);
});

test('planWeek fills selected days without repeats and leaves the rest empty', () => {
    const candidates = planner.filterRecipes({}).candidates;
    const rows = planner.planWeek({
        start: MONDAY, selected: new Set(WEEK), candidates, rng: noShuffle,
    });
    const picked = rows.filter((r) => r.status === 'picked').map((r) => r.recipeId);
    assert.equal(picked.length, 4);
    assert.equal(new Set(picked).size, 4, 'no recipe twice');
    assert.deepEqual(rows.slice(4).map((r) => r.status), ['empty', 'empty', 'empty']);
});

test('planWeek keeps locked days, skips unselected and planned days, and avoids used recipes', () => {
    const candidates = planner.filterRecipes({}).candidates;
    const rows = planner.planWeek({
        start: MONDAY,
        selected: new Set(WEEK.slice(0, 4)), // Mon–Thu
        candidates,
        kept: { [WEEK[1]]: { recipeId: beef, leftovers: 0 } },
        existing: new Map([[WEEK[2], { name: 'Pizza' }]]),
        avoid: new Set([fish]),
        rng: noShuffle,
    });
    assert.deepEqual(rows.map((r) => r.status), ['picked', 'picked', 'planned', 'picked', 'off', 'off', 'off']);
    assert.equal(rows[1].recipeId, beef);
    assert.equal(rows[1].kept, true);
    const random = [rows[0].recipeId, rows[3].recipeId];
    assert.ok(!random.includes(beef) && !random.includes(fish));
});

test('planWeek: leftovers of a kept day cover the following days', () => {
    const candidates = planner.filterRecipes({}).candidates;
    const rows = planner.planWeek({
        start: MONDAY,
        selected: new Set(WEEK),
        candidates,
        kept: { [WEEK[0]]: { recipeId: chicken, leftovers: 2 } },
        rng: noShuffle,
    });
    assert.deepEqual(rows.slice(0, 4).map((r) => r.status), ['picked', 'leftover', 'leftover', 'picked']);
    assert.equal(rows[1].from.recipeId, chicken);
});

test('existingForWeek finds planned meals, including leftovers from the week before', () => {
    menu.add(menu.validate({ date: '2026-11-29', meal: 'dinner', recipe_id: String(egg), leftover_days: '1' }).values);
    menu.add(menu.validate({ date: WEEK[3], meal: 'lunch', recipe_id: String(fish) }).values);
    const { existing, usedRecipeIds } = planner.existingForWeek(MONDAY, 'dinner');
    assert.deepEqual([...existing.keys()], [MONDAY]);
    assert.ok(usedRecipeIds.has(egg) && usedRecipeIds.has(fish));
});

test('shuffle returns a permutation', () => {
    const list = [1, 2, 3, 4, 5];
    const result = planner.shuffle(list);
    assert.deepEqual([...result].sort(), list);
    assert.deepEqual(list, [1, 2, 3, 4, 5], 'input is not modified');
});
