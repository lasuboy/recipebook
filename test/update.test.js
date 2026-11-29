const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { parseVersion, compareVersions } = require('../lib/version');
const { assetName, pickAsset } = require('../lib/release');
const update = require('../lib/update');

test('parses and compares versions', () => {
    assert.equal(parseVersion('v1.2.3').text, '1.2.3');
    assert.equal(parseVersion('1.0.0-beta.2').prerelease, 'beta.2');
    assert.equal(parseVersion('1.2'), null);
    assert.equal(parseVersion('latest'), null);
    assert.ok(compareVersions('1.0.0', '0.9.9') > 0);
    assert.ok(compareVersions('1.10.0', '1.9.0') > 0, 'numeric, not text');
    assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
    assert.ok(compareVersions('1.0.0-beta.1', '1.0.0') < 0, 'pre-release before release');
    assert.ok(compareVersions('1.0.0-beta.2', '1.0.0-beta.10') < 0);
    assert.throws(() => compareVersions('x', '1.0.0'));
});

test('release file names', () => {
    assert.equal(assetName('recipebook', '1.0.0', 'linux', 'x64'), 'recipebook-v1.0.0-linux-x64');
    assert.equal(assetName('recipebook', '1.0.0', 'win', 'x64'), 'recipebook-v1.0.0-win-x64.exe');
    const assets = ['recipebook-v1.0.0-linux-x64', 'recipebook-v1.0.0-linux-arm64', 'recipebook-v1.0.0-win-x64.exe']
        .map((name) => ({ name }));
    assert.equal(pickAsset(assets, 'linux', 'x64').name, 'recipebook-v1.0.0-linux-x64');
    assert.equal(pickAsset(assets, 'linux', 'arm64').name, 'recipebook-v1.0.0-linux-arm64');
    assert.equal(pickAsset(assets, 'win', 'x64').name, 'recipebook-v1.0.0-win-x64.exe');
    assert.equal(pickAsset(assets, 'macos', 'arm64'), null);
    assert.equal(pickAsset(undefined, 'linux', 'x64'), null);
});

function tempTarget() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipebook-update-'));
    const target = path.join(dir, process.platform === 'win32' ? 'recipebook.exe' : 'recipebook');
    fs.writeFileSync(target, 'old');
    return { dir, target };
}

test('stages, checks and swaps the executable', async () => {
    const { dir, target } = tempTarget();
    const { staged, backup } = update.files(target);

    await update.stage(Readable.from([Buffer.from('new')]), { target, size: 3 });
    const version = await update.install({ target, currentVersion: '1.0.0', versionOf: async () => '1.1.0' });
    assert.equal(version, '1.1.0');
    assert.equal(fs.readFileSync(target, 'utf8'), 'new');
    assert.equal(fs.readFileSync(backup, 'utf8'), 'old', 'previous version kept');
    assert.equal(fs.existsSync(staged), false);
    fs.rmSync(dir, { recursive: true });
});

test('refuses older versions, wrong versions and files that are not the app', async () => {
    const { dir, target } = tempTarget();
    const { staged } = update.files(target);
    const attempt = async (options) => {
        await update.stage(Readable.from([Buffer.from('new')]), { target });
        await assert.rejects(update.install({ target, currentVersion: '1.0.0', ...options }),
            (err) => err instanceof update.UpdateError);
        assert.equal(fs.readFileSync(target, 'utf8'), 'old', 'running executable untouched');
        assert.equal(fs.existsSync(staged), false, 'staged file removed');
    };
    await attempt({ versionOf: async () => '0.9.0' });
    await attempt({ versionOf: async () => '1.2.0', expectedVersion: '1.3.0' });
    // The real check: a text file cannot be run with --version.
    await attempt({});
    fs.rmSync(dir, { recursive: true });
});

test('stage checks size and checksum', async () => {
    const { dir, target } = tempTarget();
    const data = Buffer.from('executable');
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    await update.stage(Readable.from([data]), { target, size: data.length, sha256 });
    await assert.rejects(update.stage(Readable.from([data]), { target, size: 99 }), { key: 'update.errors.incomplete' });
    await assert.rejects(update.stage(Readable.from([data]), { target, sha256: '0'.repeat(64) }), { key: 'update.errors.checksum' });
    await assert.rejects(update.stage(Readable.from([]), { target }), { key: 'update.errors.noFile' });
    assert.equal(fs.existsSync(update.files(target).staged), false);
    fs.rmSync(dir, { recursive: true });
});

test('finds the latest release on GitHub and downloads it without leaking the token', async (t) => {
    const binary = Buffer.from('new executable');
    const { platform, arch } = require('../lib/release').currentPlatform();
    const name = assetName('recipebook', '9.0.0', platform, arch);
    const seen = [];
    const server = http.createServer((req, res) => {
        seen.push({ url: req.url, auth: req.headers.authorization });
        const base = `http://127.0.0.1:${server.address().port}`;
        if (req.url === '/repos/owner/private/releases/latest') return res.writeHead(404).end();
        if (req.url === '/repos/owner/app/releases/latest') {
            return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
                tag_name: 'v9.0.0', name: 'Version 9', body: 'Notes', html_url: 'https://example.invalid',
                published_at: '2026-12-01T10:00:00Z',
                assets: [{ name: 'other-file.zip', size: 1, url: `${base}/nope` }, {
                    name, size: binary.length, url: `${base}/assets/1`,
                    digest: `sha256:${crypto.createHash('sha256').update(binary).digest('hex')}`,
                }],
            }));
        }
        if (req.url === '/assets/1') return res.writeHead(302, { Location: `${base}/signed/file` }).end();
        if (req.url === '/signed/file') return res.writeHead(200).end(binary);
        res.writeHead(500).end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());

    const saved = { ...process.env };
    t.after(() => { process.env = saved; });
    process.env.UPDATE_API_URL = `http://127.0.0.1:${server.address().port}`;
    process.env.GITHUB_TOKEN = 'secret';

    process.env.UPDATE_REPO = 'owner/app';
    const release = await update.latestRelease();
    assert.equal(release.version, '9.0.0');
    assert.equal(release.asset.name, name);
    assert.match(release.asset.sha256, /^[0-9a-f]{64}$/);

    const { dir, target } = tempTarget();
    await update.download(release.asset, { target });
    assert.deepEqual(fs.readFileSync(update.files(target).staged), binary);
    fs.rmSync(dir, { recursive: true });

    assert.equal(seen.find((r) => r.url === '/assets/1').auth, 'Bearer secret');
    assert.equal(seen.find((r) => r.url === '/signed/file').auth, undefined, 'token not sent after redirect');

    process.env.UPDATE_REPO = 'owner/private';
    await assert.rejects(update.latestRelease(), { key: 'update.errors.noRelease' });
    delete process.env.GITHUB_TOKEN;
    await assert.rejects(update.latestRelease(), { key: 'update.errors.noReleasePrivate' });
});

test('the repository defaults to the one in package.json', () => {
    const saved = process.env.UPDATE_REPO;
    delete process.env.UPDATE_REPO;
    assert.equal(update.config().repo, 'lasuboy/recipebook');
    if (saved !== undefined) process.env.UPDATE_REPO = saved;
});
