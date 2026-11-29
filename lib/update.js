// In-app update of the standalone executable: from a GitHub release or from an uploaded
// file. The new executable is written next to the running one, checked by running it with
// --version, swapped in place (the previous one is kept as "<name>.old") and the app restarts.
// Updating only works in the executable built with build.js; with `node app.js` use git.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const packageJson = require('../package.json');
const { IS_PACKAGED } = require('./paths');
const { parseVersion, compareVersions } = require('./version');
const { pickAsset, currentPlatform } = require('./release');

const APP_NAME = packageJson.name;
const CURRENT_VERSION = packageJson.version;
// Exit status that asks a service manager (systemd: Restart=on-failure or always) to start
// the app again. 75 is EX_TEMPFAIL.
const RESTART_EXIT_CODE = 75;
// Upper limit for an uploaded or downloaded executable; current builds are about 100 MB.
const MAX_SIZE = 400 * 1024 * 1024;
const VERSION_TIMEOUT = 20 * 1000;
const API_TIMEOUT = 15 * 1000;
const DOWNLOAD_TIMEOUT = 10 * 60 * 1000;

/** An expected failure, shown to the user: `key` is an i18n key, `params` its values. */
class UpdateError extends Error {
    constructor(key, params = {}) {
        super(key);
        this.key = key;
        this.params = params;
    }
}

/** "owner/repo" from package.json's repository URL. */
function defaultRepo() {
    const url = packageJson.repository?.url ?? '';
    const match = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(url);
    return match ? match[1] : '';
}

/** Settings, read on every use so tests can change them. */
function config() {
    const env = process.env;
    return {
        enabled: env.DISABLE_UPDATES !== '1',
        repo: (env.UPDATE_REPO ?? defaultRepo()).trim(),
        token: (env.GITHUB_TOKEN ?? '').trim(),
        apiUrl: (env.UPDATE_API_URL || 'https://api.github.com').replace(/\/+$/, ''),
        restart: ['exit', 'spawn'].includes(env.UPDATE_RESTART) ? env.UPDATE_RESTART : 'auto',
    };
}

/** Why the app cannot update itself (an i18n key), or null if it can. */
function unavailableReason() {
    if (!config().enabled) return 'update.disabled';
    if (!IS_PACKAGED) return 'update.notPackaged';
    return null;
}

//-- Files ----------------------------------------------------------------------------------------

// Paths are passed in (defaulting to the running executable) so tests can use temporary files.
function files(target = process.execPath) {
    const { dir, name, ext } = path.parse(target);
    return {
        target,
        // The ".exe" stays last on Windows so the file can be run for the version check.
        staged: path.join(dir, `${name}.update${ext}`),
        backup: `${target}.old`,
    };
}

/** Removes a half-written update left behind by a crash or power cut. */
function cleanup(target) {
    fs.rmSync(files(target).staged, { force: true });
}

function writeError(err, file) {
    if (err instanceof UpdateError) return err;
    if (['EACCES', 'EPERM', 'EROFS'].includes(err.code)) {
        return new UpdateError('update.errors.notWritable', { folder: path.dirname(file) });
    }
    if (err.code === 'ENOSPC') return new UpdateError('update.errors.diskFull');
    return err;
}

// pkg adds PKG_EXECPATH to child processes, which would make an executable started from the
// same path treat its first argument as a script. An empty value starts the app normally.
function childEnv() {
    return { ...process.env, PKG_EXECPATH: '' };
}

/**
 * Runs `file --version` and returns the version it prints ("recipebook 1.0.0").
 * Fails if the file is not this app or cannot run on this system.
 */
