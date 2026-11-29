const express = require('express');
const ingredients = require('../models/ingredients');

const router = express.Router();

router.param('id', (req, res, next, value) => {
    if (!/^\d+$/.test(value)) return next('route');
    req.ingredientId = Number(value);
    next();
});

router.get('/', (req, res) => {
    const q = String(req.query.q ?? '').trim();
    res.render('pages/ingredients/list', {
        title: res.locals.t('ingredients.title'),
        q,
        items: ingredients.list({ q }),
    });
});

/**
 * The edit page. `form` keeps submitted values when the page is shown again with errors;
 * `mergeTarget` is set when a rename would collide with an existing ingredient.
 */
function renderEdit(req, res, next, { form = {}, errors = {}, mergeTarget = null, status = 200 } = {}) {
    const ingredient = ingredients.get(req.ingredientId);
    if (!ingredient) return next();
    res.status(status).render('pages/ingredients/edit', {
        title: ingredient.name,
        ingredient,
        // Replacement suggestions: every other ingredient.
        otherNames: ingredients.list().filter((i) => i.id !== ingredient.id).map((i) => i.name),
        form: { name: ingredient.name, action: 'replace', replacement: '', ...form },
        errors,
        mergeTarget,
    });
}

router.get('/:id', (req, res, next) => renderEdit(req, res, next));

router.post('/:id', (req, res, next) => {
    const name = ingredients.cleanName(req.body?.name);
    if (!name) {
        return renderEdit(req, res, next, { form: { name: '' }, errors: { name: 'errors.required' }, status: 400 });
    }
    const result = ingredients.rename(req.ingredientId, name, { merge: req.body?.merge === '1' });
    switch (result.status) {
        case 'notFound':
            return next();
        case 'conflict':
            return renderEdit(req, res, next, { form: { name }, mergeTarget: result.target, status: 409 });
        case 'merged':
            return res.redirect(303, `/ingredients/${result.target.id}?msg=ingredients.merged`);
        default:
            return res.redirect(303, `/ingredients/${req.ingredientId}?msg=ingredients.renamed`);
    }
});

// A checkbox: unchecked boxes are not sent, so a missing value means "include".
router.post('/:id/shopping', (req, res, next) => {
    if (!ingredients.setSkipShopping(req.ingredientId, req.body?.skip_shopping === '1')) return next();
    res.redirect(303, `/ingredients/${req.ingredientId}?msg=ingredients.shoppingSaved`);
});

router.post('/:id/delete', (req, res, next) => {
    const action = req.body?.action === 'remove' ? 'remove' : 'replace';
    const replacement = ingredients.cleanName(req.body?.replacement);
    const form = { action, replacement: replacement ?? '' };
    // An ingredient no recipe uses can always be deleted without a replacement.
    const unused = ingredients.get(req.ingredientId)?.recipes.length === 0;

    if (action === 'replace' && !replacement && !unused) {
        return renderEdit(req, res, next, { form, errors: { replacement: 'errors.required' }, status: 400 });
    }
    const result = ingredients.remove(req.ingredientId, {
        replaceWith: action === 'replace' ? replacement : null,
    });
    switch (result.status) {
        case 'notFound':
            return next();
        case 'sameIngredient':
            return renderEdit(req, res, next, { form, errors: { replacement: 'ingredients.errors.same' }, status: 400 });
        case 'replaced':
            return res.redirect(303, `/ingredients/${result.target.id}?msg=ingredients.replaced`);
        default:
            return res.redirect(303, '/ingredients?msg=ingredients.deleted');
    }
});

module.exports = router;
