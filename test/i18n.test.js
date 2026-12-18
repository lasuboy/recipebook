const test = require('node:test');
const assert = require('node:assert/strict');
const { formatters, compareText } = require('../lib/i18n');
const dates = require('../lib/dates');

const OPTIONS = [
    { weekday: 'long' },
    { weekday: 'short' },
    { day: 'numeric', month: 'numeric' },
    { day: 'numeric', month: 'numeric', year: 'numeric' },
    { weekday: 'short', day: 'numeric', month: 'numeric' },
    { weekday: 'long', day: 'numeric', month: 'numeric' },
];

test('formats dates without relying on Intl locale data', () => {
    const fi = formatters('fi');
    const en = formatters('en');
    const monday = '2026-11-30';
    assert.deepEqual(OPTIONS.map((o) => fi.formatDate(monday, o)), [
        'maanantai', 'ma', '30.11.', '30.11.2026', 'ma 30.11.', 'maanantaina 30.11.',
    ]);
    assert.deepEqual(OPTIONS.map((o) => en.formatDate(monday, o)), [
        'Monday', 'Mon', '11/30', '11/30/2026', 'Mon, 11/30', 'Monday, 11/30',
    ]);
    assert.equal(fi.formatDate('2027-01-03'), 'sunnuntaina 3.1.');
});

// The Node.js used for development has full locale data, so the hand-made formats can be
// checked against Intl for every day of a year. (The Linux executable has English only.)
test('matches Intl.DateTimeFormat for a whole year', { skip: !new Intl.DateTimeFormat('fi', { weekday: 'long' }).format(new Date(2026, 10, 30)).startsWith('maanantai') }, () => {
    for (const lang of ['fi', 'en']) {
        const { formatDate } = formatters(lang);
        for (let i = 0, date = '2026-01-01'; i < 366; i++, date = dates.addDays(date, 1)) {
            for (const options of OPTIONS) {
                const expected = new Intl.DateTimeFormat(lang, options).format(new Date(`${date}T12:00:00`));
                assert.equal(formatDate(date, options), expected, `${lang} ${date} ${JSON.stringify(options)}`);
            }
        }
    }
});

test('formats numbers with the language decimal separator', () => {
    const fi = formatters('fi');
    const en = formatters('en');
    assert.equal(fi.formatNumber(1.5), '1,5');
    assert.equal(en.formatNumber(1.5), '1.5');
    assert.equal(fi.formatNumber(1234.567), '1234,57', 'two decimals, no grouping');
    assert.equal(fi.formatNumber(2), '2');
    assert.equal(fi.formatNumber(0.333333), '0,33');
    assert.equal(fi.formatNumber(-0.001), '0');
    assert.equal(fi.formatNumber(null), '');
    assert.equal(fi.formatNumber(undefined), '');
});

test('sorts names with å, ä and ö after z, ignoring case and accents', () => {
    const names = ['öljy', 'Avokado', 'ääriviiva', 'Zucchini', 'åkerbär', 'omena', 'Éclair', 'aprikoosi'];
    assert.deepEqual([...names].sort(compareText),
        ['aprikoosi', 'Avokado', 'Éclair', 'omena', 'Zucchini', 'åkerbär', 'ääriviiva', 'öljy']);
    assert.equal(compareText('Kerma', 'kerma'), 0);
});
