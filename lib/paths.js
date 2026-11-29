const path = require('path');

// In an executable built with build.js (pkg), __dirname points into the read-only snapshot
// inside the executable. Files the user edits or the app writes (settings, database) then
// live next to the executable instead of next to the source code.
const IS_PACKAGED = Boolean(process.pkg);
const DATA_DIR = IS_PACKAGED ? path.dirname(process.execPath) : path.join(__dirname, '..');

module.exports = {
    IS_PACKAGED,
    DATA_DIR,
};
