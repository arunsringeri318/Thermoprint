/* ============================================================
   ThermoPrint v3 — core (pure, no DOM)
   Receipt layout, ESC/POS encoding, code pages, job builders.
   Exposed as globalThis.ThermoCore for tests and the UI.
   ============================================================ */

const PAPER_SIZES = {
    58: { chars: 32, dots: 384, label: '58 mm' },
    80: { chars: 42, dots: 576, label: '80 mm' }
};

/* ---------- small helpers ---------- */

function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}

function money(n) {
    return (Number(n) || 0).toFixed(2);
}

function rs(n) {
    return 'Rs.' + (Number(n) || 0).toFixed(2);
}

function fmtQty(q) {
    const n = Number(q) || 0;
    return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

function todayISO() {
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDate(iso) {
    if (!iso) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
    if (!m) return String(iso);
    return `${m[3]}/${m[2]}/${m[1]}`;
}

function padRight(s, n) {
    s = String(s);
    return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length);
}

function padLeft(s, n) {
    s = String(s);
    return s.length >= n ? s.slice(-n) : ' '.repeat(n - s.length) + s;
}

function centerLine(s, width) {
    s = String(s);
    if (s.length >= width) return s.slice(0, width);
    return ' '.repeat(Math.floor((width - s.length) / 2)) + s;
}

function alignLine(s, width, mode) {
    s = String(s);
    if (mode === 'center') return centerLine(s, width);
    if (mode === 'right') return padLeft(s, width);
    return s;
}

function twoCol(left, right, width) {
    left = String(left);
    right = String(right);
    const room = width - right.length - 1;
    if (room < 1) return (left + ' ' + right).slice(0, width);
    if (left.length > room) left = left.slice(0, room);
    return left + ' '.repeat(width - left.length - right.length) + right;
}

function wrapText(text, width) {
    const out = [];
    String(text == null ? '' : text).split('\n').forEach((paragraph) => {
        if (paragraph === '') { out.push(''); return; }
        let line = '';
        paragraph.trim().split(/\s+/).forEach((rawWord) => {
            let word = rawWord;
            while (word.length > width) {
                if (line) { out.push(line); line = ''; }
                out.push(word.slice(0, width));
                word = word.slice(width);
            }
            if (!word) return;
            if (!line) line = word;
            else if (line.length + 1 + word.length <= width) line += ' ' + word;
            else { out.push(line); line = word; }
        });
        if (line) out.push(line);
    });
    return out;
}

/* ---------- code pages ---------- */

const CP437_MAP = {
    'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ç': 0x87, 'ê': 0x88,
    'ë': 0x89, 'è': 0x8A, 'ï': 0x8B, 'î': 0x8C, 'ì': 0x8D, 'Ä': 0x8E, 'Å': 0x8F,
    'É': 0x90, 'æ': 0x91, 'Æ': 0x92, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96,
    'ù': 0x97, 'ÿ': 0x98, 'Ö': 0x99, 'Ü': 0x9A, '¢': 0x9B, '£': 0x9C, '¥': 0x9D,
    'á': 0xA0, 'í': 0xA1, 'ó': 0xA2, 'ú': 0xA3, 'ñ': 0xA4, 'Ñ': 0xA5, '¿': 0xA8,
    '¬': 0xAA, '¡': 0xAD, '«': 0xAE, '»': 0xAF, 'ß': 0xE1, 'µ': 0xE6,
    '±': 0xF1, '÷': 0xF6, '°': 0xF8, '·': 0xFA, '²': 0xFD
};

const CP850_MAP = {
    'é': 0x82, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ç': 0x87, 'ê': 0x88, 'ë': 0x89,
    'è': 0x8A, 'ï': 0x8B, 'î': 0x8C, 'ì': 0x8D, 'Ä': 0x8E, 'Å': 0x8F, 'É': 0x90,
    'æ': 0x91, 'Æ': 0x92, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97,
    'ÿ': 0x98, 'Ö': 0x99, 'Ü': 0x9A, 'ø': 0x9B, '£': 0x9C, 'Ø': 0x9D, '×': 0x9E,
    'á': 0xA0, 'í': 0xA1, 'ó': 0xA2, 'ú': 0xA3, 'ñ': 0xA4, 'Ñ': 0xA5, 'ß': 0xE1,
    'µ': 0xE6, '±': 0xF1, '°': 0xF8, '·': 0xFA, '²': 0xFD
};

const CP1252_MAP = {
    '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '†': 0x86, '‡': 0x87,
    'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A, '‹': 0x8B, 'Œ': 0x8C, 'Ž': 0x8E,
    '˜': 0x98, '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F
};

const CODE_PAGES = {
    CP437: { id: 0, map: CP437_MAP },
    CP850: { id: 2, map: CP850_MAP },
    CP1252: { id: 16, map: CP1252_MAP }
};

const TRANSLITERATION = {
    '₹': 'Rs.', '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"',
    '„': '"', '…': '...', '•': '-', '×': 'x', '÷': '/', '½': '1/2', '¼': '1/4',
    '¾': '3/4', '™': '(TM)', '©': '(c)', '®': '(R)', '\u00a0': ' ', '\u2009': ' ',
    '\u202f': ' ', '\u2212': '-'
};

function encodeTextBytes(str, codePage) {
    const cp = CODE_PAGES[codePage] || CODE_PAGES.CP437;
    const out = [];
    for (const ch of String(str == null ? '' : str)) {
        const code = ch.codePointAt(0);
        if (code === 10) { out.push(10); continue; }
        if (code === 13) continue;
        if (code === 9) { out.push(32, 32, 32, 32); continue; }
        if (code >= 32 && code <= 126) { out.push(code); continue; }
        const tr = TRANSLITERATION[ch];
        if (tr !== undefined) {
            for (const c of tr) out.push(c.charCodeAt(0));
            continue;
        }
        const mapped = cp.map[ch];
        if (mapped !== undefined) { out.push(mapped); continue; }
        if (code >= 0xA0 && code <= 0xFF && codePage === 'CP1252') {
            out.push(code); continue;
        }
        const base = ch.normalize('NFD')[0];
        if (base && base.charCodeAt(0) >= 32 && base.charCodeAt(0) <= 126) {
            out.push(base.charCodeAt(0)); continue;
        }
        out.push(63); // '?'
    }
    return out;
}

/* Replace characters the selected code page cannot represent with something
   printable, before layout, so previews and paper use identical characters. */
function sanitizeForPrint(str, codePage) {
    const cp = CODE_PAGES[codePage] || CODE_PAGES.CP437;
    let out = '';
    for (const ch of String(str == null ? '' : str)) {
        if (ch === '\n') { out += '\n'; continue; }
        const code = ch.codePointAt(0);
        if (code === 13) continue;
        if (code === 9) { out += '    '; continue; }
        if (code >= 32 && code <= 126) { out += ch; continue; }
        const tr = TRANSLITERATION[ch];
        if (tr !== undefined) { out += tr; continue; }
        if (cp.map[ch] !== undefined) { out += ch; continue; }
        if (code >= 0xA0 && code <= 0xFF && codePage === 'CP1252') { out += ch; continue; }
        const base = ch.normalize('NFD')[0];
        if (base && base.charCodeAt(0) >= 32 && base.charCodeAt(0) <= 126) { out += base; continue; }
        out += '?';
    }
    return out;
}

/* ---------- ESC/POS ---------- */

class ESCPOS {
    constructor(opts = {}) {
        this.buf = [];
        this.codePage = opts.codePage || 'CP437';
    }
    raw(...bytes) {
        for (const b of bytes) this.buf.push(b & 0xFF);
        return this;
    }
    push(bytes) {
        for (let i = 0; i < bytes.length; i++) this.buf.push(bytes[i] & 0xFF);
        return this;
    }
    init() {
        const cp = CODE_PAGES[this.codePage] || CODE_PAGES.CP437;
        this.raw(0x1B, 0x40);           // ESC @ reset
        this.raw(0x1B, 0x74, cp.id);    // ESC t code page
        this.raw(0x1B, 0x61, 0);        // left align
        this.raw(0x1B, 0x45, 0);        // bold off
        this.raw(0x1D, 0x21, 0);        // GS ! normal size
        return this;
    }
    align(mode) {
        const n = mode === 'center' ? 1 : mode === 'right' ? 2 : 0;
        return this.raw(0x1B, 0x61, n);
    }
    bold(on) {
        return this.raw(0x1B, 0x45, on ? 1 : 0);
    }
    size(widthMul, heightMul) {
        const w = Math.min(8, Math.max(1, widthMul | 0));
        const h = Math.min(8, Math.max(1, heightMul | 0));
        return this.raw(0x1D, 0x21, ((w - 1) << 4) | (h - 1));
    }
    text(str) {
        this.push(encodeTextBytes(str, this.codePage));
        return this;
    }
    line(str) {
        return this.text(str + '\n');
    }
    feed(lines) {
        const n = Math.min(255, Math.max(0, lines | 0));
        if (n > 0) this.raw(0x1B, 0x64, n); // ESC d n
        return this;
    }
    cut() {
        return this.raw(0x1D, 0x56, 0x41, 0x00); // GS V A 0
    }
    qr(data, moduleSize) {
        const bytes = Array.from(new TextEncoder().encode(String(data)));
        const len = bytes.length + 3;
        const size = Math.min(16, Math.max(1, moduleSize | 0));
        this.raw(0x1D, 0x28, 0x6B, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00); // model 2
        this.raw(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x43, size);       // module size
        this.raw(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x45, 0x31);       // ECC M
        this.raw(0x1D, 0x28, 0x6B, len & 0xFF, (len >> 8) & 0xFF, 0x31, 0x50, 0x30); // store
        this.push(bytes);
        this.raw(0x1D, 0x28, 0x6B, 0x03, 0x00, 0x31, 0x51, 0x30);       // print
        return this;
    }
    raster(canvas, bandHeight = 24) {
        const ctx = canvas.getContext('2d');
        const width = canvas.width;
        const height = canvas.height;
        if (!width || !height) return this;
        const data = ctx.getImageData(0, 0, width, height).data;
        const bytesWidth = Math.ceil(width / 8);
        for (let yStart = 0; yStart < height; yStart += bandHeight) {
            const bandH = Math.min(bandHeight, height - yStart);
            this.raw(0x1D, 0x76, 0x30, 0x00, bytesWidth & 0xFF, (bytesWidth >> 8) & 0xFF,
                bandH & 0xFF, (bandH >> 8) & 0xFF);
            for (let y = yStart; y < yStart + bandH; y++) {
                for (let bx = 0; bx < bytesWidth; bx++) {
                    let val = 0;
                    for (let bit = 0; bit < 8; bit++) {
                        const px = bx * 8 + bit;
                        if (px >= width) continue;
                        const i = (y * width + px) * 4;
                        const a = data[i + 3];
                        if (a < 64) continue;
                        const lum = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
                        if (lum < 128) val |= (1 << (7 - bit));
                    }
                    this.buf.push(val);
                }
            }
        }
        return this;
    }
    bytes() {
        return Uint8Array.from(this.buf);
    }
}

function qrModuleSize(data, paperWidth, qrMode) {
    let modules = 45;
    try {
        if (typeof globalThis.buildQR === 'function') {
            modules = globalThis.buildQR(data, 'M').size;
        }
    } catch (err) { /* fall back */ }
    const dots = (PAPER_SIZES[paperWidth] || PAPER_SIZES[80]).dots;
    const fit = Math.floor(dots / (modules + 8));
    const max = qrMode === 'raster' ? 8 : 8;
    return Math.max(2, Math.min(max, fit));
}

/* ---------- totals & UPI ---------- */

function receiptTotals(data) {
    const items = Array.isArray(data.items) ? data.items : [];
    const sum = round2(items.reduce((acc, it) => acc + (Number(it.qty) || 0) * (Number(it.rate) || 0), 0));
    const rate = round2(data.gstRate || 0);
    let subtotal = sum;
    let tax = 0;
    let total = sum;
    if (rate > 0) {
        if (data.gstInclusive) {
            total = sum;
            subtotal = round2(sum / (1 + rate / 100));
            tax = round2(total - subtotal);
        } else {
            subtotal = sum;
            tax = round2(sum * rate / 100);
            total = round2(sum + tax);
        }
    }
    const cash = Number(data.cash) || 0;
    const change = round2(cash - total);
    return { sum, subtotal, tax, total, cash, change, gstRate: rate };
}

function buildUpiUri({ upi, name, amount, note }) {
    if (!upi || !String(upi).trim()) return '';
    const params = [];
    const add = (k, v) => {
        if (v === undefined || v === null || v === '') return;
        params.push(`${k}=${encodeURIComponent(String(v)).replace(/%20/g, '%20')}`);
    };
    add('pa', String(upi).trim());
    add('pn', name);
    add('am', amount > 0 ? Number(amount).toFixed(2) : '');
    add('cu', 'INR');
    add('tn', note);
    return 'upi://pay?' + params.join('&');
}

function receiptUpiUri(data) {
    const t = receiptTotals(data);
    if (!data.upi || t.total <= 0) return '';
    return buildUpiUri({
        upi: data.upi,
        name: data.store,
        amount: t.total,
        note: data.invoice ? `Bill ${data.invoice}` : 'Bill payment'
    });
}

/* ---------- receipt layout ---------- */

function buildReceiptLines(data, width, codePage) {
    const w = Number(width) || 32;
    const s = (v) => sanitizeForPrint(v == null ? '' : v, codePage || 'CP437');
    const t = receiptTotals(data);
    const sep = '-'.repeat(w);
    const lines = [];
    const push = (text, bold = false) => lines.push({ text, bold });
    const pushBlank = () => lines.push({ text: '', bold: false });
    const pushCentered = (text, bold = false) => {
        wrapText(text, w).forEach((l) => push(centerLine(l, w), bold));
    };
    const pushWrapped = (text) => wrapText(text, w).forEach((l) => push(l));

    if (data.store) pushCentered(s(data.store).toUpperCase(), true);
    if (data.address) pushCentered(s(data.address));
    if (data.phone) pushCentered('Ph: ' + s(data.phone));
    if (data.gstin) pushCentered('GSTIN: ' + s(data.gstin).toUpperCase());

    push(sep);
    if (data.invoice) push(twoCol('Inv: ' + s(data.invoice), formatDate(data.date), w));
    else push(twoCol('Bill', formatDate(data.date), w));
    if (data.customer) pushWrapped('Customer: ' + s(data.customer));
    push(sep);

    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) {
        push(centerLine('(no items)', w));
    } else {
        items.forEach((it) => {
            const name = s(it.name || 'Item');
            const qty = Number(it.qty) || 0;
            const rate = Number(it.rate) || 0;
            wrapText(name, w - 2).forEach((l, idx) => {
                push(idx === 0 ? l : '  ' + l);
            });
            push(twoCol(`  ${fmtQty(qty)} x ${money(rate)}`, money(qty * rate), w));
        });
    }

    push(sep);
    if (t.gstRate > 0) {
        push(twoCol('Subtotal', money(t.subtotal), w));
        push(twoCol(`GST ${t.gstRate}%`, money(t.tax), w));
    }
    push(twoCol('TOTAL', rs(t.total), w), true);

    if (t.cash > 0) {
        push(twoCol('Cash', rs(t.cash), w));
        if (t.change >= 0) push(twoCol('Change', rs(t.change), w));
        else push(twoCol('Due', rs(Math.abs(t.change)), w), true);
    }

    const uri = receiptUpiUri(data);
    if (uri) {
        pushBlank();
        pushCentered('SCAN TO PAY VIA UPI', true);
        lines.push({ qr: uri });
        if (data.upi) pushCentered(s(data.upi));
    }

    if (data.footer) {
        pushBlank();
        pushCentered(s(data.footer));
    }

    return lines;
}

