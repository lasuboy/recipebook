const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const zlib = require('zlib');

const { parseIngredientLine } = require('../lib/import/ingredients');
const { extractRecipe, durationMinutes, portions } = require('../lib/import/schemaRecipe');
const { fetchPage, ImportError, isBlockedAddress } = require('../lib/import/fetchPage');
const { htmlToText } = require('../lib/import/text');

function parsed(line) {
    const { quantity, unit, name, note } = parseIngredientLine(line);
    return { quantity, unit, name, note };
}

test('ingredient lines in the formats used by Finnish recipe sites', () => {
    const cases = [
        ['50 g valkosuklaata', { quantity: 50, unit: 'g', name: 'valkosuklaata', note: null }],
        ['4  kananmunaa', { quantity: 4, unit: null, name: 'kananmunaa', note: null }],
        ['½ rasiaa (à 200 g) tuorejuustoa', { quantity: 0.5, unit: 'rasiaa', name: 'tuorejuustoa', note: 'à 200 g' }],
        ['1½ dl sokeria', { quantity: 1.5, unit: 'dl', name: 'sokeria', note: null }],
        ['1 prk (3,3 dl) kuohukermaa', { quantity: 1, unit: 'prk', name: 'kuohukermaa', note: '3,3 dl' }],
        ['0 kg koristeeksi marjoja', { quantity: null, unit: null, name: 'koristeeksi marjoja', note: null }],
        ['690G Passataa', { quantity: 690, unit: 'g', name: 'Passataa', note: null }],
        ['1tl Suolaa (6 g)', { quantity: 1, unit: 'tl', name: 'Suolaa', note: '6 g' }],
        ['5KPL Valkosipulinkynsiä', { quantity: 5, unit: 'kpl', name: 'Valkosipulinkynsiä', note: null }],
        ['+suolaa ja pippuria', { quantity: null, unit: null, name: 'suolaa ja pippuria', note: null }],
        ['2-3 dl vettä', { quantity: 2, unit: 'dl', name: 'vettä', note: '2–3' }],
        ['n. 2 dl kermaa', { quantity: 2, unit: 'dl', name: 'kermaa', note: 'n.' }],
        ['1,5 l maitoa', { quantity: 1.5, unit: 'l', name: 'maitoa', note: null }],
        ['2 cloves garlic, minced', { quantity: 2, unit: 'cloves', name: 'garlic', note: 'minced' }],
        ['3 lasagnelevyä', { quantity: 3, unit: null, name: 'lasagnelevyä', note: null }],
        // K-Ruoka formats
        ['2 (400 g) punaista paprikaa', { quantity: 2, unit: null, name: 'punaista paprikaa', note: '400 g' }],
        ['4 valkosipulinkynttä hienonnettuna', { quantity: 4, unit: null, name: 'valkosipulinkynttä', note: 'hienonnettuna' }],
        ['0 kg appelsiinin kuorta raastettuna', { quantity: null, unit: null, name: 'appelsiinin kuorta', note: 'raastettuna' }],
        ['2 kananmunaa kuorittuina, viipaloituina', { quantity: 2, unit: null, name: 'kananmunaa', note: 'kuorittuina, viipaloituina' }],
    ];
    for (const [line, expected] of cases) {
        assert.deepEqual(parsed(line), expected, line);
    }
    assert.equal(parseIngredientLine('1 tl suolaa').original, '1 tl suolaa');
});

test('a line with only a parenthesis keeps its text as the name', () => {
    assert.equal(parseIngredientLine('(valinnainen)').name, '(valinnainen)');
});

test('durations and yields', () => {
    assert.equal(durationMinutes('PT1H30M'), 90);
    assert.equal(durationMinutes('P0DT2H'), 120);
    assert.equal(durationMinutes('PT0M'), null);
    assert.equal(durationMinutes('90 min'), null);
    assert.equal(portions('8, 8 annosta'), 8);
    assert.equal(portions(['4', '4 servings']), 4);
    assert.equal(portions(6), 6);
    assert.equal(portions('a few'), null);
});

test('html to text decodes double-encoded entities and keeps lone "<"', () => {
    assert.equal(htmlToText('chilit -&amp;gt; kippoon'), 'chilit -> kippoon');
    assert.equal(htmlToText('lämpö < 50 astetta'), 'lämpö < 50 astetta');
    assert.equal(htmlToText('<p>Yksi</p><p>Kaksi&nbsp;kolme</p>'), 'Yksi\nKaksi kolme');
});

function page(jsonLd) {
    return `<html><head><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head></html>`;
}

