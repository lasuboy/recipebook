# Recipe book

A self-hosted recipe book and weekly menu planner for the home network. It runs as a small
Node.js web app with a Bootstrap UI and stores everything in a single SQLite file.

- **Recipes**: add, edit and delete recipes with ingredients, amounts, preparation time,
  portions and instructions. Ingredient names autocomplete from earlier recipes.
- **Search**: find recipes by name, description or ingredient. Every word must match, and
  matching ignores case, including Finnish letters (`äidin` finds "Äidin lihakeitto").
- **Portion scaling**: on a recipe page, change the number of portions and the ingredient
  amounts are recalculated.
- **Weekly menu**: plan breakfast, lunch, dinner and snacks for each day. A dish can be
  marked to last 1–6 more days as leftovers, and it then appears on those days too. Dishes
  without a recipe (e.g. "Takeaway pizza") can be added as plain text.
- **Languages**: English and Finnish. The first visit follows the browser's language, and
  the choice can be changed from the navbar.
- **Light and dark theme**: choose light, dark or automatic (follows the operating system)
  from the navbar. The choice is remembered per browser.
- **Home Assistant**: a read-only JSON API, for example for showing today's dinner on a
  dashboard.

There is no login. The app is meant to run inside a trusted home network, and anyone who
can reach it can add, edit and delete recipes. Do not expose it to the internet.

## Requirements

- Node.js 20.12 or newer (developed on Node.js 24)
- npm

The app runs on Windows and Linux. The `better-sqlite3` package contains a native module,
so run `npm ci` on the machine that runs the app instead of copying `node_modules` from
another operating system.

## Getting started

```sh
npm ci
npm start
```

Then open <http://localhost:8080> (the port comes from `settings/settings.env`).

The database file `app.db` is created automatically on the first start. It is not stored
in git.

## Configuration

Settings are read from environment variables. For convenience they can also be written to
`settings/settings.env`, one `NAME=value` per line. Variables that are already set in the
environment (for example by systemd or Docker) take precedence over the file.

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` (`8080` in `settings.env`) | Port the web server listens on. |
| `HOST` | `0.0.0.0` | Address to listen on. `0.0.0.0` makes the app reachable from other devices on the network; use `127.0.0.1` to allow only the same machine. |
| `DB_PATH` | `app.db` in the app folder | Location of the SQLite database file. The folder is created if needed. |
| `DEFAULT_LANG` | `en` | Language used when the browser prefers neither English nor Finnish (`en` or `fi`). |
| `TZ` | system time zone | Time zone used to decide what "today" is, e.g. `Europe/Helsinki`. |
| `BASE_URL` | taken from the request | Base address used for links in API responses, e.g. `http://recipes.home:8080`. |
| `TRUST_PROXY` | not set | Set to `1` when the app runs behind a reverse proxy, so links use the proxy's address. |

## Running on Linux

The steps below install the app to `/opt/recipebook`, keep the database in
`/var/lib/recipebook` and run it as a systemd service. Adjust paths and the user to taste.

```sh
sudo useradd --system --home /var/lib/recipebook --create-home recipebook
sudo git clone https://github.com/lasuboy/recipebook.git /opt/recipebook
cd /opt/recipebook
sudo npm ci --omit=dev
```

`npm ci --omit=dev` installs only what the app needs to run. The compiled stylesheet
`public/css/style.css` is stored in git, so the Sass build is not needed on the server.

Create `/etc/systemd/system/recipebook.service`:

```ini
[Unit]
Description=Recipe book
After=network.target

[Service]
Type=simple
User=recipebook
WorkingDirectory=/opt/recipebook
ExecStart=/usr/bin/node app.js
Environment=NODE_ENV=production
Environment=PORT=8080
Environment=DB_PATH=/var/lib/recipebook/app.db
Environment=TZ=Europe/Helsinki
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Then start it and enable it at boot:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now recipebook
journalctl -u recipebook -f   # view the log
```

### Updating

```sh
cd /opt/recipebook
sudo git pull
sudo npm ci --omit=dev
sudo systemctl restart recipebook
```

Database changes are applied automatically when the app starts, and existing data is kept.

### Backups