/* ---------- document / text / test ---------- */

function buildDocumentLines(data, width, codePage) {
    const w = Number(width) || 32;
    const s = (v) => sanitizeForPrint(v == null ? '' : v, codePage || 'CP437');
    const sep = '-'.repeat(w);
    const lines = [];
    const push = (text, bold = false) => lines.push({ text, bold });
    wrapText(s(data.org), w).forEach((l) => push(centerLine(l, w), true));
    wrapText(s(data.title), w).forEach((l) => push(centerLine(l, w)));
    push(sep);
    push(twoCol('Ref: ' + (s(data.ref) || '-'), 'Date: ' + formatDate(data.date), w));
    push(sep);
    if (data.body) wrapText(s(data.body), w).forEach((l) => push(l));
    push(sep);
    if (data.author) wrapText('Authorized by: ' + s(data.author), w).forEach((l) => push(l));
    push('');
    return lines;
}

function buildTextLines(text, width, align, doubleWidth, codePage) {
    const base = Number(width) || 32;
    const w = doubleWidth ? Math.floor(base / 2) : base;
    const clean = sanitizeForPrint(text, codePage || 'CP437');
    const lines = [];
    clean.split('\n').forEach((rawLine) => {
        if (rawLine === '') { lines.push({ text: '', bold: false }); return; }
        wrapText(rawLine, w).forEach((l) => {
            lines.push({ text: alignLine(l, w, align), bold: false });
        });
    });
    return lines;
}

