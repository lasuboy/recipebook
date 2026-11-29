// Names of release files. build.js writes them to dist/release/ for uploading to a GitHub
// release, and the in-app update picks the file for the platform it runs on by the same name.

// Node.js platform -> platform name used in builds and release files.
const PLATFORM_NAMES = { linux: 'linux', win32: 'win', darwin: 'macos' };

/** e.g. "recipebook-v1.0.0-linux-x64" or "recipebook-v1.0.0-win-x64.exe". */
function assetName(name, version, platform, arch) {
    return `${name}-v${version}-${platform}-${arch}${platform === 'win' ? '.exe' : ''}`;
}

/** The file for the platform among a GitHub release's `assets`, or null. */
function pickAsset(assets, platform, arch) {
    const suffix = `-${platform}-${arch}${platform === 'win' ? '.exe' : ''}`;
    return (assets ?? []).find((asset) => asset.name.toLowerCase().endsWith(suffix)) ?? null;
}

/** { platform, arch } of the running process, e.g. { platform: 'linux', arch: 'x64' }. */
function currentPlatform() {
    return { platform: PLATFORM_NAMES[process.platform] ?? process.platform, arch: process.arch };
}

module.exports = {
    assetName,
    pickAsset,
    currentPlatform,
};