The database is a single SQLite file in WAL mode, which means `app.db-wal` and
`app.db-shm` may hold recent changes next to it. To back up safely while the app is
running, use SQLite's backup command:

```sh
sqlite3 /var/lib/recipebook/app.db ".backup '/path/to/backup/recipebook-$(date +%F).db'"
```

Alternatively, stop the service and copy `app.db`.

## Home Assistant integration

All API endpoints return JSON and accept `?lang=en` or `?lang=fi` for translated meal
names. Without it, the request's `Accept-Language` header is used.

| Endpoint | Returns |
| --- | --- |
| `GET /api/health` | `{ "status": "ok", "schema_version": 2 }` |
| `GET /api/menu/today` | Today's menu (see below). |
| `GET /api/menu?start=YYYY-MM-DD&days=7` | Several days. `start` defaults to this week's Monday; `days` can be 1–31. |
| `GET /api/recipes?q=search+words` | Recipes matching the search, or all recipes without `q`. |
| `GET /api/recipes/:id` | One recipe with its ingredients, or 404. |

Example response from `/api/menu/today?lang=fi`:

```json
{
  "date": "2026-11-29",
  "weekday": "sunnuntai",
  "entries": [
    {
      "id": 1,
      "date": "2026-11-29",
      "meal": "dinner",
      "meal_label": "Päivällinen",
      "name": "Äidin lihakeitto",
      "recipe_id": 1,
      "url": "http://recipes.home:8080/recipes/1",
      "note": null,
      "leftover_days": 2,
      "is_leftover": false,
      "cooked_on": "2026-11-29"
    }
  ],
  "dinner": "Äidin lihakeitto",
  "summary": "Päivällinen: Äidin lihakeitto"
}
```

- `entries` also lists leftovers from earlier days, with `is_leftover: true` and
  `cooked_on` set to the day the dish was made.
- `dinner` is the name of today's dinner, or `null`.
- `summary` is a short text of the whole day, at most 255 characters, so it fits in a
  Home Assistant sensor state.

A REST sensor in Home Assistant's `configuration.yaml`:

```yaml
sensor:
  - platform: rest
    name: Menu today
    resource: http://recipes.home:8080/api/menu/today?lang=fi
    value_template: "{{ value_json.summary }}"
    json_attributes:
      - dinner
      - entries
    scan_interval: 900
```

The API is read-only for now.

## Development

```sh
npm run dev         # start with automatic restart on file changes (nodemon)
npm test            # run the tests (uses an in-memory database, never app.db)
npm run build:css   # compile scss/style.scss to public/css/style.css
npm run watch:css   # recompile the stylesheet whenever it changes
```

After changing `scss/style.scss`, run `npm run build:css` and commit the compiled
`public/css/style.css` together with the source. The Sass compiler prints deprecation
warnings from Bootstrap's own files; they are harmless.

### Project structure

```text
app.js              Express setup, middleware and the front page
db.js               Database connection and schema migrations
models/             Database queries and input validation (recipes, menu)
routes/             Web pages (recipes, menu) and the JSON API (api.js)
lib/i18n.js         Language selection, translations and number/date formatting
lib/dates.js        Date helpers working in local time
locales/            Translations, one JSON file per language
views/              EJS templates (layout, pages, partials)
public/scripts/     Browser script: theme switch, ingredient rows, portion scaling
scss/               Stylesheet source (Bootstrap with custom variables)
settings/           settings.env with default settings
test/               Tests (node:test)
```

### Changing the database

The schema is versioned with SQLite's `user_version`. Each entry in the `MIGRATIONS`
list in `db.js` upgrades the database by one version and runs automatically on startup.
To change the schema, add a new entry at the end of the list. Never edit a migration that
has already been released, because existing databases have already run it.

### Adding a language

1. Copy `locales/en.json` to `locales/<code>.json` (for example `sv.json`) and translate
   the values. Keys that are missing fall back to English.
2. Add the language's own name under `languages` in every locale file.

The language appears in the navbar automatically. Plural texts are objects such as
`{ "one": "{count} day", "other": "{count} days" }`; the right form is chosen with the
language's plural rules.

## License

GPL-3.0. See [LICENSE](LICENSE).
