const Database = require('better-sqlite3');

const db = new Database('app.db');

// SQLite has foreign key enforcement off by default; it must be enabled per connection.
db.pragma('foreign_keys = ON');

// OPTIONAL: "Though not required, it is generally important to set the WAL pragma for performance reasons."
// SEE: https://github.com/WiseLibs/better-sqlite3/blob/master/docs/performance.md
//db.pragma('journal_mode = WAL');

const CREATE_RECIPES_QUERY = `
    CREATE TABLE IF NOT EXISTS recipes (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        preptime_minutes INTEGER CHECK (preptime_minutes > 0),
        portions INTEGER CHECK (portions > 0),
        preparation TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    ) STRICT
`;

const CREATE_INGREDIENTS_QUERY = `
    CREATE TABLE IF NOT EXISTS ingredients (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE
    ) STRICT
`;

// Links recipes to ingredients. quantity/unit are separate so amounts can be scaled by portions;
// position keeps the ingredient order as written in the recipe.
const CREATE_RECIPE_INGREDIENTS_QUERY = `
    CREATE TABLE IF NOT EXISTS recipe_ingredients (
        recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
        ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
        quantity REAL CHECK (quantity > 0),
        unit TEXT,
        note TEXT,
        position INTEGER NOT NULL,
        PRIMARY KEY (recipe_id, ingredient_id)
    ) STRICT
`;

// Speeds up "which recipes use this ingredient?" lookups
// (the primary key already covers lookups by recipe_id).
const CREATE_RECIPE_INGREDIENTS_INDEX_QUERY = `
    CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_ingredient
        ON recipe_ingredients (ingredient_id)
`;

function init() {
    db.exec(CREATE_RECIPES_QUERY);
    db.exec(CREATE_INGREDIENTS_QUERY);
    db.exec(CREATE_RECIPE_INGREDIENTS_QUERY);
    db.exec(CREATE_RECIPE_INGREDIENTS_INDEX_QUERY);
}

module.exports = {
    db,
    init
}