function readVersion(file) {
    return new Promise((resolve, reject) => {
        const notExecutable = new UpdateError('update.errors.notExecutable');
        const options = { timeout: VERSION_TIMEOUT, env: childEnv(), windowsHide: true };
        try {
            execFile(file, ['--version'], options, (err, stdout) => {
                const match = new RegExp(`^${APP_NAME} (\\S+)$`).exec(String(stdout).trim());
                const version = match && parseVersion(match[1]);
                if (version) return resolve(version.text);
                reject(notExecutable);
            });
        } catch {
            // Windows refuses a file that is not a program before starting anything.
            reject(notExecutable);
        }
    });
}

/**
 * Checks the staged executable and swaps it in place of the running one.
 * `expectedVersion` (from a GitHub release) must match what the file reports. Older
 * versions are refused: they may not understand the database after a schema change.
 * Returns the new version. The running process keeps working until it is restarted.
 */
async function install({
    target = process.execPath, expectedVersion = null, currentVersion = CURRENT_VERSION,
    // Tests pass a stand-in, since they cannot build a real executable.
    versionOf = readVersion,
} = {}) {
    const { staged, backup } = files(target);
    try {
        if (process.platform !== 'win32') {
            fs.chmodSync(staged, (fs.statSync(target).mode & 0o777) | 0o755);
        }
        const version = await versionOf(staged);
        if (expectedVersion && compareVersions(version, expectedVersion) !== 0) {
            throw new UpdateError('update.errors.versionMismatch', { expected: expectedVersion, version });
        }
        if (compareVersions(version, currentVersion) < 0) {
            throw new UpdateError('update.errors.older', { version, current: currentVersion });
        }
        // Renaming a running executable works on Linux, macOS and Windows; overwriting it
        // does not on Windows.
        fs.rmSync(backup, { force: true });
        fs.renameSync(target, backup);
        try {
            fs.renameSync(staged, target);
        } catch (err) {
            fs.renameSync(backup, target);
            throw err;
        }
        return version;
    } catch (err) {
        fs.rmSync(staged, { force: true });
        throw writeError(err, target);
    }
}

/**
 * Writes `source` (a readable stream) to the staging file. Checks the size limit and, when
 * given, the exact size and SHA-256 hash. Returns the number of bytes written.
 */
async function stage(source, { target = process.execPath, size = null, sha256 = null } = {}) {
    const { staged } = files(target);
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    const check = new Transform({
        transform(chunk, encoding, callback) {
            bytes += chunk.length;
            if (bytes > MAX_SIZE) return callback(new UpdateError('update.errors.tooLarge', { max: MAX_SIZE / 1024 / 1024 }));
            hash.update(chunk);
            callback(null, chunk);
        },
    });
    try {
        await pipeline(source, check, fs.createWriteStream(staged));
        if (bytes === 0) throw new UpdateError('update.errors.noFile');
        if (size !== null && bytes !== size) throw new UpdateError('update.errors.incomplete');
        if (sha256 && hash.digest('hex') !== sha256.toLowerCase()) throw new UpdateError('update.errors.checksum');
        return bytes;
    } catch (err) {
        fs.rmSync(staged, { force: true });
        throw writeError(err, staged);
    }
}

//-- GitHub ---------------------------------------------------------------------------------------

