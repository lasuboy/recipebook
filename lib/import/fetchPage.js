// Downloads a web page for the recipe importer.
//
// The server fetches whatever address a user types in, so it must not become a way to reach
// devices inside the home network (router admin pages, Home Assistant, ...). Every address a
// host name resolves to is checked when the connection is made, which also covers redirects
// and DNS tricks where a name first resolves to a public and later to a private address.
// Set IMPORT_ALLOW_PRIVATE=1 to allow local addresses, e.g. for a recipe server at home.
const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');

const TIMEOUT_MS = 10000;
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = 'Mozilla/5.0 (compatible; RecipebookImporter/1.0)';

class ImportError extends Error {
    /** @param code i18n key suffix under recipe.import.errors, e.g. "blocked" */
    constructor(code, details = {}) {
        super(code);
        this.code = code;
        this.details = details;
    }
}

const blocked = new net.BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
    ['224.0.0.0', 4], ['240.0.0.0', 4],
]) {
    blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
    blocked.addSubnet(network, prefix, 'ipv6');
}

function isBlockedAddress(address) {
    // IPv4 addresses written as IPv6 ("::ffff:192.168.1.1") are checked as IPv4.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return blocked.check(mapped[1], 'ipv4');
    const family = net.isIP(address);
    if (family === 0) return true;
    return blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function checkedLookup(hostname, options, callback) {
    dns.lookup(hostname, options, (err, address, family) => {
        if (err) return callback(err);
        const addresses = Array.isArray(address) ? address : [{ address, family }];
        if (addresses.some((a) => isBlockedAddress(a.address))) {
            return callback(new ImportError('blocked'));
        }
        callback(null, address, family);
    });
}

function parseUrl(text) {
    let url;
    try {
        url = new URL(String(text ?? '').trim());
    } catch {
        throw new ImportError('invalidUrl');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ImportError('invalidUrl');
    if (url.username || url.password) throw new ImportError('invalidUrl');
    return url;
}

function decompress(response) {
    switch ((response.headers['content-encoding'] || '').toLowerCase()) {
        case 'gzip': return response.pipe(zlib.createGunzip());
        case 'deflate': return response.pipe(zlib.createInflate());
        case 'br': return response.pipe(zlib.createBrotliDecompress());
        default: return response;
    }
}

function decodeBody(buffer, contentType) {
    const charset = /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1]
        || /<meta[^>]+charset=["']?([\w-]+)/i.exec(buffer.subarray(0, 4096).toString('latin1'))?.[1]
        || 'utf-8';
    try {
        return new TextDecoder(charset).decode(buffer);
    } catch {
        return new TextDecoder('utf-8').decode(buffer);
    }
}

function requestOnce(url, allowPrivate) {
    return new Promise((resolve, reject) => {
        // IP literals skip DNS lookup, so check them directly.
        const host = url.hostname.replace(/^\[|\]$/g, '');
        if (!allowPrivate && net.isIP(host) && isBlockedAddress(host)) {
            return reject(new ImportError('blocked'));
        }
        const client = url.protocol === 'https:' ? https : http;
        const req = client.get(url, {
            headers: {
                'user-agent': USER_AGENT,
                accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
                'accept-encoding': 'gzip, deflate, br',
                'accept-language': 'fi,en;q=0.8',
            },
            lookup: allowPrivate ? undefined : checkedLookup,
            timeout: TIMEOUT_MS,
        }, (res) => {
            const status = res.statusCode;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.resume();
                return resolve({ redirect: new URL(res.headers.location, url) });
            }
            if (status === 401 || status === 403 || status === 429) {
                res.resume();
                return reject(new ImportError('forbidden', { status }));
            }
            if (status < 200 || status >= 300) {
                res.resume();
                return reject(new ImportError('httpError', { status }));
            }
            const contentType = res.headers['content-type'] || '';
            if (!/html|xml/i.test(contentType)) {
                res.resume();
                return reject(new ImportError('notHtml'));
            }
            const chunks = [];
            let size = 0;
            const body = decompress(res);
            body.on('data', (chunk) => {
                size += chunk.length;
                if (size > MAX_BYTES) {
                    req.destroy();
                    reject(new ImportError('tooLarge'));
                    return;
                }
                chunks.push(chunk);
            });
            body.on('end', () => resolve({ html: decodeBody(Buffer.concat(chunks), contentType) }));
            body.on('error', () => reject(new ImportError('fetchFailed')));
        });
        req.on('timeout', () => req.destroy(new ImportError('timeout')));
        req.on('error', (err) => reject(err instanceof ImportError ? err : new ImportError('fetchFailed')));
    });
}

/**
 * Fetches an HTML page. Resolves to { html, url } where url is the final address after
 * redirects. Rejects with ImportError.
 */
async function fetchPage(address, { allowPrivate = process.env.IMPORT_ALLOW_PRIVATE === '1' } = {}) {
    let url = parseUrl(address);
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
        const result = await requestOnce(url, allowPrivate);
        if (result.html !== undefined) return { html: result.html, url: url.href };
        url = parseUrl(result.redirect.href);
    }
    throw new ImportError('fetchFailed');
}

module.exports = {
    fetchPage,
    ImportError,
    isBlockedAddress,
};
