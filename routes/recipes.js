const express = require('express');
const recipes = require('../models/recipes');
const menu = require('../models/menu');
const shopping = require('../models/shopping');
const dates = require('../lib/dates');
const { fetchPage, ImportError } = require('../lib/import/fetchPage');
const { extractRecipe } = require('../lib/import/schemaRecipe');

const router = express.Router();

const EMPTY_RECIPE = {
    name: '', description: '', preptime_minutes: '', portions: '', preparation: '', source: '',
    ingredients: [],
};

// Non-numeric ids (e.g. /recipes/abc) fall through to the 404 handler.
router.param('id', (req, res, next, id) => {
    if (!/^\d+$/.test(id)) return next('route');
    req.recipeId = Number(id);
    next();
});

/** Whether the recipe is on the menu of a week whose shopping list has checked items. */
function inCheckedWeek(recipeId, weeks = shopping.checkedWeeks()) {
    return Boolean(recipeId) && weeks.some((week) => week.recipeIds.has(recipeId));
}

function renderForm(res, { recipe, errors = {}, status = 200, imported = null, importError = null, importUrl = '' }) {
    res.status(status).render('pages/recipes/form', {
        resetsShopping: inCheckedWeek(recipe.id),
        title: res.locals.t(recipe.id ? 'recipe.editTitle' : 'recipe.newTitle'),
        recipe,
        errors,
        ingredientNames: recipes.ingredientNames(),
        imported,
        importError,
        importUrl,
    });
}

router.get('/', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    res.render('pages/recipes/list', {
        title: res.locals.t('recipe.listTitle'),
        q,
        searchQuery: q, // keeps the navbar search box filled in
        results: recipes.search({ q }),
    });
});

router.get('/new', (req, res) => {
    renderForm(res, { recipe: EMPTY_RECIPE });
});

// Fills the new-recipe form from a recipe page's schema.org data. Nothing is saved:
// the user checks the fields and saves the form normally.
router.post('/import', async (req, res) => {
    const url = String(req.body.url ?? '').trim().slice(0, 2000);
    try {
        const page = await fetchPage(url);
        const result = extractRecipe(page.html, page.url);
        if (!result) throw new ImportError('noRecipe');
        renderForm(res, {
            recipe: result.values,
            imported: { url: page.url, host: new URL(page.url).hostname, warnings: result.warnings },
        });
    } catch (err) {
        if (!(err instanceof ImportError)) throw err;
        renderForm(res, {
            recipe: EMPTY_RECIPE,
            importError: { code: err.code, status: err.details.status },
            importUrl: url,
            status: 422,
        });
    }
});

router.post('/', (req, res) => {
    const { values, errors } = recipes.validate(req.body);
    if (Object.keys(errors).length) {
        return renderForm(res, { recipe: values, errors, status: 400 });
    }
    const id = recipes.create(values);
    res.redirect(303, `/recipes/${id}?msg=recipe.created`);
});

router.get('/:id', (req, res, next) => {
    const recipe = recipes.get(req.recipeId);
    if (!recipe) return next();
    const checkedWeeks = shopping.checkedWeeks();
    res.render('pages/recipes/show', {
        title: recipe.name,
        recipe,
        // Adding the recipe to a week, or deleting it, can reset shopping list checks.
        anyCheckedWeek: checkedWeeks.length > 0,
        resetsShopping: inCheckedWeek(recipe.id, checkedWeeks),
        planned: menu.upcomingForRecipe(recipe.id),
        meals: menu.MEALS,
        maxLeftoverDays: menu.MAX_LEFTOVER_DAYS,
        today: dates.today(),
    });
});

router.get('/:id/edit', (req, res, next) => {
    const recipe = recipes.get(req.recipeId);
    if (!recipe) return next();
    renderForm(res, { recipe });
});

router.post('/:id', (req, res, next) => {
    const { values, errors } = recipes.validate(req.body);
    if (Object.keys(errors).length) {
        return renderForm(res, { recipe: { ...values, id: req.recipeId }, errors, status: 400 });
    }
    if (!recipes.update(req.recipeId, values)) return next();
    res.redirect(303, `/recipes/${req.recipeId}?msg=recipe.updated`);
});

router.post('/:id/delete', (req, res, next) => {
    if (!recipes.remove(req.recipeId)) return next();
    res.redirect(303, '/recipes?msg=recipe.deleted');
});

module.exports = router;
