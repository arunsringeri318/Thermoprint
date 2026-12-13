/*
 * Pure-core checks: preview/bytes agreement, sanitisation, wrapping,
 * QR native commands and raster headers. Run with `node core-extra.mjs`.
 */

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const context = vm.createContext({ TextEncoder, console });
vm.runInContext(readFileSync(new URL('core-encoders.js', root), 'utf8'), context);
vm.runInContext(readFileSync(new URL('src/core.js', root), 'utf8'), context);
const C = context.ThermoCore;

let pass = 0;
function assert(condition, message) {
    if (!condition) throw new Error('ASSERT: ' + message);
    pass++;
    console.log('  ok  ' + message);
}

/* Minimal ESC/POS text extractor for jobs without raster data. */
const cp437Inverse = {};
Object.keys(C.CODE_PAGES.CP437.map).forEach((char) => {
    cp437Inverse[C.CODE_PAGES.CP437.map[char]] = char;
});

function extractText(bytes) {
    const out = [];
    let i = 0;
    while (i < bytes.length) {
        const byte = bytes[i];
        if (byte === 0x1B) {
            const cmd = bytes[i + 1];
            if (cmd === 0x40) i += 2;            // ESC @
            else if (cmd === 0x74) i += 3;       // ESC t n
            else if (cmd === 0x61) i += 3;       // ESC a n
            else if (cmd === 0x45) i += 3;       // ESC E n
            else if (cmd === 0x64) i += 3;       // ESC d n
            else i += 2;
            continue;
        }
        if (byte === 0x1D) {
            const cmd = bytes[i + 1];
            if (cmd === 0x21) { i += 3; continue; }     // GS ! n
            if (cmd === 0x56) { i += 4; continue; }     // GS V A n
            if (cmd === 0x28) {                          // GS ( k
                const length = bytes[i + 3] | (bytes[i + 4] << 8);
                i += 5 + length;
                continue;
            }
            i += 2;
            continue;
        }
        out.push(byte === 0x0A ? '\n' : (cp437Inverse[byte] || String.fromCharCode(byte)));
        i++;
    }
    return out.join('');
}

function expectLinesText(bytes, lines, label) {
    const expected = lines.map((line) => line.text).join('\n') + '\n';
    const actual = extractText(bytes);
    assert(actual === expected, label + ': decoded bytes equal preview lines');
}

/* ---------- receipt layout ---------- */

const receipt = {
    store: 'Café ₹870 – test',
    address: '12 Main Street, Bengaluru',
    phone: '+91 90000 00000',
    gstin: '29AAAAA0000A1Z5',
    invoice: 'INV-2026-001',
    date: '2026-12-13',
    customer: 'Asha & Sons',
    items: [
        { name: 'A very long item name that should wrap across the paper width nicely', qty: 2, rate: 49.5 },
        { name: 'Tea', qty: 3, rate: 10 }
    ],
    gstRate: 18,
    gstInclusive: true,
    cash: 500,
    upi: '',
    footer: 'Thanks — visit again ₹'
};

const lines = C.buildReceiptLines(receipt, 32, 'CP437');
assert(lines.every((line) => line.text.length <= 32), 'every receipt line fits 32 characters');
assert(!lines.some((line) => /[₹–—]/.test(line.text)), 'unsupported glyphs are transliterated before layout');
assert(lines.some((line) => line.text.includes('Rs.')), 'rupee sign becomes Rs.');
assert(lines[0].text.trim() === 'CAFÉ RS.870 - TEST', 'store name is uppercased and transliterated');

const bytes = C.encodeReceipt(receipt, { paperWidth: 58, codePage: 'CP437', qrMode: 'native' });
expectLinesText(bytes, lines, '58 mm receipt');
assert(bytes[0] === 0x1B && bytes[1] === 0x40, 'job starts with ESC @ reset');
assert(bytes[bytes.length - 4] === 0x1D && bytes[bytes.length - 3] === 0x56, 'job ends with a cut command');

const wide = C.buildReceiptLines(receipt, 42, 'CP437');
assert(wide.every((line) => line.text.length <= 42), '80 mm receipt lines fit 42 characters');
expectLinesText(C.encodeReceipt(receipt, { paperWidth: 80, codePage: 'CP437' }), wide, '80 mm receipt');
expectLinesText(C.encodeReceipt(receipt, { codePage: 'CP437' }), wide, 'receipt with no paperWidth defaults to 80 mm');

/* Alignment is padding, so the printer never stays centered. */
const centered = C.buildReceiptLines({ store: 'SHOP', items: [{ name: 'X', qty: 1, rate: 1 }] }, 32, 'CP437');
const centeredText = extractText(C.encodeReceipt({ store: 'SHOP', items: [{ name: 'X', qty: 1, rate: 1 }] }, { paperWidth: 58 }));
assert(centeredText.includes('              SHOP'), 'centered header reaches the printer as padded text');
assert(/^\s*\d+\s*x\s+1\.00/m.test(centeredText), 'item quantity lines survive encoding');

/* ---------- text jobs ---------- */