function buildTestLines(width, codePage) {
    const w = Number(width) || 32;
    const sep = '-'.repeat(w);
    const lines = [];
    const push = (text, bold = false) => lines.push({ text, bold });
    const center = (text, bold = false) => wrapText(text, w).forEach((l) => push(centerLine(l, w), bold));
    center('THERMOPRINT v3.2', true);
    center('THERMAL TEST PAGE');
    push(sep);
    push(`Paper: ${w} chars`);
    push(`Code page: ${codePage}`);
    push(`Date: ${formatDate(todayISO())}`);
    push(sep);
    ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789 !@#$%&*()'].forEach((l) => push(l.slice(0, w)));
    push('Rs. 1,234.56');
    push(sep);
    center('If you can read this,');
    center('printing works.');
    return lines;
}

/* ---------- table ---------- */

function buildTableLines(data, width, codePage) {
    const w = Number(width) || 32;
    const s = (v) => sanitizeForPrint(v == null ? '' : v, codePage || 'CP437');
    const lines = [];
    const push = (text, bold = false) => lines.push({ text, bold });
    const pushRow = (cells, bold) => {
        const colWidth = Math.max(1, Math.floor(w / cells.length));
        let rowText = '';
        cells.forEach((cell, idx) => {
            const colText = s(cell != null ? cell : '');
            const wrapped = wrapText(colText, colWidth - 2);
            rowText += (idx > 0 ? '  ' : '') + (wrapped[0] || '');
        });
        push(rowText, bold);
    };
    if (Array.isArray(data)) {
        data.forEach((row, rowIdx) => {
            const isBold = rowIdx === 0;
            pushRow(row, isBold);
        });
    }
    return lines;
}

