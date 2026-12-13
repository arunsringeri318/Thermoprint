    /* =========================================================
       Preview rendering and code graphics
       ========================================================= */

    function drawQRCanvas(data, options) {
        const opts = Object.assign({ modulePx: 4, quiet: 4, ecc: 'M' }, options || {});
        const qr = globalThis.buildQR(String(data), opts.ecc);
        const modulePx = Math.max(1, Math.round(opts.modulePx));
        const total = qr.size + opts.quiet * 2;
        const canvas = document.createElement('canvas');
        canvas.width = total * modulePx;
        canvas.height = total * modulePx;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#000000';
        for (let y = 0; y < qr.size; y++) {
            for (let x = 0; x < qr.size; x++) {
                if (qr.modules[y][x]) {
                    ctx.fillRect((x + opts.quiet) * modulePx, (y + opts.quiet) * modulePx, modulePx, modulePx);
                }
            }
        }
        return canvas;
    }

    function drawBarcodeCanvas(data, options) {
        const opts = Object.assign({ modulePx: 2, quiet: 10, height: 84 }, options || {});
        const barcode = globalThis.buildCode128(String(data));
        const modulePx = Math.max(1, Math.round(opts.modulePx));
        const canvas = document.createElement('canvas');
        canvas.width = (barcode.width + opts.quiet * 2) * modulePx;
        canvas.height = opts.height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#000000';
        let x = opts.quiet;
        for (let i = 0; i < barcode.modules.length; i++) {
            if (barcode.modules[i]) {
                ctx.fillRect(x * modulePx, 6, modulePx, canvas.height - 16);
            }
            x++;
        }
        return canvas;
    }

    function barcodeTooWide(data, paperWidth) {
        try {
            const barcode = globalThis.buildCode128(String(data));
            const dots = C.PAPER_SIZES[paperWidth || state.settings.paperWidth].dots;
            return barcode.width + 20 > dots;
        } catch (err) {
            return false;
        }
    }

    function buildCodeRaster(kind, data, paperWidth) {
        const dots = C.PAPER_SIZES[paperWidth || state.settings.paperWidth].dots;
        if (kind === 'barcode') {
            const barcode = globalThis.buildCode128(String(data));
            const modulePx = Math.max(1, Math.floor(dots / (barcode.width + 20)));
            if (modulePx < 1) throw new Error('Barcode is too wide for this paper width');
            return drawBarcodeCanvas(data, { modulePx: modulePx, height: 110 });
        }
        const qr = globalThis.buildQR(String(data), 'M');
        const modulePx = Math.max(1, Math.min(8, Math.floor(dots / (qr.size + 8))));
        return drawQRCanvas(data, { modulePx: modulePx });
    }

    function paintCanvas(target, source, cssWidth) {
        if (!target || !source) return;
        target.width = source.width;
        target.height = source.height;
        target.hidden = false;
        const ctx = target.getContext('2d');
        ctx.clearRect(0, 0, target.width, target.height);
        ctx.drawImage(source, 0, 0);
        target.style.width = cssWidth || '100%';
        target.style.height = 'auto';
    }

    function renderPaper(container, lines, opts) {
        if (!container) return;
        container.innerHTML = '';
        const qrWidth = state.settings.paperWidth === 80 ? '150px' : '122px';
        (lines || []).forEach((line) => {
            if (line && line.qr) {
                const slot = document.createElement('div');
                slot.className = 'qr-slot';
                let canvas = null;
                try {
                    canvas = drawQRCanvas(line.qr, { modulePx: 3 });
                    canvas.style.width = qrWidth;
                    canvas.style.height = 'auto';
                } catch (err) {
                    canvas = null;
                }
                if (canvas) {
                    slot.appendChild(canvas);
                } else {
                    const fallback = document.createElement('div');
                    fallback.className = 'ln dim';
                    fallback.textContent = '[QR data is too long for this label]';
                    slot.appendChild(fallback);
                }
                container.appendChild(slot);
                return;
            }
            const div = document.createElement('div');
            div.className = 'ln' + (line && line.bold ? ' b' : '');
            div.textContent = line ? (line.text || '') : '';
            container.appendChild(div);
        });
        if (!lines || !lines.length) {
            const empty = document.createElement('div');
            empty.className = 'ln dim';
            empty.textContent = 'Nothing to preview yet.';
            container.appendChild(empty);
        }
    }

    function refreshAmounts() {
        if (!state.receipt) return;
        const items = state.receipt.items || [];
        $$('.item-row').forEach((row) => {
            const item = items.find((entry) => entry.id === row.dataset.id);
            const cell = row.querySelector('.i-amt');
            if (item && cell) cell.textContent = C.money((Number(item.qty) || 0) * (Number(item.rate) || 0));
        });
        const totals = C.receiptTotals(state.receipt);
        const width = C.PAPER_SIZES[state.settings.paperWidth].chars;
        const meta = $('receipt-meta');
        if (meta) {
            meta.textContent = width + ' characters · ' + (state.receipt.items || []).length +
                ' items · Total Rs.' + totals.total.toFixed(2);
        }
    }

    function renderReceipt() {
        if (!state.receipt) return;
        const width = C.PAPER_SIZES[state.settings.paperWidth].chars;
        let lines = [];
        try {
            lines = C.buildReceiptLines(state.receipt, width, state.settings.codePage);
        } catch (err) {
            lines = [{ text: 'Preview error: ' + err.message }];
        }
        renderPaper($('receipt-paper'), lines);
        refreshAmounts();
    }

    function renderDocument() {
        if (!state.doc) return;
        const width = C.PAPER_SIZES[state.settings.paperWidth].chars;
        let lines = [];
        try {
            lines = C.buildDocumentLines(state.doc, width, state.settings.codePage);
        } catch (err) {
            lines = [{ text: 'Preview error: ' + err.message }];
        }
        renderPaper($('doc-paper'), lines);
        if ($('doc-meta')) $('doc-meta').textContent = width;
    }

    function renderText() {
        if (!state.text) return;
        let lines = [];
        try {
            lines = C.textJobMeta(state.text, {
                paperWidth: state.settings.paperWidth,
                codePage: state.settings.codePage
            }).lines;
        } catch (err) {
            lines = [{ text: 'Preview error: ' + err.message }];
        }
        renderPaper($('text-paper'), lines);
        if ($('txt-count')) $('txt-count').textContent = String((state.text.text || '').length);
    }

    function syncPaperUi() {
        const width = state.settings.paperWidth;
        $$('[data-paper]').forEach((btn) => {
            btn.setAttribute('aria-pressed', Number(btn.dataset.paper) === width ? 'true' : 'false');
        });
        if ($('set-paper')) $('set-paper').value = String(width);
        const wide = width === 80;
        ['receipt-paper', 'doc-paper', 'text-paper'].forEach((id) => {
            const el = $(id);
            if (el) el.classList.toggle('w80', wide);
        });
        if ($('doc-meta')) $('doc-meta').textContent = C.PAPER_SIZES[width].chars;
        if ($('img-width-label')) $('img-width-label').textContent = C.PAPER_SIZES[width].dots;
        if ($('img-dims') && state.image.canvas) {
            $('img-dims').textContent = state.image.canvas.width + ' × ' + state.image.canvas.height + ' dots';
        }
    }

    function refreshStats() {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const today = state.history.filter((entry) => (entry.ts || 0) >= start.getTime()).length;
        if ($('stat-today')) $('stat-today').textContent = String(today);
        if ($('stat-templates')) $('stat-templates').textContent = String(state.templates.length);
        if ($('stat-total')) $('stat-total').textContent = String(state.history.length);
    }

    function renderAll() {
        syncPaperUi();
        renderReceipt();
        renderDocument();
        renderText();
        renderCode();
        renderImage();
        refreshStats();
        updateConnectionUi();
    }