const textJob = {
    text: 'Total: ₹1,234.56\nCafé – ok\n\nA line that is definitely longer than the narrow double-width column',
    align: 'center',
    size: 'double-width',
    feed: 2,
    cut: true
};
const textMeta = C.textJobMeta(textJob, { paperWidth: 58, codePage: 'CP437' });
assert(textMeta.doubleW && !textMeta.doubleH, 'double-width detection');
assert(textMeta.lines.every((line) => line.text.length <= 16), 'double-width text preview wraps at 16 columns');
const defaultTextMeta = C.textJobMeta(textJob, { codePage: 'CP437' });
assert(defaultTextMeta.lines.every((line) => line.text.length <= 21), 'text with no paperWidth defaults to 80 mm (21 double-width columns)');
const textBytes = C.encodeText(textJob, { paperWidth: 58, codePage: 'CP437' });
expectLinesText(textBytes, textMeta.lines, 'text job');
const textDecoded = extractText(textBytes);
assert(textDecoded.includes('Rs.1,234.56'), 'rupee signs in text jobs become Rs.');
assert(!textDecoded.includes('₹'), 'no raw rupee sign reaches the printer');

/* ---------- code pages ---------- */

const cp437 = C.encodeText({ text: 'Café £5', align: 'left', size: 'normal', feed: 0, cut: false }, { codePage: 'CP437' });
assert(cp437.includes(0x82) && cp437.includes(0x9C), 'CP437 maps é and £ to their code-page bytes');
const cp850 = C.encodeText({ text: 'Café Ø', align: 'left', size: 'normal', feed: 0, cut: false }, { codePage: 'CP850' });
assert(cp850.includes(0x82) && cp850.includes(0x9D), 'CP850 maps é and Ø');
const cp1252 = C.encodeText({ text: 'Café €', align: 'left', size: 'normal', feed: 0, cut: false }, { codePage: 'CP1252' });
assert(cp1252.includes(0xE9) && cp1252.includes(0x80), 'CP1252 maps é and €');

/* ---------- native QR ---------- */

const qrBytes = C.encodeCodeLabel({ kind: 'qr', data: 'upi://pay?pa=test@upi&cu=INR', title: 'SCAN TO PAY' },
    { paperWidth: 58, codePage: 'CP437', qrMode: 'native' });
const qrText = extractText(qrBytes);
assert(qrText.includes('SCAN TO PAY'), 'QR label title is printed');
const qrBuffer = Buffer.from(qrBytes);
const qrCommand = qrBuffer.indexOf(Buffer.from([0x1D, 0x28, 0x6B]));
assert(qrCommand >= 0, 'native QR uses GS ( k');
const storeIndex = qrBuffer.indexOf(Buffer.from([0x31, 0x50, 0x30]));
assert(storeIndex > 5 && qrBuffer[storeIndex - 5] === 0x1D && qrBuffer[storeIndex - 4] === 0x28 && qrBuffer[storeIndex - 3] === 0x6B,
    'QR store-payload function is emitted');
assert(qrBuffer.includes(Buffer.from('upi://pay?pa=test@upi&cu=INR')), 'QR payload bytes are emitted');

/* ---------- raster ---------- */

const rasterData = new Uint8ClampedArray(8 * 2 * 4);
for (let i = 0; i < rasterData.length; i += 4) {
    const pixel = i / 4;
    const black = pixel === 0 || pixel === 1 || pixel === 8 || pixel === 9;
    const value = black ? 0 : 255;
    rasterData[i] = rasterData[i + 1] = rasterData[i + 2] = value;
    rasterData[i + 3] = 255;
}
const fakeCanvas = {
    width: 8,
    height: 2,
    getContext() {
        return { getImageData: () => ({ data: rasterData, width: 8, height: 2 }) };
    }
};
const rasterBytes = C.encodeImage(fakeCanvas, { paperWidth: 58, codePage: 'CP437' });
const rasterBuffer = Buffer.from(rasterBytes);
const rasterHeader = rasterBuffer.indexOf(Buffer.from([0x1D, 0x76, 0x30, 0x00]));
assert(rasterHeader >= 0, 'raster uses GS v 0');
assert(rasterBuffer[rasterHeader + 4] === 0x01 && rasterBuffer[rasterHeader + 6] === 0x02,
    'raster header declares 1 byte per row and 2 rows');
assert(rasterBuffer[rasterHeader + 8] === 0xC0 && rasterBuffer[rasterHeader + 9] === 0xC0,
    'black pixels become raster bits');

/* ---------- UPI ---------- */

const upi = C.buildUpiUri({ upi: 'shop@upi', name: 'My Store', amount: 99.5, note: 'Bill 12' });
assert(upi === 'upi://pay?pa=shop%40upi&pn=My%20Store&am=99.50&cu=INR&tn=Bill%2012', 'UPI URI is encoded correctly');
const totals = C.receiptTotals({ items: [{ qty: 1, rate: 118 }], gstRate: 18, gstInclusive: true });
assert(totals.subtotal === 100 && totals.tax === 18 && totals.total === 118, 'inclusive GST splits correctly');

console.log('\nPASS: ' + pass + ' core checks');
