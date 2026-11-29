// Menu dates are plain "YYYY-MM-DD" strings in the server's local time zone.
// Date#toISOString() is deliberately avoided: it converts to UTC, which shifts the
// date by one day around midnight in Finland. On Linux, set TZ (e.g. TZ=Europe/Helsinki)
// if the system time zone is not already correct.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(n) {
    return String(n).padStart(2, '0');
}

function toISODate(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Parses "YYYY-MM-DD" to a local-midnight Date, or null if invalid. */
function parseISODate(text) {
    const match = ISO_DATE.exec(String(text ?? ''));
    if (!match) return null;
    const [, y, m, d] = match.map(Number);
    const date = new Date(y, m - 1, d);
    // Rejects overflow such as 2026-02-31, which Date would roll into March.
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
        ? date
        : null;
}

function isValidISODate(text) {
    return parseISODate(text) !== null;
}

function today() {
    return toISODate(new Date());
}

function addDays(isoDate, days) {
    const date = parseISODate(isoDate);
    date.setDate(date.getDate() + days); // setDate handles DST and month boundaries
    return toISODate(date);
}

/** Monday of the week containing the given date. */
function startOfWeek(isoDate) {
    const date = parseISODate(isoDate);
    const daysSinceMonday = (date.getDay() + 6) % 7;
    return addDays(isoDate, -daysSinceMonday);
}

/** ISO 8601 week number (weeks start on Monday; week 1 contains the first Thursday). */
function isoWeek(isoDate) {
    const date = parseISODate(isoDate);
    const thursday = new Date(date);
    thursday.setDate(date.getDate() + 3 - ((date.getDay() + 6) % 7));
    const firstThursday = new Date(thursday.getFullYear(), 0, 4);
    return 1 + Math.round(((thursday - firstThursday) / 86400000 - 3 + ((firstThursday.getDay() + 6) % 7)) / 7);
}

module.exports = {
    toISODate,
    parseISODate,
    isValidISODate,
    today,
    addDays,
    startOfWeek,
    isoWeek,
};
