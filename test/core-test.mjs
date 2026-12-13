import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

require(path.join(root, 'core-encoders.js'));
const buildQR = globalThis.buildQR;
const buildCode128 = globalThis.buildCode128;
const jsQR = require('jsqr');
const bwipjs = require('bwip-js');

let passCount = 0;
let failCount = 0;

function ok(name, condition, detail) {
  if (condition) {
    passCount++;
  } else {
    failCount++;
    console.log('FAIL: ' + name + (detail === undefined ? '' : ' -> ' + detail));
  }
}

function eq(name, actual, expected) {
  ok(name, actual === expected, 'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

/* ------------------------------------------------------------------ */
/* QR helpers                                                         */
/* ------------------------------------------------------------------ */

function renderQR(qr, scale = 8, quiet = 4) {
  const side = qr.size + quiet * 2;
  const width = side * scale;
  const data = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      const dark =
        mx >= 0 && my >= 0 && mx < qr.size && my < qr.size && qr.modules[my][mx] === true;
      const i = (y * width + x) * 4;
      const v = dark ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width };
}

function checkQRShape(name, qr) {
  ok(name + ': version integer 1..15', Number.isInteger(qr.version) && qr.version >= 1 && qr.version <= 15, qr.version);
  ok(name + ': ecc is a supported level', ['L', 'M', 'Q', 'H'].includes(qr.ecc), qr.ecc);
  eq(name + ': size = 4*version+17', qr.size, qr.version * 4 + 17);
  ok(name + ': modules row count', Array.isArray(qr.modules) && qr.modules.length === qr.size, qr.modules && qr.modules.length);
  let rowsOK = true;
  let boolsOK = true;
  for (let y = 0; y < qr.size; y++) {
    const row = qr.modules[y];
    if (!Array.isArray(row) || row.length !== qr.size) rowsOK = false;
    if (Array.isArray(row)) {
      for (let x = 0; x < row.length; x++) {
        if (typeof row[x] !== 'boolean') boolsOK = false;
      }
    }
  }
  ok(name + ': every row has size entries', rowsOK);
  ok(name + ': every entry is boolean', boolsOK);
}

function decodeQR(qr) {
  const image = renderQR(qr);
  return jsQR(image.data, image.width, image.width);
}

/* ------------------------------------------------------------------ */
/* QR tests                                                           */
/* ------------------------------------------------------------------ */

const qrCases = [
  { text: 'HELLO', ecc: 'M' },
  { text: 'HELLO', ecc: 'L' },
  { text: 'https://example.com', ecc: 'M' },
  { text: 'https://example.com/' + 'x'.repeat(100), ecc: 'M' }, // 120 chars
  {
    text: 'upi://pay?pa=arunkirshop@upi&pn=Arun%20Kirana%20Stores&am=870.00&cu=INR&tn=INV-2026-001',
    ecc: 'M'
  },
  {
    text: 'upi://pay?pa=arunkirshop@upi&pn=Arun%20Kirana%20Stores&am=870.00&cu=INR&tn=INV-2026-001',
    ecc: 'L'
  },
  { text: ('Lorem ipsum dolor sit amet, consectetur adipiscing elit. ').repeat(6).slice(0, 300), ecc: 'M' },
  { text: ('Lorem ipsum dolor sit amet, consectetur adipiscing elit. ').repeat(6).slice(0, 300), ecc: 'L' },
  { text: 'Café ₹870 – test', ecc: 'M' },
  { text: 'Café ₹870 – test', ecc: 'L' },
  { text: 'A'.repeat(140), ecc: 'L', expectedVersion: 7 },
  { text: 'A'.repeat(250), ecc: 'L', expectedVersion: 10 },
  { text: 'A'.repeat(480), ecc: 'L', expectedVersion: 15 },
  { text: 'A'.repeat(400), ecc: 'M', expectedVersion: 15 },
  { text: 'QUARTILE TEST 12345', ecc: 'Q' },
  { text: 'HIGH ECC TEST 12345', ecc: 'H' }
];

for (const tc of qrCases) {
  const label = 'QR ' + tc.ecc + ' len=' + tc.text.length + (tc.expectedVersion ? ' v' + tc.expectedVersion : '');
  try {
    const qr = buildQR(tc.text, tc.ecc);
    checkQRShape(label, qr);
    eq(label + ': ecc level returned', qr.ecc, tc.ecc);
    if (tc.expectedVersion) eq(label + ': version', qr.version, tc.expectedVersion);
    const decoded = decodeQR(qr);
    ok(label + ': jsQR decoded something', decoded !== null);
    if (decoded) {
      eq(label + ': decoded text', decoded.data, tc.text);
      eq(label + ': decoded version', decoded.version, qr.version);
    }
  } catch (err) {
    ok(label + ': no exception', false, err && err.message);
  }
}

/* Default ECC is M. */
try {
  const qr = buildQR('DEFAULT ECC');
  eq('QR default ecc', qr.ecc, 'M');
  const decoded = decodeQR(qr);
  eq('QR default ecc decodes', decoded && decoded.data, 'DEFAULT ECC');
} catch (err) {
  ok('QR default ecc no exception', false, err && err.message);
}

/* Capacity limits at version 15. */
try {
  const qrL = buildQR('A'.repeat(520), 'L');
  eq('QR v15 L max 520 version', qrL.version, 15);
  eq('QR v15 L max 520 size', qrL.size, 77);
  const decodedL = decodeQR(qrL);
  eq('QR v15 L max 520 decodes', decodedL && decodedL.data, 'A'.repeat(520));
} catch (err) {
  ok('QR v15 L max 520 no exception', false, err && err.message);
}
try {
  const qrM = buildQR('A'.repeat(412), 'M');
  eq('QR v15 M max 412 version', qrM.version, 15);
  const decodedM = decodeQR(qrM);
  eq('QR v15 M max 412 decodes', decodedM && decodedM.data, 'A'.repeat(412));
} catch (err) {
  ok('QR v15 M max 412 no exception', false, err && err.message);
}
try {
  buildQR('A'.repeat(521), 'L');
  ok('QR v15 L overflow throws', false, 'did not throw');
} catch (err) {
  ok('QR v15 L overflow throws', err instanceof Error && /too large/i.test(err.message), err && err.message);
}
try {
  buildQR('A'.repeat(413), 'M');
  ok('QR v15 M overflow throws', false, 'did not throw');
} catch (err) {
  ok('QR v15 M overflow throws', err instanceof Error && /too large/i.test(err.message), err && err.message);
}
try {
  buildQR('x', 'Z');
  ok('QR invalid ECC throws', false, 'did not throw');
} catch (err) {
  ok('QR invalid ECC throws', err instanceof Error && /Unsupported/i.test(err.message), err && err.message);
}

/* Sweep every supported version and ECC level at its exact byte capacity. */
function maxBytesForVersion(version, ecc) {
  let lo = 0;
  let hi = 600;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    let got;
    try {
      got = buildQR('A'.repeat(mid), ecc).version;
    } catch (err) {
      got = 99;
    }
    if (got <= version) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

for (let version = 1; version <= 15; version++) {
  for (const ecc of ['L', 'M', 'Q', 'H']) {
    const label = 'QR sweep v' + version + ' ' + ecc;
    try {
      const length = maxBytesForVersion(version, ecc);
      const text = 'A'.repeat(length);
      const qr = buildQR(text, ecc);
      eq(label + ': resolves to version', qr.version, version);
      const decoded = decodeQR(qr);
      eq(label + ': decodes at capacity ' + length, decoded && decoded.data, text);
    } catch (err) {
      ok(label + ': no exception', false, err && err.message);
    }
  }
}

/* ------------------------------------------------------------------ */
/* CODE128 helpers                                                    */
/* ------------------------------------------------------------------ */

const source = readFileSync(path.join(root, 'core-encoders.js'), 'utf8');
const tableMatch = source.match(/var CODE128_PATTERNS = \[([\s\S]*?)\n  \];/);
ok('CODE128 pattern table found in source', tableMatch !== null);
const patterns = tableMatch ? [...tableMatch[1].matchAll(/'([01]+)'/g)].map((m) => m[1]) : [];
const patternToValue = new Map(patterns.map((p, i) => [p, i]));

function decodeSymbolValues(modules) {
  const values = [];
  let offset = 0;
  while (offset < modules.length) {
    const remaining = modules.length - offset;
    const length = remaining === 13 ? 13 : 11;
    if (remaining !== 13 && remaining < 11) throw new Error('trailing partial symbol');
    const bits = modules
      .slice(offset, offset + length)
      .map((m) => (m ? '1' : '0'))
      .join('');
    const value = patternToValue.get(bits);
    if (value === undefined) throw new Error('unknown symbol pattern at bit ' + offset + ': ' + bits);
    values.push(value);
    offset += length;
  }
  return values;
}

function sanitize(text) {
  return Array.from(text)
    .map((ch) => {
      const cp = ch.codePointAt(0);
      return cp >= 32 && cp <= 126 ? ch : '?';
    })
    .join('');
}

function expectedCode128Values(text) {
  const chars = Array.from(text);
  const values = [104];
  let checksum = 104;
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0);
    const value = cp >= 32 && cp <= 126 ? cp - 32 : 31;
    values.push(value);
    checksum += (i + 1) * value;
  }
  values.push(checksum % 103);
  values.push(106);
  return values;
}

