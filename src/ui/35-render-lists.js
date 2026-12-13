    /* =========================================================
       Image, code previews, lists, form population
       ========================================================= */

    function loadImageSource(url) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Could not decode this image'));
            img.src = url;
        });
    }

    function applyDither(lum, width, height, mode, threshold) {
        const cutoff = Math.max(1, Math.min(254, Number(threshold) || 128));
        if (mode === 'threshold') {
            for (let i = 0; i < lum.length; i++) lum[i] = lum[i] < cutoff ? 0 : 255;
            return;
        }
        const distribute = (x, y, error, factor) => {
            if (x < 0 || x >= width || y < 0 || y >= height) return;
            lum[y * width + x] += error * factor;
        };
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const index = y * width + x;
                const old = lum[index];
                const next = old < cutoff ? 0 : 255;
                lum[index] = next;
                const error = old - next;
                if (mode === 'atkinson') {
                    distribute(x + 1, y, error, 1 / 8);
                    distribute(x + 2, y, error, 1 / 8);
                    distribute(x - 1, y + 1, error, 1 / 8);
                    distribute(x, y + 1, error, 1 / 8);
                    distribute(x + 1, y + 1, error, 1 / 8);
                    distribute(x, y + 2, error, 1 / 8);
                } else if (mode === 'floyd') {
                    distribute(x + 1, y, error, 7 / 16);
                    distribute(x - 1, y + 1, error, 3 / 16);
                    distribute(x, y + 1, error, 5 / 16);
                    distribute(x + 1, y + 1, error, 1 / 16);
                } else if (mode === 'jarvis') {
                    distribute(x + 1, y, error, 4 / 32);
                    distribute(x - 1, y + 1, error, 3 / 32);
                    distribute(x, y + 1, error, 5 / 32);
                    distribute(x + 1, y + 1, error, 3 / 32);
                    distribute(x + 2, y, error, 3 / 32);
                    distribute(x - 2, y + 1, error, 2 / 32);
                    distribute(x + 2, y + 1, error, 2 / 32);
                    distribute(x - 1, y + 2, error, 2 / 32);
                    distribute(x, y + 2, error, 2 / 32);
                    distribute(x + 1, y + 2, error, 1 / 32);
                    distribute(x + 2, y + 2, error, 1 / 32);
                } else if (mode === 'burkes') {
                    distribute(x + 1, y, error, 5 / 42);
                    distribute(x - 1, y + 1, error, 3 / 42);
                    distribute(x, y + 1, error, 5 / 42);
                    distribute(x + 1, y + 1, error, 3 / 42);
                    distribute(x + 2, y, error, 2 / 42);
                    distribute(x - 2, y + 1, error, 2 / 42);
                    distribute(x + 2, y + 1, error, 2 / 42);
                    distribute(x - 1, y + 2, error, 2 / 42);
                    distribute(x, y + 2, error, 2 / 42);
                    distribute(x + 1, y + 2, error, 1 / 42);
                } else if (mode === 'sierra') {
                    distribute(x + 1, y, error, 5 / 32);
                    distribute(x - 1, y + 1, error, 3 / 32);
                    distribute(x, y + 1, error, 4 / 32);
                    distribute(x + 1, y + 1, error, 3 / 32);
                    distribute(x + 2, y, error, 2 / 32);
                    distribute(x - 2, y + 1, error, 2 / 32);
                    distribute(x + 2, y + 1, error, 2 / 32);
                    distribute(x - 1, y + 2, error, 1 / 32);
                    distribute(x, y + 2, error, 1 / 32);
                    distribute(x + 1, y + 2, error, 1 / 32);
                } else if (mode === 'sierra-lite') {
                    distribute(x + 1, y, error, 2 / 8);
                    distribute(x - 1, y + 1, error, 1 / 8);
                    distribute(x + 1, y + 1, error, 2 / 8);
                    distribute(x + 2, y, error, 1 / 8);
                    distribute(x - 2, y + 1, error, 1 / 8);
                    distribute(x + 2, y + 1, error, 1 / 8);
                } else if (mode === 'text') {
                    // Generate ASCII art text lines from the image luminance
                    const chars = '@%#*+=-:. '.split('');
                    const charsStr = chars.join('');
                    const textLines = [];
                    const charWidth = 6; // approximate char width in dots
                    const charHeight = 12; // approximate char height in dots
                    const cols = Math.max(1, Math.floor(width / charWidth));
                    const rows = Math.max(1, Math.ceil(height / charHeight));
                    // Process in blocks
                    for (let r = 0; r < rows; r++) {
                        let line = '';
                        for (let c = 0; c < cols; c++) {
                            const sx = c * charWidth;
                            const sy = r * charHeight;
                            let sum = 0, count = 0;
                            for (let y = 0; y < charHeight && (sy + y) < height; y++) {
                                for (let x = 0; x < charWidth && (sx + x) < width; x++) {
                                    const li = (sy + y) * width + (sx + x);
                                    sum += lum[li];
                                    count++;
                                }
                            }
                            const avg = count > 0 ? sum / count : 0;
                            const ci = Math.round((avg / 255) * (chars.length - 1));
                            line += chars[ci];
                        }
                        textLines.push(line);
                    }
                    // Replace the canvas with text content for preview
                    state.image.textLines = textLines;
                    state.image.dataUrl = '';
                    return;
                    // Render the text lines in the image preview
                    const preview = $('img-canvas');
                    const placeholder = $('img-placeholder');
                    if (preview) {
                        preview.hidden = true;
                    }
                    if (placeholder) {
                        placeholder.hidden = false;
                        placeholder.textContent = '';
                        textLines.forEach((line, r) => {
                            const div = document.createElement('div');
                            div.textContent = line;
                            div.style.fontFamily = 'monospace';
                            div.style.fontSize = '11px';
                            div.style.lineHeight = '1.2';
                            placeholder.appendChild(div);
                        });
                    }
                    if ($('img-dims')) {
                        $('img-dims').textContent = width + ' × ' + height + ' dots → ASCII ' + cols + '×' + rows;
                    }
                    // Skip further dither processing
                    return;
                }
            }
        }
    }

    function redrawImage() {
        const source = state.image.source;
        if (!source) {
            renderImage();
            return;
        }
        const dots = C.PAPER_SIZES[state.settings.paperWidth].dots;
        const fit = $('img-fit') ? $('img-fit').value : 'width';
        const naturalWidth = source.naturalWidth || source.width;
        const naturalHeight = source.naturalHeight || source.height;
        if (!naturalWidth || !naturalHeight) return;

        let targetWidth = fit === 'half' ? Math.floor(dots / 2) : fit === 'original' ? Math.min(naturalWidth, dots) : dots;
        targetWidth = Math.max(1, Math.min(dots, targetWidth));
        const targetHeight = Math.max(1, Math.round(targetWidth * naturalHeight / naturalWidth));

        const temp = document.createElement('canvas');
        temp.width = targetWidth;
        temp.height = targetHeight;
        const tempCtx = temp.getContext('2d');
        tempCtx.fillStyle = '#ffffff';
        tempCtx.fillRect(0, 0, targetWidth, targetHeight);
        tempCtx.drawImage(source, 0, 0, targetWidth, targetHeight);

        const imageData = tempCtx.getImageData(0, 0, targetWidth, targetHeight);
        const pixels = imageData.data;
        const lum = new Float32Array(targetWidth * targetHeight);
        for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
            lum[i] = pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114;
        }
        applyDither(lum, targetWidth, targetHeight,
            $('img-dither') ? $('img-dither').value : 'floyd',
            $('img-thresh') ? $('img-thresh').value : 128);
        for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
            const value = lum[i] < 128 ? 0 : 255;
            pixels[p] = value;
            pixels[p + 1] = value;
            pixels[p + 2] = value;
            pixels[p + 3] = 255;
        }

        const output = document.createElement('canvas');
        output.width = targetWidth;
        output.height = targetHeight;
        output.getContext('2d').putImageData(imageData, 0, 0);
        state.image.canvas = output;
        try { state.image.dataUrl = output.toDataURL('image/png'); } catch (err) { state.image.dataUrl = ''; }
        renderImage();
    }

    async function handleImageFile(file) {
        if (!file) return;
        if (!/^image\//.test(file.type)) {
            toast('Choose a PNG, JPG or WebP image.', 'warn');
            return;
        }
        if (file.size > 12 * 1024 * 1024) {
            toast('That image is larger than 12 MB. Choose a smaller file.', 'warn');
            return;
        }
        const url = URL.createObjectURL(file);
        try {
            state.image.source = await loadImageSource(url);
            state.image.name = file.name || 'image';
            if ($('img-filename')) {
                $('img-filename').innerHTML = '<b></b>';
                $('img-filename').firstChild.textContent = file.name || 'image';
                $('img-filename').appendChild(document.createTextNode(' — ' + Math.round(file.size / 1024) + ' KB'));
            }
            redrawImage();
            toast('Image converted to a 1-bit thermal bitmap.', 'ok');
        } catch (err) {
            toast(err.message || 'Could not load the image.', 'err');
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    function renderImage() {
        const canvas = state.image.canvas;
        const preview = $('img-canvas');
        const placeholder = $('img-placeholder');
        if (preview) {
            if (canvas) {
                paintCanvas(preview, canvas, 'min(100%, 360px)');
                preview.hidden = false;
            } else {
                preview.hidden = true;
            }
        }
        if (placeholder) placeholder.hidden = !!canvas;
        if ($('img-dims')) {
            $('img-dims').textContent = canvas ? canvas.width + ' × ' + canvas.height + ' dots' : '0 × 0';
        }
        if ($('img-width-label')) $('img-width-label').textContent = C.PAPER_SIZES[state.settings.paperWidth].dots;
    }

    function currentUpiUri() {
        return C.buildUpiUri({
            upi: state.code.upiId,
            name: state.code.upiName,
            amount: Number(state.code.upiAmount) || 0,
            note: state.code.upiNote
        });
    }

    function currentCodeData() {
        if (!state.code) return '';
        if (state.code.type === 'upi') return currentUpiUri();
        return String(state.code.content || '').trim();
    }

    function codeTitle() {
        if (!state.code) return '';
        if (state.code.title) return state.code.title;
        return state.code.type === 'upi' ? 'SCAN TO PAY' : (state.code.type === 'barcode' ? 'BARCODE' : 'QR CODE');
    }

    function barcodeSanitized(data) {
        let changed = false;
        const clean = Array.from(String(data)).map((ch) => {
            if (ch >= ' ' && ch <= '~') return ch;
            changed = true;
            return '?';
        }).join('');
        return { clean: clean, changed: changed };
    }

    function renderCode() {
        if (!state.code) return;
        const type = state.code.type;
        $$('[data-code-type]').forEach((btn) => {
            btn.setAttribute('aria-pressed', btn.dataset.codeType === type ? 'true' : 'false');
        });
        if ($('code-fields-direct')) $('code-fields-direct').hidden = type === 'upi';
        if ($('code-fields-upi')) $('code-fields-upi').hidden = type !== 'upi';
        if ($('upi-uri')) $('upi-uri').textContent = type === 'upi' ? (currentUpiUri() || 'Enter a UPI ID to build the payment link.') : '';
        if ($('bc-preview-title')) $('bc-preview-title').textContent = codeTitle();

        const data = currentCodeData();
        const canvas = $('bc-canvas');
        const note = $('bc-note');
        if (!data) {
            if (canvas) canvas.hidden = true;
            if (note) note.textContent = type === 'upi'
                ? 'Add a UPI ID and amount to generate a payment QR.'
                : 'Enter content above to generate a code.';
            return;
        }
        try {
            if (type === 'barcode') {
                const sanitized = barcodeSanitized(data);
                if (barcodeTooWide(sanitized.clean, state.settings.paperWidth)) {
                    if (canvas) canvas.hidden = true;
                    if (note) note.textContent = 'This barcode is too wide for ' + state.settings.paperWidth + ' mm paper. Shorten the content or switch to 80 mm.';
                    return;
                }
                const barcode = globalThis.buildCode128(sanitized.clean);
                const modulePx = Math.max(2, Math.min(3, Math.floor(576 / (barcode.width + 20))));
                paintCanvas(canvas, drawBarcodeCanvas(sanitized.clean, { modulePx: modulePx }), 'auto');
                if (note) {
                    note.textContent = sanitized.changed
                        ? 'CODE128 supports printable ASCII only. Unsupported characters appear as “?”, exactly as printed.'
                        : 'Standards-compliant CODE128B. Bars are printed as a raster so they stay sharp.';
                }
            } else {
                paintCanvas(canvas, drawQRCanvas(data, { modulePx: 4 }), 'auto');
                if (note) {
                    note.textContent = type === 'upi'
                        ? 'This QR encodes a UPI deep link. Scan with any UPI app before printing a batch.'
                        : 'Standards-compliant QR code. Printed using your printer’s built-in QR command by default.';
                }
            }
        } catch (err) {
            if (canvas) canvas.hidden = true;
            if (note) note.textContent = 'Could not build this code: ' + (err.message || err);
        }
    }

    function renderItems() {
        const wrap = $('rcpt-items');
        if (!wrap || !state.receipt) return;
        wrap.innerHTML = '';
        state.receipt.items.forEach((item) => {
            const row = document.createElement('div');
            row.className = 'item-row';
            row.dataset.id = item.id;
            row.innerHTML =
                '<input class="input i-name" aria-label="Item name" value="' + escapeHtml(item.name) + '" placeholder="Item name">' +
                '<input class="input i-qty" aria-label="Quantity" type="number" min="0" step="0.001" inputmode="decimal" value="' + escapeHtml(item.qty) + '">' +
                '<input class="input i-rate" aria-label="Rate" type="number" min="0" step="0.01" inputmode="decimal" value="' + escapeHtml(item.rate) + '">' +
                '<span class="amount i-amt">' + escapeHtml(C.money((Number(item.qty) || 0) * (Number(item.rate) || 0))) + '</span>' +
                '<button type="button" class="i-del" data-del-item aria-label="Remove item"><svg><use href="#i-trash"/></svg></button>';
            wrap.appendChild(row);
        });
        if (!state.receipt.items.length) {
            const empty = document.createElement('div');
            empty.className = 'hint';
            empty.style.padding = '10px 2px';
            empty.textContent = 'No items yet. Add an item, or print a receipt with just a total.';
            wrap.appendChild(empty);
        }
    }

    function renderTemplates() {
        const wrap = $('templates-list');
        if (!wrap) return;
        if (!state.templates.length) {
            wrap.innerHTML = '<div class="empty"><svg><use href="#i-folder"/></svg><div>No saved templates yet.</div>' +
                '<p style="margin-top:8px"><button type="button" class="btn btn-soft btn-sm" data-goto="view-receipt">Build a receipt</button></p></div>';
            return;
        }
        wrap.innerHTML = '';
        state.templates.forEach((record) => {
            const data = record.data || {};
            const count = Array.isArray(data.items) ? data.items.length : 0;
            const total = C.receiptTotals(data).total;
            const card = document.createElement('div');
            card.className = 'list-card';
            card.innerHTML =
                '<div class="meta"><h4>' + escapeHtml(record.name) + '</h4>' +
                '<div class="sub">' + escapeHtml(data.store || 'Receipt') + ' · ' + count + ' item' + (count === 1 ? '' : 's') +
                ' · Rs.' + total.toFixed(2) + (data.invoice ? ' · ' + escapeHtml(data.invoice) : '') + '</div>' +
                '<time>' + escapeHtml(fmtDateTime(record.createdAt)) + '</time></div>' +
                '<div class="actions">' +
                '<button type="button" class="btn btn-primary btn-sm" data-tpl-action="load" data-id="' + record.id + '"><svg><use href="#i-upload"/></svg>Load</button>' +
                '<button type="button" class="btn btn-ghost btn-sm" data-tpl-action="rename" data-id="' + record.id + '"><svg><use href="#i-edit"/></svg>Rename</button>' +
                '<button type="button" class="btn btn-ghost btn-sm" data-tpl-action="delete" data-id="' + record.id + '"><svg><use href="#i-trash"/></svg>Delete</button>' +
                '</div>';
            wrap.appendChild(card);
        });
    }

    function formatBytes(bytes) {
        const value = Number(bytes) || 0;
        if (value < 1024) return value + ' B';
        return (value / 1024).toFixed(1) + ' KB';
    }

    function renderHistory() {
        const wrap = $('history-list');
        if (!wrap) return;
        if (!state.history.length) {
            wrap.innerHTML = '<div class="empty"><svg><use href="#i-clock"/></svg><div>No print jobs yet.</div>' +
                '<p style="margin-top:8px">Printed jobs appear here for one-tap reprinting.</p></div>';
            return;
        }
        const badgeFor = { receipt: 'ok', document: 'info', text: 'info', image: 'warn', code: 'info', test: 'ok' };
        wrap.innerHTML = '';
        state.history.forEach((entry) => {
            const card = document.createElement('div');
            card.className = 'list-card';
            card.innerHTML =
                '<div class="meta"><h4><span class="badge ' + (badgeFor[entry.kind] || 'info') + '" style="margin-right:7px">' +
                escapeHtml(kindLabel(entry.kind)) + '</span>' + escapeHtml(entry.title) + '</h4>' +
                '<div class="sub">' + escapeHtml(fmtDateTime(entry.ts)) + ' · ' + entry.paperWidth + ' mm · ' +
                formatBytes(entry.bytes) + '</div></div>' +
                '<div class="actions">' +
                '<button type="button" class="btn btn-primary btn-sm" data-hist-action="reprint" data-id="' + entry.id + '"><svg><use href="#i-refresh"/></svg>Reprint</button>' +
                '<button type="button" class="btn btn-ghost btn-sm" data-hist-action="delete" data-id="' + entry.id + '"><svg><use href="#i-trash"/></svg>Delete</button>' +
                '</div>';
            wrap.appendChild(card);
        });
    }

    function fillReceiptForm() {
        const data = state.receipt;
        if (!data) return;
        const pairs = [
            ['rcpt-store', data.store], ['rcpt-address', data.address], ['rcpt-phone', data.phone],
            ['rcpt-gstin', data.gstin], ['rcpt-invoice', data.invoice], ['rcpt-customer', data.customer],
            ['rcpt-date', data.date], ['rcpt-gst', data.gstRate || ''], ['rcpt-cash', data.cash],
            ['rcpt-upi', data.upi], ['rcpt-footer', data.footer]
        ];
        pairs.forEach(([id, value]) => { if ($(id)) $(id).value = value == null ? '' : value; });
        if ($('rcpt-inclusive')) $('rcpt-inclusive').checked = !!data.gstInclusive;
        renderItems();
    }

    function fillDocForm() {
        const data = state.doc;
        if (!data) return;
        const pairs = [
            ['doc-org', data.org], ['doc-title', data.title], ['doc-ref', data.ref],
            ['doc-author', data.author], ['doc-date', data.date], ['doc-body', data.body]
        ];
        pairs.forEach(([id, value]) => { if ($(id)) $(id).value = value == null ? '' : value; });
    }

    function fillTextForm() {
        const data = state.text;
        if (!data) return;
        if ($('raw-text')) $('raw-text').value = data.text || '';
        if ($('txt-align')) $('txt-align').value = data.align || 'left';
        if ($('txt-size')) $('txt-size').value = data.size || 'normal';
        if ($('txt-feed')) $('txt-feed').value = data.feed == null ? 3 : data.feed;
        if ($('txt-cut')) $('txt-cut').checked = data.cut !== false;
        if ($('txt-count')) $('txt-count').textContent = String((data.text || '').length);
    }

    function fillCodeForm() {
        const data = state.code;
        if (!data) return;
        if ($('bc-content')) $('bc-content').value = data.content || '';
        if ($('bc-title')) $('bc-title').value = data.title || '';
        if ($('upi-id')) $('upi-id').value = data.upiId || '';
        if ($('upi-name')) $('upi-name').value = data.upiName || '';
        if ($('upi-amount')) $('upi-amount').value = data.upiAmount || '';
        if ($('upi-note')) $('upi-note').value = data.upiNote || '';
    }

    function fillAllForms() {
        fillReceiptForm();
        fillDocForm();
        fillTextForm();
        fillCodeForm();
        if ($('set-theme')) $('set-theme').value = state.settings.theme;
        if ($('set-paper')) $('set-paper').value = String(state.settings.paperWidth);
        if ($('set-haptics')) $('set-haptics').checked = state.settings.haptics;
        if ($('code-page')) $('code-page').value = state.settings.codePage;
        if ($('qr-mode')) $('qr-mode').value = state.settings.qrMode;
    }
