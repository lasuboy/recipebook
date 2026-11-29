// Builds standalone executables of the app with @yao-pkg/pkg, so the target machine does
// not need Node.js or npm.
//
//   node build.js                  Linux and Windows, x64
//   node build.js linux            only Linux
//   node build.js linux --arch=arm64   e.g. a Raspberry Pi
//   node build.js win --node=22    a different Node.js version
//
// Output: dist/<platform>/recipebook-v<version> (".exe" on Windows), with
// settings/settings.env copied next to it. Non-x64 builds go to dist/<platform>-<arch>.
// A copy named for a GitHub release (e.g. recipebook-v1.0.0-linux-x64) goes to
// dist/release/; the in-app update looks for files named like that.
// Files bundled into the executable are listed under "pkg" in package.json; the native
// SQLite binary for the target is added per build (see buildConfig).

const fs = require('fs');
const path = require('path');
const { exec } = require('@yao-pkg/pkg');
const packageJson = require('./package.json');
const { assetName } = require('./lib/release');

const { name, version } = packageJson;

const PLATFORMS = { linux: 'linux', win: 'win', windows: 'win', macos: 'macos', mac: 'macos' };
// Node.js platform names, used in better-sqlite3's prebuilds/<platform>-<arch>.node.
const NODE_PLATFORMS = { linux: 'linux', win: 'win32', macos: 'darwin' };
const ARCHES = ['x64', 'arm64'];
const DEFAULT_PLATFORMS = ['linux', 'win'];

function parseArgs(argv) {
    const options = { platforms: [], arch: 'x64', node: process.versions.node.split('.')[0] };
    for (const arg of argv) {
        const [key, value] = arg.split('=');
        if (key === '--arch') options.arch = value;
        else if (key === '--node') options.node = value;
        else if (PLATFORMS[arg]) options.platforms.push(PLATFORMS[arg]);
        else throw new Error(`Unknown argument "${arg}". Platforms: ${Object.keys(PLATFORMS).join(', ')}`);
    }
    if (!ARCHES.includes(options.arch)) throw new Error(`--arch must be one of: ${ARCHES.join(', ')}`);
    if (!/^\d+$/.test(options.node)) throw new Error('--node must be a major version, e.g. --node=22');
    if (options.platforms.length === 0) options.platforms = DEFAULT_PLATFORMS;
    options.platforms = [...new Set(options.platforms)];
    return options;
}

/**
 * pkg config for one target: the assets from package.json plus the target's native SQLite
 * binary. better-sqlite3 ships prebuilt binaries for every platform and picks one at
 * runtime by path, which pkg cannot detect, so it is added here. Its path.join(__dirname,
 * '..', ...) also makes pkg pull in the whole package folder, so the other platforms'
 * binaries and the C/C++ sources (about 25 MB) are ignored.
 */
function buildConfig(platform, arch) {
    const sqliteDir = 'node_modules/better-sqlite3';
    const prebuildName = `${NODE_PLATFORMS[platform]}-${arch}.node`;
    const prebuild = `${sqliteDir}/prebuilds/${prebuildName}`;
    if (!fs.existsSync(path.join(__dirname, prebuild))) {
        throw new Error(`better-sqlite3 has no prebuilt binary for ${platform}-${arch} (${prebuild})`);
    }
    const otherPrebuilds = fs.readdirSync(path.join(__dirname, sqliteDir, 'prebuilds'))
        .filter((file) => file !== prebuildName)
        .map((file) => `**/${sqliteDir}/prebuilds/${file}`);
    return {
        ...packageJson.pkg,
        assets: [...packageJson.pkg.assets, prebuild],
        ignore: [
            ...(packageJson.pkg.ignore ?? []),
            `**/${sqliteDir}/deps/**`,
            `**/${sqliteDir}/src/**`,
            ...otherPrebuilds,
        ],
    };
}

async function buildPlatform(platform, { arch, node }) {
    const folder = arch === 'x64' ? platform : `${platform}-${arch}`;
    const outputDir = path.join(__dirname, 'dist', folder);
    const fileName = `${name}-v${version}${platform === 'win' ? '.exe' : ''}`;
    const output = path.join(outputDir, fileName);
    const target = `node${node}-${platform}-${arch}`;

    console.log(`\nBuilding ${target} -> ${path.relative(__dirname, output)}`);
    fs.mkdirSync(outputDir, { recursive: true });

    // pkg resolves asset paths relative to the config file, so the temporary config lives
    // in the project folder (ignored by git) and is removed after the build.
    const configFile = path.join(__dirname, `.pkg-build-${platform}-${arch}.json`);
    fs.writeFileSync(configFile, JSON.stringify(buildConfig(platform, arch), null, 2));
    try {
        await exec({
            input: path.join(__dirname, 'app.js'),
            config: configFile,
            targets: [target],
            output,
            compress: 'GZip',
            // Bytecode compilation runs the target's Node.js binary, which cannot run when
            // building for another platform. The source is GPL-licensed anyway.
            bytecode: false,
            public: true,
            publicPackages: ['*'],
        });
    } finally {
        fs.rmSync(configFile, { force: true });
    }

    // Settings are read from settings/ next to the executable (see lib/paths.js).
    const settingsSource = path.join(__dirname, 'settings', 'settings.env');
    if (fs.existsSync(settingsSource)) {
        const settingsDir = path.join(outputDir, 'settings');
        fs.mkdirSync(settingsDir, { recursive: true });
        fs.copyFileSync(settingsSource, path.join(settingsDir, 'settings.env'));
    }

    const releaseDir = path.join(__dirname, 'dist', 'release');
    fs.mkdirSync(releaseDir, { recursive: true });
    fs.copyFileSync(output, path.join(releaseDir, assetName(name, version, platform, arch)));
    return output;
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const built = [];
    for (const platform of options.platforms) {
        built.push(await buildPlatform(platform, options));
    }
    console.log('\nBuilt:');
    for (const file of built) console.log(`  ${path.relative(__dirname, file)}`);
    console.log(`Files for a GitHub release: ${path.join('dist', 'release')}`);
}

main().catch((err) => {
    console.error(`\nBuild failed: ${err.message}`);
    process.exitCode = 1;
});
