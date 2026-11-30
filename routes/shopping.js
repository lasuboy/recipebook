// Checking shopping list items as bought. The forms are on the front page; without
// JavaScript they post here and come back, with JavaScript (public/scripts/app.js) they
// post with "Accept: application/json" and the page updates in place.
const express = require('express');
const shopping = require('../models/shopping');
const dates = require('../lib/dates');

const router = express.Router();

function wantsJson(req) {
    return (req.get('Accept') ?? '').includes('application/json');
}

/** The front page showing the week's list, with an optional flash message. */
function backTo(start, msg = null) {
    const next = dates.addDays(dates.startOfWeek(dates.today()), 7);
    const params = new URLSearchParams();
    if (start === next) params.set('shop', 'next');
    if (msg) params.set('msg', msg);
    const query = params.toString();
    return `/${query ? `?${query}` : ''}#shopping`;
}

router.post('/check', (req, res) => {
    const start = shopping.resolveWeek(String(req.body?.week ?? ''));
    const checked = req.body?.checked === '1';
    const result = shopping.setChecked(
        start, String(req.body?.key ?? ''), checked, String(req.body?.fingerprint ?? ''),
    );
    if (wantsJson(req)) return res.json({ ...result, checked });
    // A changed list is shown again with its checks reset; a vanished item likewise.
    res.redirect(303, backTo(start, result.status === 'ok' ? null : 'shopping.reset'));
});

router.post('/clear', (req, res) => {
    const start = shopping.resolveWeek(String(req.body?.week ?? ''));
    shopping.clearChecks(start);
    res.redirect(303, backTo(start, 'shopping.cleared'));
});

module.exports = router;