function sbsToModules(sbs) {
  const modules = [];
  for (let i = 0; i < sbs.length; i++) {
    const dark = i % 2 === 0;
    for (let k = 0; k < sbs[i]; k++) modules.push(dark);
  }
  return modules;
}

function referenceCode128(text) {
  const raw = bwipjs.raw('code128', text, { newencoder: true, suppressc: true });
  return sbsToModules(raw[0].sbs);
}

function compareModules(name, actual, expected) {
  ok(name + ': same width', actual.length === expected.length, actual.length + ' vs ' + expected.length);
  if (actual.length !== expected.length) return;
  let firstDiff = -1;
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== expected[i]) {
      firstDiff = i;
      break;
    }
  }
  ok(name + ': exact module match', firstDiff === -1, firstDiff === -1 ? '' : 'first diff at ' + firstDiff);
}

/* ------------------------------------------------------------------ */
/* CODE128 tests                                                      */
/* ------------------------------------------------------------------ */

eq('CODE128 table has 107 patterns', patterns.length, 107);
ok(
  'CODE128 values 0..105 are 11 modules',
  patterns.slice(0, 106).every((p) => p.length === 11),
  patterns.slice(0, 106).map((p) => p.length).filter((n) => n !== 11).join(',')
);
eq('CODE128 stop is 13 modules', patterns[106] && patterns[106].length, 13);
eq('CODE128 stop pattern bits', patterns[106], '1100011101011');
eq('CODE128 patterns are unique', new Set(patterns).size, 107);