/* ---------- encoders ---------- */

function encodeLines(lines, opts = {}, tail = {}) {
    const enc = new ESCPOS(opts).init();
    for (const l of lines) {
        if (l.qr) {
            if (opts.qrMode === 'raster' && opts.qrCanvas) {
                enc.align('center').raster(opts.qrCanvas).align('left');
            } else {
                enc.align('center').qr(l.qr, qrModuleSize(l.qr, opts.paperWidth, opts.qrMode)).align('left');
            }
            continue;
        }
        enc.bold(!!l.bold);
        enc.text((l.text || '') + '\n');
    }
    enc.bold(false).size(1, 1).align('left');
    const feed = tail.feed === undefined ? 4 : tail.feed;
    if (feed > 0) enc.feed(feed);
    if (tail.cut !== false) enc.cut();
    return enc.bytes();
}

function encodeReceipt(data, opts = {}) {
    const w = (PAPER_SIZES[opts.paperWidth] || PAPER_SIZES[80]).chars;
    return encodeLines(buildReceiptLines(data, w, opts.codePage), opts, { feed: 4, cut: true });
}

function encodeDocument(data, opts = {}) {
    const w = (PAPER_SIZES[opts.paperWidth] || PAPER_SIZES[80]).chars;
    return encodeLines(buildDocumentLines(data, w, opts.codePage), opts, { feed: 4, cut: true });
}

