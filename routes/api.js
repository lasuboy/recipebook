// Read-only JSON API, intended for Home Assistant (REST sensors) and other home automation.
// All endpoints accept ?lang=en|fi for translated labels; otherwise Accept-Language is used.
//
//   GET /api/health                      -> { status, schema_version }
//   GET /api/menu/today                  -> today's menu with a short "summary" string
//   GET /api/menu?start=YYYY-MM-DD&days=7 -> several days (start defaults to this Monday)
//   GET /api/shopping-list?week=this|next|YYYY-MM-DD -> ingredients of that week's dishes
//   GET /api/recipes?q=...               -> recipe search
//   GET /api/recipes/:id                 -> one recipe with ingredients
const express = require('express');
const { db } = require('../db');
const menu = require('../models/menu');
const recipes = require('../models/recipes');
const shopping = require('../models/shopping');
const dates = require('../lib/dates');
const { formatters } = require('../lib/i18n');

const router = express.Router();

// Home Assistant sensor states are limited to 255 characters.
const HA_STATE_MAX = 255;

function baseUrl(req) {
    return process.env.BASE_URL?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
}

function serializeEntry(req, entry) {
    return {
        id: entry.id,
        date: entry.date,
        meal: entry.meal,
        meal_label: req.t(`meals.${entry.meal}`),
        name: entry.name,
        recipe_id: entry.recipe_id,
        url: entry.recipe_id ? `${baseUrl(req)}/recipes/${entry.recipe_id}` : null,
        note: entry.note,
        leftover_days: entry.leftover_days,
        is_leftover: entry.is_leftover,
        cooked_on: entry.is_leftover ? entry.cooked_on : entry.date,
    };
}

function summarize(req, entries) {
    const text = entries
        .map((e) => `${req.t(`meals.${e.meal}`)}: ${e.name}${e.is_leftover ? ` (${req.t('menu.leftoverBadge').toLowerCase()})` : ''}`)
        .join(', ');
    return text.length > HA_STATE_MAX ? text.slice(0, HA_STATE_MAX - 1) + '…' : text;
}

function serializeDay(req, day) {
    const entries = day.entries.map((e) => serializeEntry(req, e));
    return {
        date: day.date,
        weekday: formatters(req.lang).formatDate(day.date, { weekday: 'long' }),
        entries,
        // Convenient for templates: the main (dinner) dish, or null.
        dinner: entries.find((e) => e.meal === 'dinner')?.name ?? null,
        summary: summarize(req, day.entries),
    };
}

router.get('/health', (req, res) => {
    res.json({ status: 'ok', schema_version: db.pragma('user_version', { simple: true }) });
});

router.get('/menu/today', (req, res) => {
    const [day] = menu.days(dates.today(), 1);
    res.json(serializeDay(req, day));
});

router.get('/menu', (req, res) => {
    const start = dates.isValidISODate(req.query.start)
        ? req.query.start
        : dates.startOfWeek(dates.today());
    const count = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 31);
    res.json({ start, days: menu.days(start, count).map((day) => serializeDay(req, day)) });
});

// Each item has a ready-made `label` ("Kerma 3 dl, 1 prk") for Home Assistant to-do lists.
router.get('/shopping-list', (req, res) => {
    const list = shopping.forWeek(shopping.resolveWeek(req.query.week));
    const { formatNumber } = formatters(req.lang);
    const items = list.items.map((item) => {
        const amount = shopping.amountText(item, formatNumber);
        const fullName = shopping.itemName(item, req.t('recipe.or'));
        return {
            name: item.name,
            amount: amount || null,
            amounts: item.amounts,
            unmeasured: item.unmeasured,
            label: amount ? `${fullName} ${amount}` : fullName,
            recipes: item.recipes,
            alternatives: item.alternatives,
            checked: item.checked,
        };
    });
    const names = list.items.map((i) => shopping.itemName(i, req.t('recipe.or'))).join(', ');
    res.json({
        start: list.start,
        end: list.end,
        week_number: dates.isoWeek(list.start),
        count: items.length,
        checked_count: list.checkedCount,
        summary: names.length > HA_STATE_MAX ? names.slice(0, HA_STATE_MAX - 1) + '…' : names,
        items,
        dishes: list.dishes.map((d) => ({ ...d, meal_label: req.t(`meals.${d.meal}`) })),
        not_included: list.noRecipe,
    });
});

router.get('/recipes', (req, res) => {
    const results = recipes.search({ q: req.query.q ?? '' });
    res.json(results.map((r) => ({ ...r, url: `${baseUrl(req)}/recipes/${r.id}` })));
});

router.get('/recipes/:id', (req, res) => {
    const recipe = /^\d+$/.test(req.params.id) ? recipes.get(Number(req.params.id)) : null;
    if (!recipe) return res.status(404).json({ error: 'not_found' });
    res.json({ ...recipe, url: `${baseUrl(req)}/recipes/${recipe.id}` });
});

router.use((req, res) => {
    res.status(404).json({ error: 'not_found' });
});

module.exports = router;