const code128Strings = [
  'HELLO',
  '1234567890',
  'INV-2026-001',
  'SCAN TO PAY 870',
  Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('')
];

for (const text of code128Strings) {
  const label = 'CODE128 "' + (text.length > 30 ? text.slice(0, 27) + '...' : text) + '"';
  try {
    const symbol = buildCode128(text);
    eq(label + ': width equals module count', symbol.width, symbol.modules.length);
    ok(label + ': modules are boolean', symbol.modules.every((m) => typeof m === 'boolean'));
    const values = decodeSymbolValues(symbol.modules);
    const expected = expectedCode128Values(text);
    eq(label + ': start is Start-B', values[0], 104);
    eq(label + ': stop is 106', values[values.length - 1], 106);
    eq(label + ': symbol value sequence', values.join(','), expected.join(','));
    compareModules(label + ': vs bwip-js', symbol.modules, referenceCode128(text));
  } catch (err) {
    ok(label + ': no exception', false, err && err.message);
  }
}

/* Known checksum sequences, asserted literally. */
try {
  eq('CODE128 HELLO values literal', decodeSymbolValues(buildCode128('HELLO').modules).join(','), '104,40,37,44,44,47,40,106');
  eq(
    'CODE128 1234567890 values literal',
    decodeSymbolValues(buildCode128('1234567890').modules).join(','),
    '104,17,18,19,20,21,22,23,24,25,16,33,106'
  );
} catch (err) {
  ok('CODE128 literal value checks no exception', false, err && err.message);
}

/* Bad characters become '?'. */
const badText = 'Café ₹870 – test';
const sanitized = 'Caf? ?870 ? test';
try {
  const bad = buildCode128(badText);
  const good = buildCode128(sanitized);
  const values = decodeSymbolValues(bad.modules);
  eq('CODE128 non-ASCII substitution text', sanitize(badText), sanitized);
  eq('CODE128 non-ASCII values equal sanitized values', values.join(','), expectedCode128Values(sanitized).join(','));
  compareModules('CODE128 non-ASCII vs sanitized', bad.modules, good.modules);
  compareModules('CODE128 non-ASCII vs bwip-js sanitized', bad.modules, referenceCode128(sanitized));
  ok('CODE128 non-ASCII contains ? value 31', values.includes(31));
} catch (err) {
  ok('CODE128 non-ASCII no exception', false, err && err.message);
}

/* ------------------------------------------------------------------ */
/* Summary                                                            */
/* ------------------------------------------------------------------ */

console.log('');
console.log('PASS: ' + passCount + '  FAIL: ' + failCount + '  TOTAL: ' + (passCount + failCount));
if (failCount > 0) {
  process.exitCode = 1;
} else {
  console.log('All tests passed.');
}
