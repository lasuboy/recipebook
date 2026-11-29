// Semantic versions ("1.2.3", optionally "v1.2.3" or "1.2.3-beta.1"), compared by
// major, minor and patch. A pre-release sorts before the release it leads to.

const PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** { major, minor, patch, prerelease, text } or null if `value` is not a version. */
function parseVersion(value) {
    const match = PATTERN.exec(String(value ?? '').trim());
    if (!match) return null;
    const [, major, minor, patch, prerelease = null] = match;
    return {
        major: Number(major), minor: Number(minor), patch: Number(patch), prerelease,
        text: `${major}.${minor}.${patch}${prerelease ? `-${prerelease}` : ''}`,
    };
}

function comparePrerelease(a, b) {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    const left = a.split('.');
    const right = b.split('.');
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (left[i] === undefined) return -1;
        if (right[i] === undefined) return 1;
        const numeric = /^\d+$/.test(left[i]) && /^\d+$/.test(right[i]);
        const diff = numeric ? Number(left[i]) - Number(right[i]) : left[i].localeCompare(right[i]);
        if (diff !== 0) return Math.sign(diff);
    }
    return 0;
}

/** Negative, zero or positive like a sort comparator. Throws on invalid versions. */
function compareVersions(a, b) {
    const left = parseVersion(a);
    const right = parseVersion(b);
    if (!left || !right) throw new Error(`Invalid version: ${left ? b : a}`);
    return Math.sign(left.major - right.major)
        || Math.sign(left.minor - right.minor)
        || Math.sign(left.patch - right.patch)
        || comparePrerelease(left.prerelease, right.prerelease);
}

module.exports = {
    parseVersion,
    compareVersions,
};
