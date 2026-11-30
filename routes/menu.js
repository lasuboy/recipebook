const express = require('express');
const menu = require('../models/menu');
const recipes = require('../models/recipes');
const shopping = require('../models/shopping');
const dates = require('../lib/dates');

const router = express.Router();

/** Only allow redirects to local paths, never to another site ("//evil.example"). */
function safeReturnPath(value, fallback) {
    const path = String(value ?? '');
    return path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') ? path : fallback;
}

function weekStart(value) {
    return dates.startOfWeek(dates.isValidISODate(value) ? value : dates.today());
}

function renderWeek(req, res, { start, form = null, errors = {}, status = 200 }) {
    const t = res.locals.t;
    res.status(status).render('pages/menu', {
        title: t('menu.title'),
        start,
        weekNumber: dates.isoWeek(start),
        previous: dates.addDays(start, -7),
        next: dates.addDays(start, 7),
        thisWeek: dates.startOfWeek(dates.today()),
        today: dates.today(),
        days: menu.days(start, 7),
        // Items checked on this week's shopping list; changing the menu resets them.
        checkedCount: shopping.forWeek(start).checkedCount,
        recipeOptions: recipes.listNames(),
        meals: menu.MEALS,
        maxLeftoverDays: menu.MAX_LEFTOVER_DAYS,
        // When `form` is set, the page reopens the add dialog with the submitted values.
        form: form ?? { date: dates.today(), meal: 'dinner', leftover_days: 0 },
        showForm: form !== null,
        errors,
    });
}

router.get('/', (req, res) => {
    renderWeek(req, res, { start: weekStart(req.query.week) });
});

router.post('/', (req, res) => {
    const { values, errors } = menu.validate(req.body);
    if (Object.keys(errors).length) {
        const start = weekStart(values.date);
        return renderWeek(req, res, {
            start, status: 400, errors,
            form: { ...values, recipe_id: req.body.recipe_id, leftover_days: req.body.leftover_days },
        });
    }
    menu.add(values);
    const fallback = `/menu?week=${dates.startOfWeek(values.date)}`;
    const target = safeReturnPath(req.body.return_to, fallback);
    res.redirect(303, target + (target.includes('?') ? '&' : '?') + 'msg=menu.added');
});

router.post('/:id/delete', (req, res) => {
    if (/^\d+$/.test(req.params.id)) menu.remove(Number(req.params.id));
    const target = safeReturnPath(req.body.return_to, '/menu');
    res.redirect(303, target + (target.includes('?') ? '&' : '?') + 'msg=menu.removed');
});

module.exports = router;
