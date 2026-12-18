# Recipe book

A self-hosted recipe book and weekly menu planner for the home network. It runs as a small
Node.js web app with a Bootstrap UI and stores everything in a single SQLite file.

- **Recipes**: add, edit and delete recipes with ingredients, amounts, preparation time,
  portions and instructions. Ingredient names autocomplete from earlier recipes.
- **Alternative ingredients**: an ingredient row can list ingredients that can be used
  instead with the same amount, e.g. "1 rkl sitruunamehua *or* limemehua". Click **or**
  next to the ingredient name in the recipe form and separate several with commas.
  Recipe import does not split these; it adds "sitruuna- tai limemehua" as one ingredient
  for you to correct.
- **Ingredients**: a page (linked from the recipe list and the footer) for renaming
  ingredients in every recipe at once. Renaming to a name that already exists offers to
  merge the two (e.g. "kermaa" into "Kerma"). Deleting an ingredient that recipes use asks
  whether to replace it with another ingredient, keeping amounts, units and notes, or to
  remove it from those recipes. An ingredient can also be left off the shopping list
  (e.g. water or tap water).
- **Import from a link**: paste the address of a recipe page and the new-recipe form is
  filled in for you to check before saving. See [Importing recipes](#importing-recipes).
- **Search**: find recipes by name, description or ingredient. Every word must match, and
  matching ignores case, including Finnish letters (`äidin` finds "Äidin lihakeitto").
- **Portion scaling**: on a recipe page, change the number of portions and the ingredient
  amounts are recalculated.
- **Weekly menu**: plan breakfast, lunch, dinner and snacks for each day. A dish can be
  marked to last 1–6 more days as leftovers, and it then appears on those days too. Dishes
  without a recipe (e.g. "Takeaway pizza") can be added as plain text.
- **Week planner**: fill the week with random recipes, optionally only ones that use
  certain ingredients and never ones that contain others. Keep the days you like, shuffle
  the rest and add the result to the weekly menu. See [Week planner](#week-planner).
- **Shopping list**: the front page lists every ingredient of the dishes planned for this
  week or next week, combined per ingredient (e.g. 2 dl + 500 ml cream = 7 dl).
  Ingredients marked on the ingredients page as not bought (such as water) are left out;
  for a row with alternatives the row's first ingredient decides. Home Assistant can read
  the list too.
- **Checking off the shopping list**: items can be checked as bought while shopping. This
  is meant for households without Home Assistant, using the front page on a phone; with
  Home Assistant, copy the list to its to-do list instead (see
  [Shopping list in Home Assistant](#shopping-list-in-home-assistant)). The checks belong
  to the week's list as it was: adding, removing or moving a dish with a recipe, or
  changing the ingredients of a recipe on the menu, resets them. The menu, planner and
  recipe pages warn about that beforehand.
- **Languages**: English and Finnish. The first visit follows the browser's language, and
  the choice can be changed from the navbar.
- **Light and dark theme**: choose light, dark or automatic (follows the operating system)
  from the navbar. The choice is remembered per browser.
- **Home Assistant**: a read-only JSON API, for example for showing today's dinner on a
  dashboard or copying the shopping list to a Home Assistant to-do list.
- **Updates from the app**: the standalone executable can update itself from the latest
  GitHub release, or from an uploaded file on servers without internet access. See
  [Updating the executable](#updating-the-executable).

There is no login. The app is meant to run inside a trusted home network, and anyone who
can reach it can add, edit and delete recipes, and install a new version of the
standalone executable (set `DISABLE_UPDATES=1` to prevent that). Do not expose it to the
internet. To report a security problem, see [SECURITY.md](SECURITY.md).

## Requirements

- Node.js 22 or newer (developed on Node.js 24)
- npm

The app runs on Windows and Linux. The `better-sqlite3` package contains a native module;
it ships prebuilt binaries for Windows, Linux (glibc and musl) and macOS on x64 and arm64,
so nothing is compiled during `npm ci`.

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
| `IMPORT_ALLOW_PRIVATE` | not set | Set to `1` to allow importing recipes from addresses inside your own network (see [Importing recipes](#importing-recipes)). |
| `UPDATE_REPO` | `lasuboy/recipebook` | GitHub repository (`owner/name`) whose releases the update page checks. |
| `GITHUB_TOKEN` | not set | Token for reading releases of a private repository. Not needed for a public one, except to avoid GitHub's rate limit. |
| `UPDATE_RESTART` | `auto` | How the app restarts after an update: `exit` leaves it to a service manager, `spawn` starts the new executable itself. `auto` uses `exit` under systemd and `spawn` otherwise. |
| `DISABLE_UPDATES` | not set | Set to `1` to turn off updating from the app. |
| `UPDATE_API_URL` | `https://api.github.com` | GitHub API address, e.g. for GitHub Enterprise or testing. |

## Week planner

The **Planner** page picks random recipes from the whole recipe book:

1. Choose the week, the meal (dinner by default) and the days to fill.
2. Optionally list ingredients to **use** (recipes need any or all of them) and to
   **leave out** (recipes with any of them are never picked), separated by commas.
3. Press **Generate**. Each day gets a different recipe; recipes already on the menu that
   week are not picked again. Days that already have the meal on the menu are skipped
   unless you untick that option.
4. Change a day's recipe or leftovers, or tick **Keep**, to keep it, and press **Shuffle**
   to re-pick the other days. Days covered by leftovers are not filled.
5. Press **Add to weekly menu**. Nothing is saved before that.

Ingredient terms match the start of words, so `sipuli` also finds "sipulia", and words
ending in -i also match their changed stem (`lohi` finds "lohta"). A term can match more
than intended (`kana` also finds "kananmunaa"), so the page lists which ingredient names
each term matched. If there are fewer matching recipes than days, the remaining days are
left empty rather than repeating a recipe.

Alternative ingredients count too: a row "kermaa *or* kaurakermaa" matches a **use** term
for either, and leaving out `kerma` does not block the recipe, because oat cream can be
used instead. A recipe is left out only when some row has no option without the excluded
ingredients.

## Importing recipes

On the **Add recipe** page, paste the address of a recipe page and press **Fetch recipe**.
The app downloads the page and fills in the form, but does not save anything. Check the
fields, fix what is wrong and press **Save**. Each imported ingredient shows the original
line from the site underneath, so the split into amount, unit and name is easy to check.

The importer reads the recipe data (schema.org Recipe) that many recipe sites include
for search engines. It works with, for example:

| Site | Works | Notes |
| --- | --- | --- |
| [Valio](https://www.valio.fi/reseptit/) | Yes | Decorations listed as "0 kg" become ingredients without an amount. |
| [Kotikokki](https://www.kotikokki.net/reseptit/) | Yes | Instructions often include the author's notes and tips; edit them as needed. |
| [K-Ruoka](https://www.k-ruoka.fi/reseptit) | No | The site blocks automated downloads (Cloudflare bot protection). |

Sites that do not include recipe data, or that block automated downloads, show an error
message and the recipe has to be typed in by hand.

Things to check after an import:

- **Ingredients**: amounts, units and names are guessed from text such as
  "1 prk (3,3 dl) kuohukermaa". Text in parentheses, text after a comma and Finnish
  preparation words at the end (e.g. "hienonnettuna") go to the note.
  Finnish names stay in the form the site uses (e.g. "sipulia" rather than "sipuli").
- **Preparation time**: the total time from the site, which may include waiting time
  (e.g. "overnight in the fridge").
- **Images** are not imported.

For safety, the importer only downloads from public internet addresses, so it cannot be
used to reach devices in your home network. If you run your own recipe site at home, set
`IMPORT_ALLOW_PRIVATE=1` to allow it.

## Running on Linux

### Quick install

On Ubuntu, Debian or Raspberry Pi OS (x64 or arm64, with systemd), one command installs
the latest release as a service:

```sh
curl -fsSL https://raw.githubusercontent.com/lasuboy/recipebook/main/install.sh | sudo bash
```

The script ([install.sh](install.sh)):

- downloads the release file for the machine's processor from GitHub and checks its
  SHA-256 checksum
- creates a `recipebook` system user, puts the executable and `settings/settings.env` in
  `/opt/recipebook` and the database in `/var/lib/recipebook`
- creates and starts the `recipebook` systemd service, then prints the address to open

It needs `curl` and `python3` (both are included in Ubuntu). Options go after
`bash -s --`, for example:

```sh
curl -fsSL https://raw.githubusercontent.com/lasuboy/recipebook/main/install.sh | sudo bash -s -- --port 8081
```

| Option | Description |
| --- | --- |
| `--port 8081` | Port for a new installation (default `8080`). Later, change `PORT` in `/opt/recipebook/settings/settings.env` and restart the service. |
| `--version 1.1.0` | Install that release instead of the latest. Older versions than the installed one are refused. |
| `--file PATH` | Install an executable downloaded earlier, on a machine without internet access. |
| `--uninstall` | Stop and remove the service and the executable. The database and settings are kept. |
| `--purge` | With `--uninstall`, also delete the database, the settings and the system user. |

Running the script again upgrades to the latest release and keeps the settings and the
database. It rewrites `/etc/systemd/system/recipebook.service`, keeping a changed one as
`recipebook.service.bak`; put your own service settings (for example
`Environment=TZ=Europe/Helsinki`) in a drop-in with `sudo systemctl edit recipebook`,
which is kept. Updating from the app's update page works too (see
[Updating the executable](#updating-the-executable)).

To read the script before running it, download it first:

```sh
curl -fsSLO https://raw.githubusercontent.com/lasuboy/recipebook/main/install.sh
less install.sh
sudo bash install.sh
```

If another device cannot open the app, check the firewall: with ufw,
`sudo ufw allow 8080/tcp`. The log is in `journalctl -u recipebook -f`.

### Installing from source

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

### Updating a source installation

```sh
cd /opt/recipebook
sudo git pull
sudo npm ci --omit=dev
sudo systemctl restart recipebook
```

Database changes are applied automatically when the app starts, and existing data is kept.
The footer shows the running version (from `version` in `package.json`), so you can check
that the update took effect. Running from source, the app cannot update itself; that is
only for the [standalone executable](#updating-the-executable).

### Standalone executable

Instead of installing Node.js and the source on the server, you can build a single
executable on the development machine with [`@yao-pkg/pkg`](https://github.com/yao-pkg/pkg):

```sh
npm run build                          # Linux and Windows, x64
node build.js linux                    # only Linux
node build.js linux --arch=arm64       # e.g. a Raspberry Pi
node build.js win --node=22            # another Node.js major version (default: the one running)
```

The output goes to `dist/<platform>/recipebook-v<version>` (`.exe` on Windows; non-x64
builds go to `dist/<platform>-<arch>/`), with `settings/settings.env` copied next to it.
The same files are also copied to `dist/release/` with the platform in the name (for
example `recipebook-v1.0.0-linux-x64` and `recipebook-v1.0.0-win-x64.exe`); those are the
files to attach to a GitHub release.
The views, translations, stylesheet, Bootstrap files and the SQLite library for the target
platform are inside the executable. The first build for each target downloads the Node.js
base binary, so it needs an internet connection.

The executable reads `settings/settings.env` and, unless `DB_PATH` is set, keeps `app.db`
in the folder the executable is in, so that folder must be writable (updating from the app
writes there too). On Linux, [install.sh](#quick-install) does the following for you, and
`--file` installs an executable you built yourself. To do it by hand, copy the file to the
server under a name without the version, so the service keeps working after updates, and
point the systemd service at it:

```sh
sudo install -o recipebook -m 755 recipebook-v1.0.0 /opt/recipebook/recipebook
sudo chown recipebook /opt/recipebook
```

```ini
WorkingDirectory=/opt/recipebook
ExecStart=/opt/recipebook/recipebook
Environment=DB_PATH=/var/lib/recipebook/app.db
Restart=on-failure
```

The Linux build targets glibc-based distributions (Debian, Ubuntu, Raspberry Pi OS), not
Alpine.

### Updating the executable

Open the update page by clicking the version number in the footer (`/update`).

- **From GitHub**: **Check for updates** looks up the latest release of `UPDATE_REPO`.
  Nothing is downloaded until you press **Install**. Drafts and pre-releases are skipped.
  While the repository is private, set `GITHUB_TOKEN` to a fine-grained token with
  read-only access to the repository's contents.
- **Upload a file**: for servers without internet access, download the file for the
  server's platform (shown on the page, e.g. `recipebook-v1.0.0-linux-x64`) on another
  device and upload it.

Either way, the new file is first run with `--version` to check that it is this app, runs
on this system and is not older than the running version (an older version might not
understand the database). It then replaces the running executable under the same name, the
previous one is kept next to it as `<name>.old`, and the app restarts:

- Under systemd the app exits with status 75 and `Restart=on-failure` (or `always`)
  starts the new version.
- Otherwise the app starts the new executable itself; on Windows it opens in a new console
  window. If a service manager other than systemd runs the app, set `UPDATE_RESTART=exit`.

To go back, stop the app and rename `<name>.old` to `<name>`. Only do that if the newer
version did not change the database.

To publish a release, build the executables, create a release on GitHub with a tag such as
`v1.0.0` and attach the files from `dist/release/`. The update page finds the file for each
platform by the end of its name (`-linux-x64`, `-win-x64.exe`, ...).

Update requests from other websites are refused, so a page opened in a browser on the home
network cannot install anything. Anyone who can open the app can, though; set
`DISABLE_UPDATES=1` if that is a concern.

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
| `GET /api/health` | `{ "status": "ok", "schema_version": 5 }` (the database schema version) |
| `GET /api/menu/today` | Today's menu (see below). |
| `GET /api/menu?start=YYYY-MM-DD&days=7` | Several days. `start` defaults to this week's Monday; `days` can be 1–31. |
| `GET /api/shopping-list?week=this` | Shopping list for `this` week (default), `next` week or the week containing a `YYYY-MM-DD` date (see below). |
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
    unique_id: recipebook_menu_today
    resource: http://192.168.1.20:8080/api/menu/today?lang=fi
    value_template: "{{ value_json.summary or 'Ei mitään suunniteltu' }}"
    json_attributes:
      - dinner
      - entries
    scan_interval: 900
```

- Replace `192.168.1.20:8080` with the address and port of the machine running the app.
  Open the same URL in a browser on another device first: if it does not load, Home
  Assistant cannot reach it either. Check that `HOST` is not `127.0.0.1` and that the
  firewall (on Windows, Windows Defender Firewall) allows the port. If Home Assistant runs
  in Docker, `localhost` means the container, not the machine.
- After adding the sensor, check the configuration and **restart** Home Assistant
  (Settings → System → Restart); reloading YAML does not add a new `platform: rest`
  sensor. If the sensor does not appear, look for "rest" in Settings → System → Logs.
- `unique_id` lets you rename the sensor and change its icon in the Home Assistant UI.
- `summary` is empty when nothing is planned for today; the `or '…'` part shows a
  text instead of an empty state.

### Shopping list in Home Assistant

`/api/shopping-list` returns the same list as the front page. Each item has a ready-made
`label` such as `"Kermaa 5 dl, 1 prk"`:

```json
{
  "start": "2026-11-30",
  "end": "2026-12-06",
  "week_number": 49,
  "count": 2,
  "checked_count": 0,
  "summary": "Kermaa, Lohta",
  "items": [
    {
      "name": "Kermaa",
      "amount": "5 dl, 1 prk",
      "amounts": [{ "quantity": 5, "unit": "dl" }, { "quantity": 1, "unit": "prk" }],
      "unmeasured": false,
      "label": "Kermaa 5 dl, 1 prk",
      "recipes": ["Lohikeitto"],
      "alternatives": [],
      "checked": false
    }
  ],
  "dishes": [{ "date": "2026-11-30", "meal": "dinner", "meal_label": "Päivällinen", "name": "Lohikeitto", "recipe_id": 2 }],
  "not_included": []
}
```

`unmeasured` is `true` when some recipe lists the ingredient without an amount (shown as
"as needed"). `not_included` lists planned dishes without a recipe. `alternatives` lists
ingredients that can be bought instead, and `label` then includes them (`"Sitruunamehua
tai limemehua 1 rkl"`). Rows with alternatives are combined only with rows that have the
same alternatives, so they stay separate from recipes that need exactly that ingredient.
Ingredients in `/api/recipes/:id` have the same `alternatives` field. `checked` is `true`
for items checked as bought on the front page, and `checked_count` counts them. Checking
items in the app is meant for households that shop without Home Assistant; with Home
Assistant, the to-do list below is the better place to tick items off. The script copies
every item regardless of `checked`.

To copy next week's list into a Home Assistant to-do list (such as the built-in Shopping
List), add a sensor and a script to `configuration.yaml`:

```yaml
sensor:
  - platform: rest
    name: Recipe book shopping list
    unique_id: recipebook_shopping_list
    resource: http://192.168.1.20:8080/api/shopping-list?week=next&lang=fi
    value_template: "{{ value_json.count }}"
    json_attributes:
      - start
      - items
    scan_interval: 3600

script:
  recipebook_to_shopping_list:
    alias: Copy recipe book shopping list
    sequence:
      - action: homeassistant.update_entity
        target:
          entity_id: sensor.recipe_book_shopping_list
      - repeat:
          for_each: "{{ state_attr('sensor.recipe_book_shopping_list', 'items') | map(attribute='label') | list }}"
          sequence:
            - action: todo.add_item
              target:
                entity_id: todo.shopping_list
              data:
                item: "{{ repeat.item }}"
```

Run the script from a dashboard button or an automation (for example every Sunday
evening). Each run adds the items again, so run it once per week. The sensor's state is
the number of items.

The API is read-only for now.

## Development

```sh
npm run dev         # start with automatic restart on file changes (nodemon)
npm test            # run the tests (uses an in-memory database, never app.db)
npm run build:css   # compile scss/style.scss to public/css/style.css
npm run watch:css   # recompile the stylesheet whenever it changes
npm run build       # build standalone executables into dist/ (see Standalone executable)
```

When adding files the app reads at runtime (new view folders, static files), check that
they are covered by `pkg.assets` in `package.json`, or the executable will not find them.

After changing `scss/style.scss`, run `npm run build:css` and commit the compiled
`public/css/style.css` together with the source. The Sass compiler prints deprecation
warnings from Bootstrap's own files; they are harmless.

### Project structure

```text
app.js              Express setup, middleware and the front page
db.js               Database connection and schema migrations
build.js            Builds standalone executables into dist/
install.sh          Linux installer for the released executable (systemd service)
models/             Database queries and logic (recipes, ingredients, menu, planner, shopping list)
routes/             Web pages (recipes, ingredients, menu, planner, shopping, update) and the JSON API (api.js)
lib/i18n.js         Language selection, translations and number/date formatting
lib/dates.js        Date helpers working in local time
lib/paths.js        Where settings and the database live (next to the executable when built)
lib/update.js       Updating the executable from GitHub or an uploaded file
lib/version.js      Semantic version parsing and comparison
lib/release.js      Release file names per platform (shared by build.js and the updater)
lib/import/         Recipe import: safe page download, schema.org extraction, ingredient parsing
locales/            Translations, one JSON file per language
views/              EJS templates (layout, pages, partials)
public/scripts/     Browser script: theme switch, ingredient rows, portion scaling, shopping list checks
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

Dates and numbers are formatted from the `format` section: the decimal separator, the
weekday names (Monday first; `weekdaysWithDate` is the form used before a date, such as
Finnish "maanantaina") and patterns such as `"{day}.{month}."`. A language without a
`format` section uses the English formats. They are not taken from the operating system
or Node.js, because the Linux executable only contains English locale data.

## License

GPL-3.0. See [LICENSE](LICENSE).