test('extracts a Valio-style recipe (HowToStep list, totalTime)', () => {
    const html = page({
        '@context': 'https://schema.org/', '@type': 'Recipe', name: 'Testikakku',
        description: 'Kuvaus &amp; muuta',
        recipeIngredient: ['2 dl sokeria', '0 kg marjoja'],
        recipeYield: '8, 8 annosta',
        recipeInstructions: [{ '@type': 'HowToStep', text: 'Sekoita.' }, { '@type': 'HowToStep', text: 'Paista.' }],
        prepTime: 'PT30M', cookTime: 'PT2H', totalTime: 'PT2H30M',
    });
    const { values, warnings } = extractRecipe(html, 'https://example.com/r');
    assert.equal(values.name, 'Testikakku');
    assert.equal(values.description, 'Kuvaus & muuta');
    assert.equal(values.portions, 8);
    assert.equal(values.preptime_minutes, 150);
    assert.equal(values.preparation, 'Sekoita.\nPaista.');
    assert.equal(values.source, 'https://example.com/r');
    assert.deepEqual(values.ingredients.map((i) => i.name), ['sokeria', 'marjoja']);
    assert.deepEqual(warnings, []);
});

test('extracts a Kotikokki-style recipe (string steps with blanks, prep + cook time)', () => {
    const html = page({
        '@context': 'https://schema.org', '@type': 'Recipe', name: 'Keitto',
        recipeInstructions: ['1. Pilko.', ' ', 'Kastike:', '2. Keitä.'],
        prepTime: 'PT1H', cookTime: 'PT2H', recipeYield: '4 annosta',
        recipeIngredient: ['600g Kanaa'],
    });
    const { values } = extractRecipe(html, 'https://example.com/k');
    assert.equal(values.preparation, '1. Pilko.\nKastike:\n2. Keitä.');
    assert.equal(values.preptime_minutes, 180);
    assert.equal(values.portions, 4);
});

test('finds a recipe inside @graph and handles sections and an array @type', () => {
    const html = '<script type="application/ld+json">{ broken json </script>' + page({
        '@graph': [
            { '@type': 'WebSite', name: 'Site' },
            {
                '@type': ['Recipe', 'Thing'], name: 'Pasta',
                recipeInstructions: [{
                    '@type': 'HowToSection', name: 'Sauce',
                    itemListElement: [{ '@type': 'HowToStep', text: '<p>Cook tomatoes</p>' }],
                }],
            },
        ],
    });
    const { values, warnings } = extractRecipe(html, 'https://example.com/p');
    assert.equal(values.name, 'Pasta');
    assert.equal(values.preparation, 'Sauce:\nCook tomatoes');
    assert.deepEqual(warnings, ['noIngredients']);
});

test('returns null when a page has no recipe data', () => {
    assert.equal(extractRecipe('<html><body>Hello</body></html>', 'https://example.com'), null);
    assert.equal(extractRecipe(page({ '@type': 'Article', name: 'News' }), 'https://example.com'), null);
});

test('private and local addresses are blocked', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.1.1', '::1', 'fd00::1', '::ffff:192.168.0.1', '0.0.0.0']) {
        assert.equal(isBlockedAddress(address), true, address);
    }
    for (const address of ['8.8.8.8', '2a00:1450:4010::200e']) {
        assert.equal(isBlockedAddress(address), false, address);
    }
});

async function rejectsWith(promise, code) {
    await assert.rejects(promise, (err) => err instanceof ImportError && err.code === code);
}

test('fetchPage refuses bad and local addresses', async () => {
    await rejectsWith(fetchPage('not a url'), 'invalidUrl');
    await rejectsWith(fetchPage('ftp://example.com/'), 'invalidUrl');
    await rejectsWith(fetchPage('file:///etc/passwd'), 'invalidUrl');
    await rejectsWith(fetchPage('http://127.0.0.1:1/', { allowPrivate: false }), 'blocked');
    await rejectsWith(fetchPage('http://[::1]:1/', { allowPrivate: false }), 'blocked');
    await rejectsWith(fetchPage('http://localhost:1/', { allowPrivate: false }), 'blocked');
});

test('fetchPage follows redirects, decompresses and reports HTTP errors', async (t) => {
    const recipeHtml = page({ '@type': 'Recipe', name: 'Pulla', recipeIngredient: ['1 dl maitoa'] });
    const server = http.createServer((req, res) => {
        if (req.url === '/old') {
            res.writeHead(301, { location: '/recipe' });
            return res.end();
        }
        if (req.url === '/recipe') {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' });
            return res.end(zlib.gzipSync(recipeHtml));
        }
        if (req.url === '/redirect-to-local') {
            res.writeHead(302, { location: 'http://127.0.0.1/' });
            return res.end();
        }
        if (req.url === '/forbidden') {
            res.writeHead(403);
            return res.end();
        }
        if (req.url === '/json') {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end('{}');
        }
        res.writeHead(404);
        res.end();
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;

    const result = await fetchPage(`${base}/old`, { allowPrivate: true });
    assert.equal(result.url, `${base}/recipe`);
    assert.equal(extractRecipe(result.html, result.url).values.name, 'Pulla');

    await rejectsWith(fetchPage(`${base}/forbidden`, { allowPrivate: true }), 'forbidden');
    await rejectsWith(fetchPage(`${base}/missing`, { allowPrivate: true }), 'httpError');
    await rejectsWith(fetchPage(`${base}/json`, { allowPrivate: true }), 'notHtml');
});
