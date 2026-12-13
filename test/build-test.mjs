/*
 * Static checks for the shipped single file: no network assets,
 * no leftover placeholders, and every referenced icon exists.
 */

import { readFileSync, statSync } from 'node:fs';

const path = new URL('../thermoprint.html', import.meta.url);
const html = readFileSync(path, 'utf8');
const size = statSync(path).size;

let pass = 0;
function assert(condition, message) {
    if (!condition) throw new Error('ASSERT: ' + message);
    pass++;
    console.log('  ok  ' + message);
}

assert(size < 400 * 1024, 'single file stays under 400 KB (' + (size / 1024).toFixed(1) + ' KB)');
assert(!/<!-- INLINE_/.test(html), 'no build placeholders remain');
assert((html.match(/<script\b/g) || []).length === 1, 'exactly one script element');
const head = html.slice(0, html.indexOf('</head>'));
assert((head.match(/<style\b/g) || []).length === 1, 'exactly one style element in the document head');
assert(!/<script[^>]+src=/i.test(html), 'no external scripts');
assert(!/<link[^>]+rel=["']?stylesheet/i.test(html), 'no external stylesheets');
assert(!/@import\s+url/i.test(html), 'no CSS imports');
assert(!/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr|cdnjs\.cloudflare|unpkg\.com/i.test(html),
    'no CDN or webfont references');

const externalRefs = Array.from(html.matchAll(/(?:src|href)=["'](https?:\/\/[^"']+)/gi)).map((m) => m[1]);
assert(externalRefs.length === 0, 'no absolute http(s) resources (' + externalRefs.join(', ') + ')');

const icons = new Set(Array.from(html.matchAll(/<symbol id="(i-[a-z-]+)"/g)).map((m) => m[1]));
const uses = new Set(Array.from(html.matchAll(/<use href="#(i-[a-z-]+)"/g)).map((m) => m[1]));
const missing = Array.from(uses).filter((icon) => !icons.has(icon));
assert(missing.length === 0, 'every referenced icon has a symbol (' + Array.from(icons).length + ' symbols)');

const views = ['dashboard', 'receipt', 'document', 'text', 'image', 'code', 'templates', 'printer', 'history', 'settings'];
views.forEach((name) => {
    assert(html.includes('id="view-' + name + '"'), 'view-' + name + ' exists');
});

assert(html.includes('id="receipt-paper"') && html.includes('id="doc-paper"') && html.includes('id="text-paper"'),
    'all three live previews exist');
assert(!/bg-\$\{/.test(html), 'no dynamic Tailwind class names');
assert(!/stripRupee|replace\([^)]*₹/.test(html), 'no global rupee-stripping input handler');
assert(html.includes('data-paper="80" aria-pressed="true"'), '80 mm is the default paper width in the UI');
assert(/paperWidth:\s*80/.test(html), 'saved settings default to 80 mm');
assert(html.includes('globalThis.buildQR') || html.includes('buildQR'), 'real QR encoder is bundled');
assert(html.includes('buildCode128'), 'real CODE128 encoder is bundled');
assert(html.includes('localStorage') && html.includes('indexedDB'), 'local persistence is bundled');
assert(!/serviceWorker\.register/.test(html), 'no fake service worker registration');

console.log('\nPASS: ' + pass + ' build checks');