function githubHeaders(accept) {
    const { token } = config();
    return {
        Accept: accept,
        'User-Agent': `${APP_NAME}-updater`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
}

async function githubFetch(url, options) {
    try {
        return await fetch(url, options);
    } catch {
        throw new UpdateError('update.errors.offline');
    }
}

/**
 * The newest published release (drafts and pre-releases are skipped by GitHub):
 * { version, name, notes, url, publishedAt, asset } where `asset` is the file for this
 * platform or null.
 */
async function latestRelease() {
    const { repo, apiUrl, token } = config();
    if (!repo) throw new UpdateError('update.errors.noRepo');
    const res = await githubFetch(`${apiUrl}/repos/${repo}/releases/latest`, {
        headers: githubHeaders('application/vnd.github+json'),
        signal: AbortSignal.timeout(API_TIMEOUT),
    });
    // A private repository answers 404 without a valid token.
    if (res.status === 404) throw new UpdateError(token ? 'update.errors.noRelease' : 'update.errors.noReleasePrivate', { repo });
    if (res.status === 401) throw new UpdateError('update.errors.badToken');
    if (res.status === 403 || res.status === 429) throw new UpdateError('update.errors.rateLimited');
    if (!res.ok) throw new UpdateError('update.errors.github', { status: res.status });

    const release = await res.json();
    const version = parseVersion(release.tag_name);
    if (!version) throw new UpdateError('update.errors.badTag', { tag: String(release.tag_name) });
    const { platform, arch } = currentPlatform();
    const asset = pickAsset(release.assets, platform, arch);
    return {
        version: version.text,
        name: release.name || release.tag_name,
        notes: release.body ?? '',
        url: release.html_url,
        publishedAt: release.published_at,
        asset: asset && {
            name: asset.name,
            size: asset.size,
            url: asset.url,
            // GitHub lists "sha256:<hex>" for files uploaded since mid-2025.
            sha256: /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '')?.[1] ?? null,
        },
    };
}

/**
 * Downloads a release file to the staging file. The API address works for private
 * repositories too; it redirects to a signed download address, which must not receive
 * the token, so the redirect is followed by hand.
 */
async function download(asset, { target = process.execPath } = {}) {
    const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT);
    let res = await githubFetch(asset.url, {
        headers: githubHeaders('application/octet-stream'), redirect: 'manual', signal,
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        res = await githubFetch(new URL(res.headers.get('location'), asset.url), {
            headers: { 'User-Agent': `${APP_NAME}-updater` }, signal,
        });
    }
    if (!res.ok || !res.body) throw new UpdateError('update.errors.github', { status: res.status });
    try {
        await stage(Readable.fromWeb(res.body), { target, size: asset.size, sha256: asset.sha256 });
    } catch (err) {
        if (err.name === 'AbortError' || err.name === 'TimeoutError') throw new UpdateError('update.errors.offline');
        throw err;
    }
}

//-- Restart --------------------------------------------------------------------------------------

/**
 * Stops the server and starts the new executable. Under systemd (or with
 * UPDATE_RESTART=exit) the process exits with RESTART_EXIT_CODE and the service manager
 * starts it again; otherwise the new executable is started first and keeps running on its
 * own. On Windows it opens in a new console window, so its log stays visible.
 */
function restart(server) {
    const { restart: mode } = config();
    const viaServiceManager = mode === 'exit' || (mode === 'auto' && Boolean(process.env.INVOCATION_ID));
    server.close();
    server.closeAllConnections();
    if (viaServiceManager) {
        process.exit(RESTART_EXIT_CODE);
    }
    const args = process.argv.slice(2);
    const options = { detached: true, stdio: 'ignore', cwd: process.cwd(), env: childEnv() };
    let child;
    if (process.platform === 'win32') {
        // "start" gives the app a console window of its own. cmd.exe has its own quoting
        // rules, so the command line is built here instead of by Node.js.
        const line = ['start', '""', ...[process.execPath, ...args].map((arg) => `"${arg}"`)].join(' ');
        child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`],
            { ...options, windowsHide: true, windowsVerbatimArguments: true });
    } else {
        child = spawn(process.execPath, args, options);
    }
    child.unref();
    // The new process waits for the port to become free (see app.js).
    setTimeout(() => process.exit(0), 200);
}

// Only one update at a time: a second request gets an error instead of racing the first.
let busy = false;
async function exclusive(task) {
    if (busy) throw new UpdateError('update.errors.busy');
    busy = true;
    try {
        return await task();
    } finally {
        busy = false;
    }
}

module.exports = {
    APP_NAME,
    CURRENT_VERSION,
    MAX_SIZE,
    RESTART_EXIT_CODE,
    UpdateError,
    config,
    unavailableReason,
    files,
    cleanup,
    stage,
    readVersion,
    install,
    latestRelease,
    download,
    restart,
    exclusive,
};
