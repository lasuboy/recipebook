// Update page: check GitHub for a new release, install it, or upload an executable (for
// servers without internet access).
const express = require('express');
const busboy = require('busboy');
const update = require('../lib/update');
const { compareVersions } = require('../lib/version');
const { currentPlatform, assetName } = require('../lib/release');

const router = express.Router();

// How long the "restarting" page waits before reloading.
const RELOAD_SECONDS = 10;

/**
 * Rejects requests sent by other sites. There is no login, so without this any web page
 * opened on the home network could post a file here and have it run.
 */
function sameOrigin(req) {
    const site = req.get('Sec-Fetch-Site');
    if (site && site !== 'same-origin' && site !== 'none') return false;
    const origin = req.get('Origin');
    if (!origin) return true;
    try {
        return new URL(origin).host === req.host;
    } catch {
        return false;
    }
}

function render(req, res, { status = 200, release = null, error = null, notice = null } = {}) {
    const { platform, arch } = currentPlatform();
    const config = update.config();
    res.status(status).render('pages/update/index', {
        title: req.t('update.title'),
        current: update.CURRENT_VERSION,
        reason: update.unavailableReason(),
        platform: `${platform}-${arch}`,
        exampleFile: assetName(update.APP_NAME, update.CURRENT_VERSION, platform, arch),
        repo: config.repo,
        release,
        newer: release ? compareVersions(release.version, update.CURRENT_VERSION) > 0 : false,
        error: error && req.t(error.key, error.params),
        notice,
    });
}

/** Shows an UpdateError on the page; anything else goes to the error handler. */
function fail(req, res, next, err, options = {}) {
    if (err instanceof update.UpdateError) return render(req, res, { status: 400, error: err, ...options });
    next(err);
}

function restartAfterResponse(req, res, version) {
    const server = req.socket.server;
    res.on('finish', () => setTimeout(() => update.restart(server), 300));
    res.render('pages/update/restarting', {
        title: req.t('update.title'),
        version,
        refresh: { seconds: RELOAD_SECONDS, url: '/update' },
    });
}

router.get('/', async (req, res, next) => {
    if (req.query.check !== '1') return render(req, res);
    try {
        render(req, res, { release: await update.latestRelease() });
    } catch (err) {
        fail(req, res, next, err);
    }
});

// Every change goes through these checks first.
router.use((req, res, next) => {
    if (req.method !== 'POST') return next();
    if (!sameOrigin(req)) return res.status(403).send('Forbidden');
    const reason = update.unavailableReason();
    if (reason) return fail(req, res, next, new update.UpdateError(reason));
    next();
});

router.post('/github', async (req, res, next) => {
    try {
        const version = await update.exclusive(async () => {
            const release = await update.latestRelease();
            // The page showed a specific version; install only that one.
            if (release.version !== req.body?.version) throw new update.UpdateError('update.errors.changed');
            if (compareVersions(release.version, update.CURRENT_VERSION) <= 0) {
                throw new update.UpdateError('update.upToDate');
            }
            if (!release.asset) {
                const { platform, arch } = currentPlatform();
                throw new update.UpdateError('update.errors.noAsset', { platform: `${platform}-${arch}` });
            }
            await update.download(release.asset);
            return update.install({ expectedVersion: release.version });
        });
        restartAfterResponse(req, res, version);
    } catch (err) {
        fail(req, res, next, err);
    }
});

/** Streams the uploaded file (form field "file") to the staging file. */
function receiveUpload(req) {
    return new Promise((resolve, reject) => {
        let parser;
        try {
            parser = busboy({ headers: req.headers, limits: { files: 1, fileSize: update.MAX_SIZE } });
        } catch {
            return reject(new update.UpdateError('update.errors.noFile'));
        }
        let staging = null;
        let tooLarge = false;
        parser.on('file', (field, stream) => {
            if (field !== 'file' || staging) return stream.resume();
            stream.on('limit', () => { tooLarge = true; });
            staging = update.stage(stream);
            // Stop reading the request if the file cannot be written.
            staging.catch((err) => {
                req.unpipe(parser);
                req.resume();
                reject(err);
            });
        });
        parser.on('close', () => {
            if (!staging) return reject(new update.UpdateError('update.errors.noFile'));
            staging.then(() => {
                if (!tooLarge) return resolve();
                update.cleanup();
                reject(new update.UpdateError('update.errors.tooLarge', { max: update.MAX_SIZE / 1024 / 1024 }));
            }, reject);
        });
        parser.on('error', () => reject(new update.UpdateError('update.errors.incomplete')));
        req.pipe(parser);
    });
}

router.post('/upload', async (req, res, next) => {
    try {
        const version = await update.exclusive(async () => {
            await receiveUpload(req);
            return update.install();
        });
        restartAfterResponse(req, res, version);
    } catch (err) {
        fail(req, res, next, err);
    }
});

module.exports = router;
