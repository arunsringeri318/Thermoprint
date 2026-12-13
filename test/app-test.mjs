/*
 * End-to-end smoke test in jsdom with a fake Bluetooth printer.
 * Verifies that the preview, the encoded bytes, the job pipeline,
 * storage fallback and the main controls all agree.
 */

import { readFileSync } from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

const html = readFileSync(new URL('../thermoprint.html', import.meta.url), 'utf8');

const errors = [];
const written = [];
let bluetoothDevice = null;

const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', (err) => {
    if (!/Not implemented/.test(err.message)) errors.push(err);
});

function makeContext(canvas) {
    return {
        canvas,
        fillStyle: '#000',
        strokeStyle: '#000',
        fillRect() {},
        clearRect() {},
        drawImage() {},
        putImageData() {},
        getImageData(x, y, width, height) {
            return { data: new Uint8ClampedArray(width * height * 4), width, height };
        }
    };
}

const dom = new JSDOM(html, {
    url: 'https://thermoprint.test/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
        window.HTMLCanvasElement.prototype.getContext = function getContext() {
            if (!this.__ctx) this.__ctx = makeContext(this);
            return this.__ctx;
        };
        window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AAAA';

        const dialogProto = window.HTMLDialogElement.prototype;
        Object.defineProperty(dialogProto, 'open', {
            configurable: true,
            get() { return this.hasAttribute('open'); }
        });
        dialogProto.showModal = function showModal() { this.setAttribute('open', ''); };
        dialogProto.show = function show() { this.setAttribute('open', ''); };
        dialogProto.close = function close() {
            if (!this.hasAttribute('open')) return;
            this.removeAttribute('open');
            this.dispatchEvent(new window.Event('close'));
        };

        window.matchMedia = (query) => ({
            matches: false,
            media: query,
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
            addListener() {},
            removeListener() {},
            dispatchEvent() { return false; }
        });

        const characteristic = {
            properties: { write: true },
            async writeValue(chunk) { written.push.apply(written, Array.from(chunk)); },
            async writeValueWithoutResponse(chunk) { written.push.apply(written, Array.from(chunk)); }
        };
        const service = { async getCharacteristics() { return [characteristic]; } };
        const server = {
            async getPrimaryService(uuid) {
                if (uuid === '000018f0-0000-1000-8000-00805f9b34fb') return service;
                throw new Error('not found');
            },
            async getPrimaryServices() { return [service]; }
        };
        const gatt = {
            connected: false,
            async connect() { this.connected = true; return server; },
            disconnect() { this.connected = false; }
        };
        bluetoothDevice = {
            name: 'Fake BT Printer',
            gatt,
            addEventListener() {},
            removeEventListener() {}
        };
        Object.defineProperty(window.navigator, 'bluetooth', {
            configurable: true,
            value: { requestDevice: async () => bluetoothDevice }
        });

        window.addEventListener('error', (event) => {
            errors.push(event.error || new Error(event.message));
        });
    }
});

const { window } = dom;
const { document } = window;

function assert(condition, message) {
    if (!condition) throw new Error('ASSERT: ' + message);
    console.log('  ok  ' + message);
}

function click(el, label) {
    if (!el) throw new Error('Missing element for click: ' + label);
    el.click();
}

