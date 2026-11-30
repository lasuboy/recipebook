const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { DATA_DIR } = require('./lib/paths');

// DB_PATH lets the Linux deployment keep the database outside the code directory,
// e.g. DB_PATH=/var/lib/recipebook/app.db. Use ":memory:" for tests.
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db');

if (DB_PATH !== ':memory:') {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}

const db = new Database(DB_PATH);

// SQLite has foreign key enforcement off by default; it must be enabled per connection.
db.pragma('foreign_keys = ON');
// WAL lets readers (e.g. Home Assistant polling the API) work while a write is in progress.
if (DB_PATH !== ':memory:') {
    db.pragma('journal_mode = WAL');
}

// SQLite's lower()/LIKE/NOCASE only fold ASCII letters, so "Ä" and "ä" would not match.
// fold() does Unicode-aware lowercasing for searching and duplicate checks.
db.function('fold', { deterministic: true }, (value) =>
    value == null ? null : String(value).toLocaleLowerCase()
);

// Each entry upgrades the schema by one version. PRAGMA user_version records how far a
// database has been migrated, so existing databases are upgraded in place on startup.
// Never edit a migration that has already shipped; add a new one instead.
const MIGRATIONS = [
    // 1: recipes and ingredients
    `
    CREATE TABLE recipes (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        preptime_minutes INTEGER CHECK (preptime_minutes > 0),
        portions INTEGER CHECK (portions > 0),
        preparation TEXT NOT NULL,
        source TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    ) STRICT;

    CREATE TABLE ingredients (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE
    ) STRICT;

    -- Own id instead of (recipe_id, ingredient_id) as the key, so the same ingredient
    -- can appear twice in one recipe (e.g. butter for the dough and for the frosting).
    CREATE TABLE recipe_ingredients (
        id INTEGER PRIMARY KEY,
        recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
        quantity REAL CHECK (quantity > 0),
        unit TEXT,
        note TEXT,
        position INTEGER NOT NULL,
        UNIQUE (recipe_id, position)
    ) STRICT;

    CREATE INDEX idx_recipe_ingredients_ingredient ON recipe_ingredients (ingredient_id);
    `,

    // 2: weekly menu
    `
    -- A menu entry is either a recipe or a free-text dish (e.g. "Takeaway pizza").
    -- leftover_days = how many following days the same dish is eaten as leftovers.
    CREATE TABLE menu_entries (
        id INTEGER PRIMARY KEY,
        date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        meal TEXT NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
        recipe_id INTEGER REFERENCES recipes(id) ON DELETE CASCADE,
        title TEXT,
        leftover_days INTEGER NOT NULL DEFAULT 0 CHECK (leftover_days BETWEEN 0 AND 6),
        note TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        CHECK (recipe_id IS NOT NULL OR title IS NOT NULL)
    ) STRICT;

    CREATE INDEX idx_menu_entries_date ON menu_entries (date);
    CREATE INDEX idx_menu_entries_recipe ON menu_entries (recipe_id);
    `,

    // 3: alternative ingredients ("1 rkl sitruuna- tai limemehua")
    `
    -- Other ingredients that can be used instead of a row's ingredient, with the same
    -- amount, unit and note. The row's own ingredient is the first choice.
    CREATE TABLE recipe_ingredient_alternatives (
        id INTEGER PRIMARY KEY,
        recipe_ingredient_id INTEGER NOT NULL REFERENCES recipe_ingredients(id) ON DELETE CASCADE,
        ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
        position INTEGER NOT NULL,
        UNIQUE (recipe_ingredient_id, position),
        UNIQUE (recipe_ingredient_id, ingredient_id)
    ) STRICT;

    CREATE INDEX idx_recipe_ingredient_alternatives_ingredient
        ON recipe_ingredient_alternatives (ingredient_id);
    `,

    // 4: ingredients that are never bought (e.g. water) are left off the shopping list
    `
    ALTER TABLE ingredients ADD COLUMN skip_shopping INTEGER NOT NULL DEFAULT 0
        CHECK (skip_shopping IN (0, 1));
    `,

    // 5: shopping list items checked as bought
    `
    -- item_key identifies a shopping list item (see models/shopping.js). fingerprint is
    -- the week's list when the item was checked: when the week's dishes or their recipes
    -- change, the fingerprint no longer matches and the checks are discarded.
    CREATE TABLE shopping_checks (
        week_start TEXT NOT NULL CHECK (week_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        item_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        checked_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (week_start, item_key)
    ) STRICT;
    `,
];

function init() {
    const current = db.pragma('user_version', { simple: true });
    if (current > MIGRATIONS.length) {
        throw new Error(
            `Database schema version ${current} is newer than this app supports (${MIGRATIONS.length}).`
        );
    }
    for (let version = current; version < MIGRATIONS.length; version++) {
        db.transaction(() => {
            db.exec(MIGRATIONS[version]);
            db.pragma(`user_version = ${version + 1}`);
        })();
    }
}

// Migrate as soon as the module is loaded: the models prepare their statements at load
// time, so the tables must exist before any of them is required. init() is idempotent.
init();

module.exports = {
    db,
    init,
};
