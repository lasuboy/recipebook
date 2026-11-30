// Random week planner. GET /planner shows the settings and, after "Generate"/"Shuffle",
// a proposal; POST /planner/save adds the proposal to the weekly menu.
//
// Per-day fields use flat names (pick_2026-12-01, keep_..., left_...) because Express 5
// parses query strings without bracket nesting.
const express = require('express');
const { db } = require('../db');
const menu = require('../models/menu');
const recipes = require('../models/recipes');
const planner = require('../models/planner');
const shopping = require('../models/shopping');
const dates = require('../lib/dates');

const router = express.Router();

function weekDates(start) {
    return Array.from({ length: 7 }, (_, i) => dates.addDays(start, i));
}

function leftoverDays(value) {
    const n = Number.parseInt(value, 10);
    return Number.isInteger(n) && n >= 0 && n <= menu.MAX_LEFTOVER_DAYS ? n : 0;
}

const recipeExists = db.prepare('SELECT 1 FROM recipes WHERE id = ?');

function recipeId(value) {
    const text = String(value ?? '');
    return /^\d+$/.test(text) && recipeExists.get(Number(text)) ? Number(text) : null;
}

/** Reads the planner settings from the query string (or form body). */
function readSettings(input) {
    const today = dates.today();
    const start = dates.startOfWeek(dates.isValidISODate(input.week) ? input.week : today);
    const week = weekDates(start);
    const generated = input.generate === '1';

    // First visit: plan every day from today on (or the whole week if it is in the future/past).
    let selected = new Set([].concat(input.days ?? []).filter((d) => week.includes(d)));
    if (!generated) {
        const upcoming = week.filter((d) => d >= today);
        selected = new Set(upcoming.length ? upcoming : week);
    }

    const kept = {};
    for (const date of week) {
        const id = input[`keep_${date}`] === '1' ? recipeId(input[`pick_${date}`]) : null;
        if (id) kept[date] = { recipeId: id, leftovers: leftoverDays(input[`left_${date}`]) };
    }

    return {
        start,
        week,
        generated,
        selected,
        kept,
        meal: menu.MEALS.includes(input.meal) ? input.meal : 'dinner',
        include: planner.parseTerms(input.include),
        exclude: planner.parseTerms(input.exclude),
        mode: input.mode === 'all' ? 'all' : 'any',
        // Checkbox: absent means "off", except on the first visit where it defaults to on.
        skipPlanned: generated ? input.skip_planned === '1' : true,
    };
}

router.get('/', (req, res) => {
    const settings = readSettings(req.query);
    let result = null;

    if (settings.generated) {
        const { candidates, matches } = planner.filterRecipes(settings);
        const { existing, usedRecipeIds } = planner.existingForWeek(settings.start, settings.meal);
        const rows = planner.planWeek({
            start: settings.start,
            selected: settings.selected,
            candidates,
            kept: settings.kept,
            existing: settings.skipPlanned ? existing : new Map(),
            avoid: usedRecipeIds,
        });
        result = { candidates, matches, rows };
    }

    const recipeOptions = recipes.listNames();
    res.render('pages/planner', {
        title: res.locals.t('planner.title'),
        settings,
        result,
        recipeOptions,
        recipeNames: new Map(recipeOptions.map((r) => [r.id, r.name])),
        meals: menu.MEALS,
        maxLeftoverDays: menu.MAX_LEFTOVER_DAYS,
        weekNumber: dates.isoWeek(settings.start),
        checkedCount: shopping.forWeek(settings.start).checkedCount,
        today: dates.today(),
    });
});

/**
 * Adds every chosen day to the menu. Days covered by an earlier pick's leftovers are
 * skipped, matching what the page shows.
 */
router.post('/save', (req, res) => {
    const start = dates.startOfWeek(dates.isValidISODate(req.body.week) ? req.body.week : dates.today());
    const meal = menu.MEALS.includes(req.body.meal) ? req.body.meal : 'dinner';

    const entries = [];
    let coveredUntil = null;
    for (const date of weekDates(start)) {
        if (coveredUntil && date <= coveredUntil) continue;
        const id = recipeId(req.body[`pick_${date}`]);
        if (!id) continue;
        const { values, errors } = menu.validate({
            date, meal, recipe_id: String(id), leftover_days: String(leftoverDays(req.body[`left_${date}`])),
        });
        if (Object.keys(errors).length) continue;
        entries.push(values);
        if (values.leftover_days > 0) coveredUntil = dates.addDays(date, values.leftover_days);
    }

    db.transaction(() => entries.forEach((entry) => menu.add(entry)))();
    res.redirect(303, `/menu?week=${start}` + (entries.length ? '&msg=menu.added' : ''));
});

module.exports = router;