function textJobMeta(data, opts = {}) {
    const base = (PAPER_SIZES[opts.paperWidth] || PAPER_SIZES[80]).chars;
    const doubleW = data.size === 'double-width' || data.size === 'double';
    const doubleH = data.size === 'double-height' || data.size === 'double';
    const lines = buildTextLines(data.text, base, data.align || 'left', doubleW, opts.codePage);
    return { lines, w: doubleW ? Math.floor(base / 2) : base, doubleW, doubleH };
}

function encodeText(data, opts = {}) {
    const meta = textJobMeta(data, opts);
    const enc = new ESCPOS(opts).init();
    const wMul = meta.doubleW ? 2 : 1;
    const hMul = meta.doubleH ? 2 : 1;
    // Alignment is baked into the padding, so the printer stays left-aligned.
    enc.size(wMul, hMul).align('left');
    meta.lines.forEach((l) => enc.text((l.text || '') + '\n'));
    enc.size(1, 1).align('left');
    const feed = Number(data.feed);
    if (feed > 0) enc.feed(feed);
    if (data.cut !== false) enc.cut();
    return enc.bytes();
}

function encodeTest(opts = {}) {
    const width = (PAPER_SIZES[opts.paperWidth] || PAPER_SIZES[80]).chars;
    return encodeLines(buildTestLines(width, opts.codePage || 'CP437'), opts, { feed: 4, cut: true });
}

