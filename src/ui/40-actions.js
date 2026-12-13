    /* =========================================================
       Form reading, job descriptors, actions
       ========================================================= */

    function readReceiptForm() {
        if (!state.receipt) return;
        const data = state.receipt;
        data.store = $('rcpt-store') ? $('rcpt-store').value : data.store;
        data.address = $('rcpt-address') ? $('rcpt-address').value : data.address;
        data.phone = $('rcpt-phone') ? $('rcpt-phone').value : data.phone;
        data.gstin = $('rcpt-gstin') ? $('rcpt-gstin').value : data.gstin;
        data.invoice = $('rcpt-invoice') ? $('rcpt-invoice').value : data.invoice;
        data.customer = $('rcpt-customer') ? $('rcpt-customer').value : data.customer;
        data.date = $('rcpt-date') ? $('rcpt-date').value : data.date;
        data.gstRate = $('rcpt-gst') ? (Number($('rcpt-gst').value) || 0) : data.gstRate;
        data.gstInclusive = $('rcpt-inclusive') ? $('rcpt-inclusive').checked : data.gstInclusive;
        data.cash = $('rcpt-cash') ? $('rcpt-cash').value : data.cash;
        data.upi = $('rcpt-upi') ? $('rcpt-upi').value : data.upi;
        data.footer = $('rcpt-footer') ? $('rcpt-footer').value : data.footer;
        if ($('rcpt-items')) {
            data.items = $$('.item-row').map((row) => ({
                id: row.dataset.id,
                name: row.querySelector('.i-name') ? row.querySelector('.i-name').value : '',
                qty: row.querySelector('.i-qty') ? Number(row.querySelector('.i-qty').value) || 0 : 0,
                rate: row.querySelector('.i-rate') ? Number(row.querySelector('.i-rate').value) || 0 : 0
            }));
        }
        state.settings.store = pickStore(data);
        saveSettings();
    }

    function readDocForm() {
        if (!state.doc) return;
        state.doc = {
            org: $('doc-org') ? $('doc-org').value : '',
            title: $('doc-title') ? $('doc-title').value : '',
            ref: $('doc-ref') ? $('doc-ref').value : '',
            author: $('doc-author') ? $('doc-author').value : '',
            date: $('doc-date') ? $('doc-date').value : '',
            body: $('doc-body') ? $('doc-body').value : ''
        };
    }

    function readTextForm() {
        if (!state.text) return;
        state.text = {
            text: $('raw-text') ? $('raw-text').value : '',
            align: $('txt-align') ? $('txt-align').value : 'left',
            size: $('txt-size') ? $('txt-size').value : 'normal',
            feed: $('txt-feed') ? Math.max(0, Math.min(255, Number($('txt-feed').value) || 0)) : 3,
            cut: $('txt-cut') ? $('txt-cut').checked : true
        };
    }

    function readCodeForm() {
        if (!state.code) return;
        state.code.content = $('bc-content') ? $('bc-content').value : state.code.content;
        state.code.title = $('bc-title') ? $('bc-title').value : state.code.title;
        state.code.upiId = $('upi-id') ? $('upi-id').value : state.code.upiId;
        state.code.upiName = $('upi-name') ? $('upi-name').value : state.code.upiName;
        state.code.upiAmount = $('upi-amount') ? $('upi-amount').value : state.code.upiAmount;
        state.code.upiNote = $('upi-note') ? $('upi-note').value : state.code.upiNote;
    }

    function jobOptions(desc) {
        return {
            paperWidth: Number(desc && desc.paperWidth) || state.settings.paperWidth,
            codePage: (desc && desc.codePage) || state.settings.codePage,
            qrMode: (desc && desc.qrMode) || state.settings.qrMode
        };
    }

    function snapshotOptions() {
        return {
            paperWidth: state.settings.paperWidth,
            codePage: state.settings.codePage,
            qrMode: state.settings.qrMode
        };
    }

    function receiptDescriptor() {
        readReceiptForm();
        const data = clone(state.receipt);
        return Object.assign({
            kind: 'receipt',
            title: data.invoice ? 'Receipt ' + data.invoice : 'Receipt',
            data: data
        }, snapshotOptions());
    }

    function documentDescriptor() {
        readDocForm();
        return Object.assign({
            kind: 'document',
            title: (state.doc.title || 'Document') + (state.doc.ref ? ' · ' + state.doc.ref : ''),
            data: clone(state.doc)
        }, snapshotOptions());
    }

    function textDescriptor() {
        readTextForm();
        return Object.assign({
            kind: 'text',
            title: 'Text · ' + (state.text.text.split('\n')[0] || 'Empty').slice(0, 40),
            data: clone(state.text)
        }, snapshotOptions());
    }

    function testDescriptor() {
        return Object.assign({ kind: 'test', title: 'Test page' }, snapshotOptions());
    }

    function imageDescriptor() {
        if (!state.image.canvas || !state.image.dataUrl) {
            toast('Choose an image first.', 'warn');
            return null;
        }
        return Object.assign({
            kind: 'image',
            title: state.image.name || 'Image',
            imageDataUrl: state.image.dataUrl,
            width: state.image.canvas.width,
            height: state.image.canvas.height
        }, snapshotOptions());
    }

    function codeDescriptor() {
        readCodeForm();
        const data = currentCodeData();
        if (!data) {
            toast(state.code.type === 'upi' ? 'Enter a UPI ID first.' : 'Enter code content first.', 'warn');
            return null;
        }
        const codeKind = state.code.type === 'barcode' ? 'barcode' : 'qr';
        if (codeKind === 'barcode') {
            const clean = barcodeSanitized(data).clean;
            if (barcodeTooWide(clean, state.settings.paperWidth)) {
                toast('This barcode is too wide for ' + state.settings.paperWidth + ' mm paper. Shorten it or switch to 80 mm.', 'warn');
                return null;
            }
        }
        return Object.assign({
            kind: 'code',
            codeKind: codeKind,
            title: codeTitle(),
            data: data
        }, snapshotOptions());
    }

    function canvasFromDataUrl(url) {
        return loadImageSource(url).then((img) => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            canvas.getContext('2d').drawImage(img, 0, 0);
            return canvas;
        });
    }

    async function buildPayload(desc) {
        const options = jobOptions(desc);
        switch (desc.kind) {
            case 'receipt':
                return C.encodeReceipt(desc.data, options);
            case 'document':
                return C.encodeDocument(desc.data, options);
            case 'text':
                return C.encodeText(desc.data, options);
            case 'test':
                return C.encodeTest(options);
            case 'code': {
                const job = { kind: desc.codeKind, data: desc.data, title: desc.title };
                if (desc.codeKind === 'barcode' || options.qrMode === 'raster') {
                    job.canvas = buildCodeRaster(desc.codeKind, desc.data, options.paperWidth);
                }
                return C.encodeCodeLabel(job, options);
            }
            case 'image': {
                if (!desc.imageDataUrl) throw new Error('Image data is missing');
                const canvas = await canvasFromDataUrl(desc.imageDataUrl);
                return C.encodeImage(canvas, options);
            }
            default:
                throw new Error('Unknown job type');
        }
    }

    function printDescriptor(desc) {
        if (!desc) return;
        submitJob(desc);
    }

    function printReceipt() { printDescriptor(receiptDescriptor()); }
    function printDocument() { printDescriptor(documentDescriptor()); }
    function printText() { printDescriptor(textDescriptor()); }
    function printTestPage() { printDescriptor(testDescriptor()); }
    function printImage() { printDescriptor(imageDescriptor()); }
    function printCode() { printDescriptor(codeDescriptor()); }

    /* ---------------------------------------------------------
       Templates
       --------------------------------------------------------- */

    async function saveTemplateFlow() {
        readReceiptForm();
        const suggested = state.receipt.invoice ? 'Receipt ' + state.receipt.invoice : 'Receipt template';
        const name = await askText({
            title: 'Save template',
            icon: 'bookmark',
            label: 'Template name',
            value: suggested,
            confirmLabel: 'Save template'
        });
        if (!name) return;
        try {
            await saveTemplateRecord(name);
            toast('Template “' + name + '” saved', 'ok');
        } catch (err) {
            toast('Could not save template: ' + (err.message || err), 'err');
        }
    }

    function loadTemplateFlow(id) {
        const record = state.templates.find((row) => row.id === id);
        if (!record) return;
        state.receipt = normalizeReceipt(clone(record.data));
        fillReceiptForm();
        renderReceipt();
        persistSoon();
        navigate('view-receipt');
        toast('Loaded “' + record.name + '”', 'ok');
    }

    async function renameTemplateFlow(id) {
        const record = state.templates.find((row) => row.id === id);
        if (!record) return;
        const name = await askText({
            title: 'Rename template',
            icon: 'edit',
            label: 'New name',
            value: record.name,
            confirmLabel: 'Rename'
        });
        if (!name || name === record.name) return;
        await renameTemplateRecord(id, name);
        toast('Template renamed', 'ok');
    }

    async function deleteTemplateFlow(id) {
        const record = state.templates.find((row) => row.id === id);
        if (!record) return;
        const yes = await confirmAction({
            title: 'Delete template?',
            message: '“' + record.name + '” will be removed from this device. This cannot be undone.',
            confirmLabel: 'Delete template'
        });
        if (!yes) return;
        await deleteTemplateRecord(id);
        toast('Template deleted', 'info');
    }

    /* ---------------------------------------------------------
       History
       --------------------------------------------------------- */

    function reprintHistory(id) {
        const entry = state.history.find((row) => row.id === id);
        if (!entry) return;
        submitJob(clone(entry.desc), { history: true });
    }

    async function deleteHistoryEntry(id) {
        await deleteHistoryRecord(id);
        toast('History entry removed', 'info');
    }

    async function clearHistoryFlow() {
        if (!state.history.length) {
            toast('History is already empty.', 'info');
            return;
        }
        const yes = await confirmAction({
            title: 'Clear print history?',
            message: 'All ' + state.history.length + ' stored job entries will be deleted. Templates are not affected.',
            confirmLabel: 'Clear history'
        });
        if (!yes) return;
        await clearAllHistory();
        toast('Print history cleared', 'info');
    }

    /* ---------------------------------------------------------
       Settings and data
       --------------------------------------------------------- */

    function setPaperWidth(value) {
        const width = Number(value) === 58 ? 58 : 80;
        if (state.settings.paperWidth === width) return;
        state.settings.paperWidth = width;
        saveSettings();
        syncPaperUi();
        renderReceipt();
        renderDocument();
        renderText();
        if ($('img-fit') && state.image.source) redrawImage();
        renderCode();
    }

    function setThemeMode(value) {
        state.settings.theme = ['system', 'light', 'dark'].indexOf(value) >= 0 ? value : 'system';
        saveSettings();
        applyTheme();
    }

    function toggleTheme() {
        const dark = document.documentElement.classList.contains('dark');
        setThemeMode(dark ? 'light' : 'dark');
    }

    function setCodePage(value) {
        state.settings.codePage = ['CP437', 'CP850', 'CP1252'].indexOf(value) >= 0 ? value : 'CP437';
        saveSettings();
        renderReceipt();
        renderDocument();
        renderText();
        toast('Character set set to ' + state.settings.codePage, 'info');
    }

    function setQrMode(value) {
        state.settings.qrMode = value === 'raster' ? 'raster' : 'native';
        saveSettings();
        renderCode();
        toast(state.settings.qrMode === 'native'
            ? 'QR codes use the printer’s built-in command.'
            : 'QR codes will be rendered as a bitmap.', 'info');
    }

    function setHaptics(enabled) {
        state.settings.haptics = !!enabled;
        saveSettings();
    }

    function exportSettings() {
        const payload = JSON.stringify({
            app: 'ThermoPrint',
            version: 3,
            exportedAt: new Date().toISOString(),
            settings: state.settings
        }, null, 2);
        saveBlob(new Blob([payload], { type: 'application/json' }), 'thermoprint-settings.json');
        toast('Settings exported', 'ok');
    }

    async function importSettingsFile(file) {
        if (!file) return;
        try {
            const text = await file.text();
            const raw = JSON.parse(text);
            const incoming = raw.settings || raw;
            if (!incoming || typeof incoming !== 'object') throw new Error('No settings found in this file');
            if (['system', 'light', 'dark'].indexOf(incoming.theme) >= 0) state.settings.theme = incoming.theme;
            if (C.PAPER_SIZES[incoming.paperWidth]) state.settings.paperWidth = Number(incoming.paperWidth) === 58 ? 58 : 80;
            if (['CP437', 'CP850', 'CP1252'].indexOf(incoming.codePage) >= 0) state.settings.codePage = incoming.codePage;
            if (['native', 'raster'].indexOf(incoming.qrMode) >= 0) state.settings.qrMode = incoming.qrMode;
            if (typeof incoming.haptics === 'boolean') state.settings.haptics = incoming.haptics;
            if (incoming.store && typeof incoming.store === 'object') {
                state.settings.store = Object.assign({}, state.settings.store, incoming.store);
                state.receipt = Object.assign({}, state.receipt, pickStore(state.settings.store));
                fillReceiptForm();
            }
            saveSettings();
            persistSoon();
            applyTheme();
            fillAllForms();
            renderAll();
            toast('Settings imported', 'ok');
        } catch (err) {
            toast('Import failed: ' + (err.message || err), 'err');
        }
    }

    async function clearDataFlow() {
        const yes = await confirmAction({
            title: 'Delete local data?',
            message: 'All saved templates and print history on this device will be deleted. Store details and preferences stay.',
            confirmLabel: 'Delete templates & history'
        });
        if (!yes) return;
        await clearAllTemplates();
        await clearAllHistory();
        state.templates = [];
        state.history = [];
        renderTemplates();
        renderHistory();
        refreshStats();
        toast('Templates and history deleted', 'info');
    }

    function clearProfileFlow() {
        if (!state.receipt) return;
        state.receipt.store = '';
        state.receipt.address = '';
        state.receipt.phone = '';
        state.receipt.gstin = '';
        state.receipt.upi = '';
        state.receipt.footer = '';
        state.settings.store = pickStore(state.receipt);
        saveSettings();
        persistSoon();
        fillReceiptForm();
        renderReceipt();
        toast('Store profile cleared', 'info');
    }

    function resetReceiptFlow() {
        const store = pickStore(state.receipt);
        state.receipt = normalizeReceipt(Object.assign({}, store, {
            invoice: 'INV-0001',
            customer: '',
            date: C.todayISO(),
            gstRate: 0,
            gstInclusive: true,
            cash: '',
            items: [{ id: uid(), name: 'Sample item', qty: 1, rate: 100 }]
        }));
        fillReceiptForm();
        renderReceipt();
        persistSoon();
        toast('Started a fresh receipt', 'info');
    }

    function addItem() {
        readReceiptForm();
        state.receipt.items.push({ id: uid(), name: '', qty: 1, rate: 0 });
        renderItems();
        renderReceipt();
        persistSoon();
        const rows = $$('.item-row');
        const last = rows[rows.length - 1];
        if (last) {
            const input = last.querySelector('.i-name');
            if (input) input.focus();
        }
    }

    function removeItem(row) {
        if (!row || !state.receipt) return;
        readReceiptForm();
        state.receipt.items = state.receipt.items.filter((item) => item.id !== row.dataset.id);
        renderItems();
        renderReceipt();
        persistSoon();
    }

    /* ---------------------------------------------------------
       Fallbacks: browser print, HTML export, binary download
       --------------------------------------------------------- */

    function linesForDescriptor(desc) {
        const options = jobOptions(desc);
        const width = C.PAPER_SIZES[options.paperWidth].chars;
        switch (desc.kind) {
            case 'receipt':
                return C.buildReceiptLines(desc.data, width, options.codePage);
            case 'document':
                return C.buildDocumentLines(desc.data, width, options.codePage);
            case 'text':
                return C.textJobMeta(desc.data, options).lines;
            case 'test':
                return C.buildTestLines(width, options.codePage);
            case 'code':
                return [{ text: desc.title || codeTitle(), bold: true }, { text: desc.data }];
            default:
                return [];
        }
    }

    function browserPrintFlow(desc) {
        if (!desc) desc = receiptDescriptor();
        const widthMm = jobOptions(desc).paperWidth;
        let body = '';
        if (desc.kind === 'image' && desc.imageDataUrl) {
            body = '<img alt="Print image" src="' + desc.imageDataUrl + '">';
        } else {
            const lines = linesForDescriptor(desc);
            const text = lines.map((line) => line && line.qr ? line.qr : (line ? line.text : '')).join('\n');
            body = '<pre>' + escapeHtml(text) + '</pre>';
        }
        const win = window.open('', '_blank');
        if (!win) {
            toast('Allow pop-ups to use browser print.', 'warn');
            return;
        }
        win.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' +
            escapeHtml(desc.title || 'ThermoPrint') + '</title><style>' +
            '@page{size:' + widthMm + 'mm auto;margin:6mm}body{margin:0;background:#fff;color:#000;' +
            'font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px}' +
            'pre{white-space:pre-wrap;word-break:break-word;margin:0;max-width:' + widthMm + 'mm}' +
            'img{max-width:' + widthMm + 'mm;height:auto;display:block;margin:0 auto}</style></head><body>' +
            body + '</body></html>');
        win.document.close();
        setTimeout(() => { try { win.focus(); win.print(); } catch (err) { /* ignore */ } }, 300);
    }

    function exportReceiptHtml() {
        const desc = receiptDescriptor();
        const width = jobOptions(desc).paperWidth;
        const lines = linesForDescriptor(desc);
        const text = lines.map((line) => line && line.qr ? line.qr : (line ? line.text : '')).join('\n');
        const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' +
            escapeHtml(desc.title) + '</title><style>' +
            'body{margin:24px;background:#f4f6f9;font-family:system-ui,sans-serif}' +
            '.receipt{width:' + width + 'mm;margin:0 auto;background:#fff;padding:14px;' +
            'font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.32;' +
            'white-space:pre;box-shadow:0 8px 30px rgba(15,23,42,.14);overflow-x:auto}' +
            '@media print{body{margin:0;background:#fff}.receipt{box-shadow:none;width:auto}}' +
            '</style></head><body><div class="receipt">' + escapeHtml(text) + '</div></body></html>';
        saveBlob(new Blob([html], { type: 'text/html' }), safeFilename(desc.title, 'receipt') + '.html');
        toast('Receipt exported as HTML', 'ok');
    }

    function downloadPendingJob() {
        if (!state.pending || !state.pending.bytes) {
            toast('There is no prepared job to download. Print again to rebuild it.', 'warn');
            return;
        }
        const desc = state.pending.desc;
        downloadBytes(state.pending.bytes, safeFilename(desc.title, 'thermoprint') + '.bin');
        toast('Raw ESC/POS file downloaded', 'ok');
        const dialog = $('unconnected-dialog');
        if (dialog && dialog.open) dialog.close();
    }

    function browserPrintPending() {
        const desc = state.pending ? state.pending.desc : null;
        browserPrintFlow(desc || receiptDescriptor());
        const dialog = $('unconnected-dialog');
        if (dialog && dialog.open) dialog.close();
    }

    /* ---------------------------------------------------------
       Install / about
       --------------------------------------------------------- */

    async function installApp() {
        if (!state.installPrompt) {
            openModal({
                title: 'Install ThermoPrint',
                icon: 'download',
                body: '<p>This build is a single HTML file, so it works offline by itself. To install it:</p>' +
                    '<ul style="margin:10px 0 0 18px;padding:0;line-height:1.7">' +
                    '<li>Open the browser menu and choose <strong>Add to Home screen</strong>.</li>' +
                    '<li>On desktop Chrome/Edge, use the install icon in the address bar.</li>' +
                    '<li>A manifest and service worker are intentionally not faked — the single file needs neither.</li>' +
                    '</ul>',
                actions: [{ label: 'Got it', class: 'btn-primary' }]
            });
            return;
        }
        try {
            state.installPrompt.prompt();
            const choice = await state.installPrompt.userChoice;
            state.installPrompt = null;
            $('btn-install').hidden = true;
            $('menu-install').hidden = true;
            toast(choice && choice.outcome === 'accepted' ? 'Installing ThermoPrint…' : 'Install dismissed',
                choice && choice.outcome === 'accepted' ? 'ok' : 'info');
        } catch (err) {
            toast('Install prompt failed: ' + (err.message || err), 'err');
        }
    }

    function aboutFlow() {
        openModal({
            title: 'How ThermoPrint works',
            icon: 'info',
            body: '<p>ThermoPrint formats documents and encodes raw ESC/POS commands entirely in this page. Nothing is uploaded.</p>' +
                '<dl class="kv" style="margin-top:14px">' +
                '<dt>Printer</dt><dd>ESC/POS over Bluetooth LE, USB or serial</dd>' +
                '<dt>Paper</dt><dd>80 mm default (42 chars / 576 dots); 58 mm optional (32 chars / 384 dots)</dd>' +
                '<dt>Codes</dt><dd>QR model 2 and CODE128B, generated locally</dd>' +
                '<dt>Storage</dt><dd>Templates and history stay in this browser</dd>' +
                '<dt>Fallback</dt><dd>Download the exact .bin bytes or print on paper via the browser</dd>' +
                '</dl><p style="margin-top:14px">Preview lines and printer lines are generated from the same line array, so what you see is what the paper receives.</p>',
            actions: [{ label: 'Close', class: 'btn-primary' }]
        });
    }