async function waitFor(fn, message, timeout) {
    const limit = timeout || 8000;
    const start = Date.now();
    while (Date.now() - start < limit) {
        if (fn()) return;
        await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error('TIMEOUT: ' + message);
}

function draft() {
    return JSON.parse(window.localStorage.getItem('thermoprint.drafts.v3') || '{}');
}

function historyCount() {
    return document.querySelectorAll('#history-list .list-card').length;
}

function opts() {
    const settings = JSON.parse(window.localStorage.getItem('thermoprint.settings.v3') || '{}');
    return {
        paperWidth: Number(settings.paperWidth) === 58 ? 58 : 80,
        codePage: settings.codePage || 'CP437',
        qrMode: settings.qrMode === 'raster' ? 'raster' : 'native'
    };
}

async function printAndCheck(selector, expectedFactory, label, contain) {
    const before = historyCount();
    written.length = 0;
    click(document.querySelector(selector), label);
    await waitFor(() => historyCount() > before, label + ' reaches history');
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (expectedFactory) {
        const expected = expectedFactory();
        assert(written.length === expected.length,
            label + ' byte count matches encoder (' + written.length + ')');
        assert(written.every((value, index) => value === expected[index]),
            label + ' bytes equal encoder output');
    }
    if (contain) {
        const buffer = Buffer.from(written);
        contain.forEach((bytes) => {
            assert(buffer.indexOf(Buffer.from(bytes)) >= 0, label + ' contains ' + JSON.stringify(bytes));
        });
    }
    return Buffer.from(written);
}

async function run() {
    await waitFor(() => window.__THERMOPRINT_READY__, 'app boots', 10000);
    assert(document.querySelector('#view-dashboard').classList.contains('active'), 'dashboard is the initial view');
    assert(document.querySelector('#receipt-paper').children.length > 3, 'receipt preview renders lines');
    assert(document.getElementById('set-paper').value === '80', 'settings default to 80 mm');
    assert(/^42 characters/.test(document.getElementById('receipt-meta').textContent), 'receipt preview defaults to 80 mm (42 chars)');
    assert(document.getElementById('receipt-paper').classList.contains('w80'), 'receipt preview paper defaults to 80 mm wide');
    assert(document.querySelector('#view-printer [data-paper="80"]').getAttribute('aria-pressed') === 'true',
        'printer setup paper control defaults to 80 mm');

    // Preview must equal the line model used by the encoder.
    const C = window.ThermoCore;
    assert(typeof C === 'object' && typeof C.encodeReceipt === 'function', 'core is available in the page');

    // Unconnected print must offer the fallback dialog instead of failing.
    click(document.querySelector('#view-receipt [data-cmd="receipt-print"]'), 'print receipt');
    await waitFor(() => document.getElementById('unconnected-dialog').open, 'unconnected dialog opens');
    assert(document.getElementById('unconnected-job').textContent.length > 0, 'job title reaches the fallback dialog');
    click(document.querySelector('#unconnected-dialog [data-close]'), 'close fallback');
    assert(!document.getElementById('unconnected-dialog').open, 'fallback dialog closes');

    // Connect the fake printer.
    click(document.querySelector('[data-cmd="bt-connect"]'), 'connect bluetooth');
    await waitFor(() => /Connected/.test(document.getElementById('hdr-status').textContent), 'bluetooth connects');
    assert(document.getElementById('bt-state').textContent === 'Connected', 'bluetooth card shows connected');

    // Edit the receipt and switch paper, then print.
    const storeInput = document.getElementById('rcpt-store');
    storeInput.value = 'Test Store';
    storeInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    const paper80 = document.querySelector('#view-receipt [data-paper="80"]');
    click(paper80, '80 mm');
    assert(/^42 characters/.test(document.getElementById('receipt-meta').textContent), '80 mm preview uses 42 characters');
    assert(document.getElementById('receipt-paper').classList.contains('w80'), '80 mm paper preview widens');
    click(document.querySelector('#view-receipt [data-paper="58"]'), '58 mm');
    assert(/^32 characters/.test(document.getElementById('receipt-meta').textContent), '58 mm preview uses 32 characters');

    // Reload preview from the current form values before comparing.
    await new Promise((resolve) => setTimeout(resolve, 450));
    const saved = draft();
    const expectedLines = C.buildReceiptLines(saved.receipt, 32, 'CP437');
    const previewLines = Array.from(document.querySelectorAll('#receipt-paper .ln')).map((node) => node.textContent);
    const expectedText = expectedLines.filter((line) => !line.qr).map((line) => line.text);
    assert(JSON.stringify(previewLines) === JSON.stringify(expectedText),
        'preview lines are exactly the model lines (' + previewLines.length + ')');
    assert(previewLines[0].trim() === 'TEST STORE', 'store name edits flow into the preview');

    written.length = 0;
    click(document.querySelector('#view-receipt [data-cmd="receipt-print"]'), 'print connected receipt');
    await waitFor(() => document.querySelectorAll('#history-list .list-card').length > 0, 'print job completes');
    await new Promise((resolve) => setTimeout(resolve, 200));

    const expectedBytes = C.encodeReceipt(saved.receipt, {
        paperWidth: 58,
        codePage: 'CP437',
        qrMode: 'native'
    });
    assert(written.length === expectedBytes.length, 'byte count matches the encoder (' + written.length + ')');
    assert(written.every((value, index) => value === expectedBytes[index]),
        'bytes sent to the printer equal encodeReceipt() exactly');

    // One-tap reprint must resend the same stored job descriptor.
    written.length = 0;
    const beforeReprint = historyCount();
    click(document.querySelector('#history-list [data-hist-action="reprint"]'), 'reprint from history');
    await waitFor(() => historyCount() > beforeReprint, 'reprint reaches history');
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert(written.length === expectedBytes.length && written.every((value, index) => value === expectedBytes[index]),
        'history reprint sends the same bytes as the original print');

    // Theme toggle syncs <html> and the settings select.
    const wasDark = document.documentElement.classList.contains('dark');
    click(document.getElementById('btn-theme'), 'theme toggle');
    assert(document.documentElement.classList.contains('dark') === !wasDark, 'theme toggles');
    assert(document.getElementById('set-theme').value === (!wasDark ? 'dark' : 'light'), 'theme select stays in sync');
    click(document.getElementById('btn-theme'), 'theme toggle back');

    // Template fallback storage (IndexedDB is absent in jsdom).
    click(document.querySelector('#view-receipt [data-cmd="receipt-save"]'), 'save template');
    await waitFor(() => document.getElementById('modal').open, 'template dialog opens');
    const nameInput = document.querySelector('#modal-body input');
    assert(!!nameInput, 'template dialog asks for a name');
    nameInput.value = 'Smoke Template';
    click(document.querySelector('#modal-actions .btn-primary'), 'confirm template name');
    await waitFor(() => document.querySelectorAll('#templates-list .list-card').length > 0, 'template is stored');
    click(Array.from(document.querySelectorAll('[data-view="view-templates"]'))[0], 'open templates');
    assert(document.getElementById('view-templates').classList.contains('active'), 'templates view activates');
    assert(/Smoke Template/.test(document.getElementById('templates-list').textContent), 'saved template is listed');

    click(document.querySelector('#templates-list [data-tpl-action="load"]'), 'load template');
    assert(document.getElementById('view-receipt').classList.contains('active'), 'loading a template returns to receipt');
    assert(document.getElementById('rcpt-store').value === 'Test Store', 'loaded template restores the store');

    // Rename and delete the template through the UI.
    click(Array.from(document.querySelectorAll('[data-view="view-templates"]'))[0], 'back to templates');
    click(document.querySelector('#templates-list [data-tpl-action="rename"]'), 'rename template');
    await waitFor(() => document.getElementById('modal').open, 'rename dialog opens');
    const renameInput = document.querySelector('#modal-body input');
    assert(renameInput && renameInput.value === 'Smoke Template', 'rename dialog starts with the current name');
    renameInput.value = 'Renamed Template';
    click(document.querySelector('#modal-actions .btn-primary'), 'confirm rename');
    await waitFor(() => /Renamed Template/.test(document.getElementById('templates-list').textContent), 'template name updates');
    click(document.querySelector('#templates-list [data-tpl-action="delete"]'), 'delete template');
    await waitFor(() => document.getElementById('modal').open, 'delete confirmation opens');
    click(document.querySelector('#modal-actions .btn-danger'), 'confirm delete');
    await waitFor(() => document.querySelectorAll('#templates-list .list-card').length === 0, 'template is deleted');
    assert(/No saved templates yet/.test(document.getElementById('templates-list').textContent), 'empty template state shows');

    // Item add, live amount, and delete.
    click(Array.from(document.querySelectorAll('[data-view="view-receipt"]'))[0], 'back to receipt');
    const rowsBefore = document.querySelectorAll('#rcpt-items .item-row').length;
    click(document.querySelector('#view-receipt [data-cmd="item-add"]'), 'add item');
    assert(document.querySelectorAll('#rcpt-items .item-row').length === rowsBefore + 1, 'adding an item appends a row');
    const newRow = Array.from(document.querySelectorAll('#rcpt-items .item-row')).pop();
    const nameField = newRow.querySelector('.i-name');
    nameField.value = 'Filter Coffee';
    nameField.dispatchEvent(new window.Event('input', { bubbles: true }));
    const rateField = newRow.querySelector('.i-rate');
    rateField.value = '40';
    rateField.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert(newRow.querySelector('.i-amt').textContent === '40.00', 'row amount updates (40.00)');
    await new Promise((resolve) => setTimeout(resolve, 450));
    assert(/Filter Coffee/.test(document.getElementById('receipt-paper').textContent), 'new item reaches the preview');
    click(newRow.querySelector('[data-del-item]'), 'delete item');
    assert(document.querySelectorAll('#rcpt-items .item-row').length === rowsBefore, 'deleting an item removes the row');
    assert(!/FILTER COFFEE/.test(document.getElementById('receipt-paper').textContent), 'deleted item leaves the preview');

    // Document: preview and printed bytes come from the same model.
    click(Array.from(document.querySelectorAll('[data-view="view-document"]'))[0], 'open document view');
    const docOrg = document.getElementById('doc-org');
    docOrg.value = 'Acme Traders';
    docOrg.dispatchEvent(new window.Event('input', { bubbles: true }));
    const docTitle = document.getElementById('doc-title');
    docTitle.value = 'Delivery note';
    docTitle.dispatchEvent(new window.Event('input', { bubbles: true }));
    const docBody = document.getElementById('doc-body');
    docBody.value = 'Two cartons of tea.\nHandle with care.';
    docBody.dispatchEvent(new window.Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 450));
    const docModel = C.buildDocumentLines(draft().doc, 32, 'CP437');
    const docPreview = Array.from(document.querySelectorAll('#doc-paper .ln')).map((node) => node.textContent);
    assert(JSON.stringify(docPreview) === JSON.stringify(docModel.map((line) => line.text)),
        'document preview equals the line model (' + docPreview.length + ')');
    await printAndCheck('#view-document [data-cmd="document-print"]',
        () => C.encodeDocument(draft().doc, opts()), 'document print');

    // Text: alignment, size and feed are real controls.
    click(Array.from(document.querySelectorAll('[data-view="view-text"]'))[0], 'open text view');
    const rawText = document.getElementById('raw-text');
    rawText.value = 'Café receipt footer line\nSecond line';
    rawText.dispatchEvent(new window.Event('input', { bubbles: true }));
    const align = document.getElementById('txt-align');
    align.value = 'center';
    align.dispatchEvent(new window.Event('change', { bubbles: true }));
    const size = document.getElementById('txt-size');
    size.value = 'double-width';
    size.dispatchEvent(new window.Event('change', { bubbles: true }));
    const feed = document.getElementById('txt-feed');
    feed.value = '0';
    feed.dispatchEvent(new window.Event('change', { bubbles: true }));
    document.getElementById('txt-cut').checked = false;
    document.getElementById('txt-cut').dispatchEvent(new window.Event('change', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 450));
    const textMeta = C.textJobMeta(draft().text, opts());
    assert(textMeta.lines.every((line) => line.text.length <= 16), 'double-width text preview wraps at 16 columns');
    const textPreview = Array.from(document.querySelectorAll('#text-paper .ln')).map((node) => node.textContent);
    assert(JSON.stringify(textPreview) === JSON.stringify(textMeta.lines.map((line) => line.text)),
        'text preview equals the line model (' + textPreview.length + ')');
    const textBytes = await printAndCheck('#view-text [data-cmd="text-print"]',
        () => C.encodeText(draft().text, opts()), 'text print');
    assert(textBytes.indexOf(Buffer.from([0x1D, 0x56])) === -1, 'unchecked auto-cut emits no cut command');

    // Code: barcode prints as raster, QR uses the native command.
    click(Array.from(document.querySelectorAll('[data-view="view-code"]'))[0], 'back to code view');
    const codeInput = document.getElementById('bc-content');
    codeInput.value = 'HELLO123';
    codeInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    click(document.querySelector('[data-code-type="barcode"]'), 'select barcode');
    await new Promise((resolve) => setTimeout(resolve, 450));
    const bcBytes = await printAndCheck('#view-code [data-cmd="code-print"]', null, 'barcode print');
    assert(bcBytes.indexOf(Buffer.from([0x1D, 0x76, 0x30])) >= 0, 'barcode print contains a raster header');
    click(document.querySelector('[data-code-type="qr"]'), 'switch back to QR');
    const qrTitle = (draft().code && draft().code.title) || 'SCAN ME';
    await printAndCheck('#view-code [data-cmd="code-print"]',
        () => C.encodeCodeLabel({ kind: 'qr', data: 'HELLO123', title: qrTitle }, opts()), 'QR print');
    const qrBytes = Buffer.from(written);
    assert(qrBytes.indexOf(Buffer.from([0x1D, 0x28, 0x6B])) >= 0, 'QR print uses the native GS ( k command');
    assert(qrBytes.indexOf(Buffer.from('HELLO123')) >= 0, 'QR print carries the exact payload');


    // Code previews and type switching.
    click(Array.from(document.querySelectorAll('[data-view="view-code"]'))[0], 'open code view');
    const codeContent = document.getElementById('bc-content');
    codeContent.value = 'HELLO123';
    codeContent.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert(!document.getElementById('bc-canvas').hidden, 'QR preview canvas is visible');
    click(document.querySelector('[data-code-type="barcode"]'), 'switch to barcode');
    assert(!document.getElementById('bc-canvas').hidden, 'barcode preview canvas is visible');
    assert(/CODE128/.test(document.getElementById('bc-note').textContent), 'barcode note mentions CODE128');

    // Paper width setting drives image dots and previews.
    const paperSelect = document.getElementById('set-paper');
    paperSelect.value = '80';
    paperSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert(document.getElementById('img-width-label').textContent === '576', 'settings paper width updates dot width');
    paperSelect.value = '58';
    paperSelect.dispatchEvent(new window.Event('change', { bubbles: true }));

    // QR raster setting should be persisted.
    const qrMode = document.getElementById('qr-mode');
    qrMode.value = 'raster';
    qrMode.dispatchEvent(new window.Event('change', { bubbles: true }));
    const settings = JSON.parse(window.localStorage.getItem('thermoprint.settings.v3'));
    assert(settings.qrMode === 'raster', 'QR mode is persisted');

    // QR raster mode must print a bitmap instead of GS ( k.
    const rasterQr = await printAndCheck('#view-code [data-cmd="code-print"]', null, 'QR raster print');
    assert(rasterQr.indexOf(Buffer.from([0x1D, 0x76, 0x30])) >= 0, 'raster QR emits a bitmap header');
    assert(rasterQr.indexOf(Buffer.from([0x1D, 0x28, 0x6B])) === -1, 'raster QR emits no native QR command');

    click(document.querySelector('[data-cmd="disconnect"]'), 'disconnect');
    await waitFor(() => document.getElementById('hdr-status').textContent === 'Not connected', 'printer disconnects');

    assert(errors.length === 0, 'no uncaught errors (' + errors.map((err) => err.message).join('; ') + ')');
    console.log('\nPASS: end-to-end UI + byte pipeline');
}

run()
    .catch((err) => {
        console.error('\nFAIL:', err.message);
        if (errors.length) console.error(errors);
        process.exitCode = 1;
    })
    .finally(() => {
        setTimeout(() => { try { window.close(); } catch (err) { /* ignore */ } }, 200);
    });