function encodeCodeLabel(job, opts = {}) {
    const width = (PAPER_SIZES[opts.paperWidth] || PAPER_SIZES[80]).chars;
    const enc = new ESCPOS(opts).init();
    const title = sanitizeForPrint(job.title || '', opts.codePage);
    if (title) {
        wrapText(title, width).forEach((l) => {
            enc.bold(true).align('center').text(centerLine(l, width) + '\n');
        });
        enc.bold(false).text('\n');
    }
    if (job.kind === 'qr') {
        if (opts.qrMode === 'native' || !job.canvas) {
            enc.align('center').qr(job.data, qrModuleSize(job.data, opts.paperWidth, opts.qrMode)).align('left');
        } else {
            enc.align('center').raster(job.canvas).align('left');
        }
    } else if (job.kind === 'barcode' && job.canvas) {
        enc.align('center').raster(job.canvas).align('left');
    }
    enc.bold(false).align('left').feed(4);
    enc.cut();
    return enc.bytes();
}

function encodeImage(canvas, opts = {}) {
    const enc = new ESCPOS(opts).init();
    enc.align('center').raster(canvas).align('left').feed(4).cut();
    return enc.bytes();
}

/* ---------- exported API ---------- */

const ThermoCore = {
    PAPER_SIZES,
    round2, money, rs, fmtQty, todayISO, formatDate,
    padRight, padLeft, centerLine, alignLine, twoCol, wrapText,
    encodeTextBytes, sanitizeForPrint, CODE_PAGES, ESCPOS,
    receiptTotals, buildUpiUri, receiptUpiUri,
    buildReceiptLines, buildDocumentLines, buildTextLines, buildTestLines,
    textJobMeta, encodeReceipt, encodeDocument, encodeText, encodeTest,
    encodeCodeLabel, encodeImage, encodeLines, qrModuleSize
};

globalThis.ThermoCore = ThermoCore;
