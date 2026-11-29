// Shopping list: all ingredients of the dishes cooked in a week, combined per ingredient.
const { db } = require('../db');
const dates = require('../lib/dates');

// Units that can be added together. Amounts are summed in the base unit and shown in the
// largest unit that was used, so 2 dl + 500 ml shows as 7 dl and 1 l + 2 dl as 1,2 l.
const UNIT_FAMILIES = {
    mass: { mg: 0.001, g: 1, kg: 1000 },
    volume: { ml: 1, cl: 10, dl: 100, l: 1000 },
};

function unitFamily(unit) {
    for (const [family, units] of Object.entries(UNIT_FAMILIES)) {
        if (unit in units) return { family, factor: units[unit] };
    }
    return null;
}

const selectEntries = db.prepare(`
    SELECT m.id, m.date, m.meal, m.recipe_id, m.title, r.name AS recipe_name
    FROM menu_entries m
    LEFT JOIN recipes r ON r.id = m.recipe_id
    WHERE m.date BETWEEN ? AND ?
    ORDER BY m.date, m.id
`);

const selectIngredients = db.prepare(`
    SELECT ri.ingredient_id, i.name, ri.quantity, ri.unit
    FROM recipe_ingredients ri
    JOIN ingredients i ON i.id = ri.ingredient_id
    WHERE ri.recipe_id = ?
    ORDER BY ri.position
`);

/**
 * Builds the shopping list for the week starting on `start` (a Monday).
 * Returns {
 *   start, end,
 *   dishes:   [{ date, meal, name, recipe_id }]  every dish cooked that week
 *   items:    [{ id, name, amounts: [{ quantity, unit }], unmeasured, recipes: [names] }]
 *   noRecipe: [names] dishes without a recipe, so without ingredients
 * }
 * `unmeasured` is true when at least one recipe lists the ingredient without an amount.
 */
function forWeek(start) {
    const end = dates.addDays(start, 6);
    const entries = selectEntries.all(start, end);
    const items = new Map();

    for (const entry of entries) {
        if (!entry.recipe_id) continue;
        for (const row of selectIngredients.all(entry.recipe_id)) {
            if (!items.has(row.ingredient_id)) {
                items.set(row.ingredient_id, {
                    id: row.ingredient_id, name: row.name, sums: new Map(), unmeasured: false, recipes: new Set(),
                });
            }
            const item = items.get(row.ingredient_id);
            item.recipes.add(entry.recipe_name);

            if (row.quantity == null) {
                item.unmeasured = true;
                continue;
            }
            const unit = row.unit ? row.unit.toLocaleLowerCase() : '';
            const family = unitFamily(unit);
            const key = family ? family.family : `unit:${unit}`;
            const sum = item.sums.get(key) ?? { base: 0, factor: family?.factor ?? 1, unit };
            sum.base += row.quantity * (family?.factor ?? 1);
            if (family && family.factor > sum.factor) {
                sum.factor = family.factor;
                sum.unit = unit;
            }
            item.sums.set(key, sum);
        }
    }

    const list = [...items.values()]
        .map(({ sums, recipes, ...item }) => ({
            ...item,
            amounts: [...sums.values()].map((s) => ({
                quantity: Math.round((s.base / s.factor) * 100) / 100,
                unit: s.unit || null,
            })),
            recipes: [...recipes],
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'fi', { sensitivity: 'base' }));

    return {
        start,
        end,
        dishes: entries.map((e) => ({
            date: e.date, meal: e.meal, name: e.recipe_name ?? e.title, recipe_id: e.recipe_id,
        })),
        items: list,
        noRecipe: entries.filter((e) => !e.recipe_id).map((e) => e.title),
    };
}

/** "this" (default), "next", or any date inside the wanted week -> that week's Monday. */
function resolveWeek(value) {
    const thisWeek = dates.startOfWeek(dates.today());
    if (value === 'next') return dates.addDays(thisWeek, 7);
    if (dates.isValidISODate(value)) return dates.startOfWeek(value);
    return thisWeek;
}

/** Amounts as one string, e.g. "1,5 kg, 2 kpl"; `formatNumber` is locale-aware. */
function amountText(item, formatNumber) {
    return item.amounts
        .map((a) => [formatNumber(a.quantity), a.unit].filter(Boolean).join(' '))
        .join(', ');
}

module.exports = {
    forWeek,
    resolveWeek,
    amountText,
};
