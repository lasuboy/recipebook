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
    SELECT ri.id, ri.ingredient_id, i.name, ri.quantity, ri.unit
    FROM recipe_ingredients ri
    JOIN ingredients i ON i.id = ri.ingredient_id
    -- Ingredients marked as never bought (e.g. water) are left out. For a row with
    -- alternatives this follows the row's own ingredient, the recipe's first choice.
    WHERE ri.recipe_id = ? AND i.skip_shopping = 0
    ORDER BY ri.position
`);

const selectAlternatives = db.prepare(`
    SELECT a.recipe_ingredient_id, a.ingredient_id, i.name
    FROM recipe_ingredient_alternatives a
    JOIN recipe_ingredients ri ON ri.id = a.recipe_ingredient_id
    JOIN ingredients i ON i.id = a.ingredient_id
    WHERE ri.recipe_id = ?
    ORDER BY a.position
`);

/**
 * Builds the shopping list for the week starting on `start` (a Monday).
 * Returns {
 *   start, end,
 *   dishes:   [{ date, meal, name, recipe_id }]  every dish cooked that week
 *   items:    [{ id, name, alternatives: [names], amounts: [{ quantity, unit }], unmeasured, recipes: [names] }]
 *   noRecipe: [names] dishes without a recipe, so without ingredients
 * }
 * Ingredients marked "not on the shopping list" on the ingredients page are left out.
 * `unmeasured` is true when at least one recipe lists the ingredient without an amount.
 * Rows with alternatives ("sitruuna- tai limemehua") are combined only with rows that have
 * the same alternatives, so a recipe that needs exactly lemon juice stays separate.
 */
function forWeek(start) {
    const end = dates.addDays(start, 6);
    const entries = selectEntries.all(start, end);
    const items = new Map();

    for (const entry of entries) {
        if (!entry.recipe_id) continue;
        const alternatives = new Map();
        for (const alt of selectAlternatives.all(entry.recipe_id)) {
            if (!alternatives.has(alt.recipe_ingredient_id)) alternatives.set(alt.recipe_ingredient_id, []);
            alternatives.get(alt.recipe_ingredient_id).push(alt);
        }
        for (const row of selectIngredients.all(entry.recipe_id)) {
            const alts = alternatives.get(row.id) ?? [];
            const itemKey = [row.ingredient_id, ...alts.map((a) => a.ingredient_id).sort((a, b) => a - b)].join('|');
            if (!items.has(itemKey)) {
                items.set(itemKey, {
                    id: row.ingredient_id, name: row.name, alternatives: alts.map((a) => a.name),
                    sums: new Map(), unmeasured: false, recipes: new Set(),
                });
            }
            const item = items.get(itemKey);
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
        .sort((a, b) => a.name.localeCompare(b.name, 'fi', { sensitivity: 'base' })
            || a.alternatives.length - b.alternatives.length);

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

/** The item's name with its alternatives, e.g. "Sitruunamehua tai limemehua"; `or` is translated. */
function itemName(item, or) {
    return [item.name, ...(item.alternatives ?? [])].join(` ${or} `);
}

module.exports = {
    forWeek,
    resolveWeek,
    amountText,
    itemName,
};
