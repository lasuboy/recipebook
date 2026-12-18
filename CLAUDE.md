# CLAUDE.md

Recipe book and weekly menu planner: Node.js + Express 5, EJS views with
express-ejs-layouts, Bootstrap 5.3, SQLite via better-sqlite3. See README.md for features,
configuration and deployment.

## Rules

- **Update README.md before every commit.** Before creating any commit, check whether the
  change affects anything README.md documents (features, configuration, API, scripts,
  project structure, deployment) and update it in the same commit.
- **Semantic versioning** (from 1.0.0 on): `version` in `package.json` is
  MAJOR.MINOR.PATCH. Bump MAJOR for incompatible changes (e.g. removing or renaming JSON
  API fields or settings, or anything that needs manual steps when upgrading), MINOR for
  new features and new database migrations, PATCH for fixes only. Keep
  `package-lock.json` in sync. Release tags are `v<version>` (annotated).

## Commands

- `npm start`: run the app (port from `settings/settings.env`, currently 8080)
- `npm run dev`: run with nodemon
- `npm test`: run tests with `node:test` against an in-memory database
- `npm run build:css`: compile `scss/style.scss` to `public/css/style.css`; commit both
- `npm run build`: standalone executables with `@yao-pkg/pkg` into
  `dist/<platform>/recipebook-v<version>` (`node build.js linux|win|macos [--arch=arm64] [--node=22]`),
  plus release-named copies in `dist/release/`

## Conventions

- **Windows for development, Linux in production.** Build paths with `path.join`, keep
  file and folder names case-exact, and avoid shell-specific npm scripts.
- **Schema changes** go in a new entry at the end of `MIGRATIONS` in `db.js`. Never edit a
  released migration. Migrations run when `db.js` is loaded, so models can prepare
  statements at load time.
- **Text in the UI** goes through `t('key')`. Add every new key to both `locales/en.json`
  and `locales/fi.json`.
- **Dates, numbers and sorting** on the server use `formatDate`/`formatNumber` and
  `compareText` from `lib/i18n.js`, never `Intl.DateTimeFormat`, `Intl.NumberFormat`,
  `toLocaleDateString` or `localeCompare` with a locale: the Linux executable's Node.js
  has English locale data only (small-icu), so those silently fall back to US English.
  The browser script may use `Intl`.
- **Case-insensitive matching** uses the `fold()` SQL function, not `LOWER()`, `LIKE` alone
  or `COLLATE NOCASE`, which only handle ASCII and miss ä/ö/å.
- **Dates** are local `YYYY-MM-DD` strings handled with `lib/dates.js`. Do not use
  `Date#toISOString()`; it converts to UTC and shifts the day.
- **Validation** lives in the models (`validate()` returns `{ values, errors }` with i18n
  keys as error messages); routes re-render the form with status 400 on errors.
- **JSON API** (`routes/api.js`) is used by Home Assistant. Keep existing response fields
  stable; add new fields rather than renaming or removing them.
- **Recipe import** (`lib/import/`) only fills the form; it never saves. All outgoing
  requests must go through `fetchPage()`, which blocks private/local addresses at connect
  time. Ingredient parsing is best effort; add real-world lines to `test/import.test.js`
  when fixing a parsing case.
- **Executable builds**: files read at runtime must be listed in `pkg.assets` in
  `package.json`. Locate writable or user-edited files (database, settings) with
  `DATA_DIR` from `lib/paths.js`, never `__dirname`, which is read-only inside the
  executable. Modules loaded by name at runtime must be required explicitly (as `ejs` is in
  `app.js`). `buildConfig()` in `build.js` bundles only the target's better-sqlite3
  prebuild; a new native addon needs the same treatment there.
- **In-app update** (`lib/update.js`, `routes/update.js`): a new executable is verified by
  running it with `--version`, which `app.js` handles before loading settings or the
  database; keep that first and keep the output `<name> <version>`. Release file names
  come from `lib/release.js` (used by `build.js` too); do not change them, or older
  versions cannot find their update; `install.sh` relies on them and on the
  `<name> <version>` output too. Update POSTs are rejected when they come from another
  site (`sameOrigin()`); keep that check for anything that installs or runs files.
- **No login**: the app runs in a home network. Pages must keep working without
  JavaScript where practical; `public/scripts/app.js` only enhances them.
