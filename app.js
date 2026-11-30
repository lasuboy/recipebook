//-- Version check --------------------------------------------------------------------------------
// "recipebook --version" prints the version and exits before the settings or the database
// are touched. The in-app update runs a new executable this way to check it before
// installing it, so this must stay first.
if (process.argv.includes('--version')) {
    const { name, version } = require('./package.json');
    console.log(`${name} ${version}`);
    process.exit(0);
}

//-- Module imports -------------------------------------------------------------------------------
const express = require('express');
const path = require('path');
const fs = require('fs');
const expressLayouts = require('express-ejs-layouts');
const ejs = require('ejs');
const { DATA_DIR, IS_PACKAGED } = require('./lib/paths');

//-- Settings -------------------------------------------------------------------------------------
// Values already set in the environment (e.g. by systemd or Docker) take precedence over the file.
// In a built executable the file is read from settings/ next to the executable.
const SETTINGS_FILE = path.join(DATA_DIR, 'settings', 'settings.env');
if (fs.existsSync(SETTINGS_FILE)) {
    process.loadEnvFile(SETTINGS_FILE);
}

//-- Internal imports -----------------------------------------------------------------------------
// Required after the settings are loaded, because db.js reads DB_PATH.
// Loading db.js opens the database and applies any pending schema migrations.
require('./db');
const i18n = require('./lib/i18n');
const recipes = require('./models/recipes');
const menu = require('./models/menu');
const shopping = require('./models/shopping');
const dates = require('./lib/dates');
const update = require('./lib/update');

//-- Constant values ------------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
// 0.0.0.0 makes the app reachable from other devices on the home network.
const HOST = process.env.HOST || '0.0.0.0';

// Messages that may be shown via ?msg= after a redirect.
const FLASH_MESSAGES = new Set([
    'recipe.created', 'recipe.updated', 'recipe.deleted', 'menu.added', 'menu.removed',
    'ingredients.renamed', 'ingredients.merged', 'ingredients.shoppingSaved',
    'shopping.reset', 'shopping.cleared', 'ingredients.replaced', 'ingredients.deleted',
]);

//-- View engine + layouts ------------------------------------------------------------------------
const app = express();
// Registered explicitly: Express would otherwise require('ejs') by name at runtime, which
// the executable builder cannot detect.
app.engine('ejs', ejs.__express);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');
app.disable('x-powered-by');
// Shown in the footer; read once at startup, so a new version appears after a restart.
app.locals.appVersion = require('./package.json').version;
// Set TRUST_PROXY=1 when running behind a reverse proxy (e.g. nginx or Home Assistant ingress),
// so generated links use the proxy's protocol and host.
if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);

//-- Static files ---------------------------------------------------------------------------------
app.use('/js', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/js')));
app.use('/bicons', express.static(path.join(__dirname, 'node_modules/bootstrap-icons/icons')));
app.use('/bicons-font', express.static(path.join(__dirname, 'node_modules/bootstrap-icons/font')));
app.use(express.static(path.join(__dirname, 'public')));

//-- Request handling -----------------------------------------------------------------------------
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(i18n.middleware);
app.use((req, res, next) => {
    res.locals.currentPath = req.path;
    res.locals.searchQuery = '';
    res.locals.title = null;
    // { seconds, url } adds a meta refresh to the page (used while the app restarts).
    res.locals.refresh = null;
    res.locals.addDays = dates.addDays;
    const msg = String(req.query.msg ?? '');
    res.locals.flash = FLASH_MESSAGES.has(msg) ? req.t(msg) : null;
    next();
});

//-- Routes ---------------------------------------------------------------------------------------
app.use('/api', require('./routes/api'));
app.use('/recipes', require('./routes/recipes'));
app.use('/ingredients', require('./routes/ingredients'));
app.use('/menu', require('./routes/menu'));
app.use('/planner', require('./routes/planner'));
app.use('/update', require('./routes/update'));
app.use('/shopping', require('./routes/shopping'));

app.get('/', (req, res) => {
    const [today] = menu.days(dates.today(), 1);
    const shoppingWeek = req.query.shop === 'next' ? 'next' : 'this';
    res.render('pages/index', {
        today,
        recent: recipes.search({ limit: 6 }),
        shoppingWeek,
        shoppingList: shopping.forWeek(shopping.resolveWeek(shoppingWeek)),
        shoppingAmount: (item) => shopping.amountText(item, res.locals.formatNumber),
        shoppingName: (item) => shopping.itemName(item, req.t('recipe.or')),
    });
});

// Language switch: remembers the choice in a cookie and returns to the previous page.
app.get('/lang/:code', (req, res) => {
    if (i18n.SUPPORTED.includes(req.params.code)) {
        res.cookie('lang', req.params.code, {
            maxAge: 365 * 24 * 60 * 60 * 1000, sameSite: 'lax', httpOnly: true,
        });
    }
    let back = '/';
    try {
        // Only the path of the referring page is used, so this cannot redirect to another site.
        const referer = new URL(req.get('Referer'));
        if (referer.host === req.get('host')) back = referer.pathname + referer.search;
    } catch {
        // No or invalid Referer: go to the front page.
    }
    res.redirect(back);
});

app.use((req, res) => {
    res.status(404).render('pages/error', {
        title: req.t('errors.notFoundTitle'),
        heading: req.t('errors.notFoundTitle'),
        message: req.t('errors.notFoundText'),
    });
});

// Express recognizes error handlers by their four arguments.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    console.error(err);
    const t = req.t ?? ((key) => key);
    if (req.path.startsWith('/api/')) {
        return res.status(err.status || 500).json({ error: 'server_error' });
    }
    res.status(err.status || 500).render('pages/error', {
        title: t('errors.serverTitle'),
        heading: t('errors.serverTitle'),
        message: t('errors.serverText'),
    });
});

//-- Begin express app ----------------------------------------------------------------------------
// A file left behind by an interrupted update.
if (IS_PACKAGED) update.cleanup();

// After an in-app update the new process may start before the old one has released the
// port, so a busy port is retried for a while before giving up.
const LISTEN_RETRIES = 20;
const server = app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT} (v${app.locals.appVersion})`);
});
let listenAttempts = 0;
server.on('error', (err) => {
    if (err.code !== 'EADDRINUSE' || ++listenAttempts > LISTEN_RETRIES) throw err;
    setTimeout(() => server.listen(PORT, HOST), 500);
});
