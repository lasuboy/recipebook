const { db } = require('../db');
const dates = require('../lib/dates');

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const MAX_LEFTOVER_DAYS = 6; // matches the CHECK constraint in db.js

function validate(input) {
    const errors = {};
    const values = {
        date: String(input.date ?? '').trim(),
        meal: String(input.meal ?? '').trim(),
        recipe_id: null,
        title: String(input.title ?? '').trim().slice(0, 200) || null,
        leftover_days: 0,
        note: String(input.note ?? '').trim().slice(0, 500) || null,
    };

    if (!dates.isValidISODate(values.date)) errors.date = 'errors.date';
    if (!MEALS.includes(values.meal)) errors.meal = 'errors.meal';

    const recipeId = String(input.recipe_id ?? '').trim();
    if (recipeId !== '') {
        if (/^\d+$/.test(recipeId) && db.prepare('SELECT 1 FROM recipes WHERE id = ?').get(Number(recipeId))) {
            values.recipe_id = Number(recipeId);
        } else {
            errors.recipe_id = 'errors.recipeNotFound';
        }
    }
    if (values.recipe_id === null && !values.title && !errors.recipe_id) {
        errors.recipe_id = 'errors.recipeOrTitle';
    }

    const leftovers = String(input.leftover_days ?? '0').trim() || '0';
    if (/^\d+$/.test(leftovers) && Number(leftovers) <= MAX_LEFTOVER_DAYS) {
        values.leftover_days = Number(leftovers);
    } else {
        errors.leftover_days = 'errors.leftoverDays';
    }

    return { values, errors };
}

const insertEntry = db.prepare(`
    INSERT INTO menu_entries (date, meal, recipe_id, title, leftover_days, note)
    VALUES (@date, @meal, @recipe_id, @title, @leftover_days, @note)
`);

function add(values) {
    return Number(insertEntry.run(values).lastInsertRowid);
}

function remove(id) {
    return db.prepare('DELETE FROM menu_entries WHERE id = ?').run(id).changes > 0;
}

const selectRange = db.prepare(`
    SELECT m.id, m.date, m.meal, m.recipe_id, m.title, m.leftover_days, m.note, r.name AS recipe_name
    FROM menu_entries m
    LEFT JOIN recipes r ON r.id = m.recipe_id
    WHERE m.date BETWEEN ? AND ?
    ORDER BY m.date, m.id
`);

/**
 * Returns `count` days starting at `start`, each as { date, entries }.
 * A dish cooked with leftover_days = N also appears on the next N days as a leftover
 * entry (is_leftover: true, leftover_day: 1..N, cooked_on: original date).
 */
function days(start, count = 7) {
    const end = dates.addDays(start, count - 1);
    // Look back far enough to catch dishes cooked before the range whose leftovers reach into it.
    const rows = selectRange.all(dates.addDays(start, -MAX_LEFTOVER_DAYS), end);

    const result = [];
    const byDate = new Map();
    for (let i = 0; i < count; i++) {
        const day = { date: dates.addDays(start, i), entries: [] };
        result.push(day);
        byDate.set(day.date, day);
    }

    for (const row of rows) {
        const entry = { ...row, name: row.recipe_name ?? row.title };
        byDate.get(row.date)?.entries.push({ ...entry, is_leftover: false });
        for (let n = 1; n <= row.leftover_days; n++) {
            byDate.get(dates.addDays(row.date, n))?.entries.push({
                ...entry, is_leftover: true, leftover_day: n, cooked_on: row.date,
            });
        }
    }

    for (const day of result) {
        day.entries.sort((a, b) =>
            MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal) || a.is_leftover - b.is_leftover
        );
    }
    return result;
}

/** Upcoming dates (from today) where the recipe is planned, for the recipe page. */
function upcomingForRecipe(recipeId, limit = 5) {
    return db.prepare(`
        SELECT id, date, meal, leftover_days FROM menu_entries
        WHERE recipe_id = ? AND date >= ? ORDER BY date LIMIT ?
    `).all(recipeId, dates.today(), limit);
}

module.exports = {
    MEALS,
    MAX_LEFTOVER_DAYS,
    validate,
    add,
    remove,
    days,
    upcomingForRecipe,
};
