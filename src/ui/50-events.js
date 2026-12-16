    /* =========================================================
       Navigation, commands, and event wiring
       ========================================================= */

    const VIEW_TITLES = {
        'view-dashboard': 'Dashboard',
        'view-receipt': 'Quick receipt',
        'view-document': 'Print document',
        'view-text': 'Print text',
        'view-image': 'Print image',
        'view-code': 'QR & barcode',
        'view-templates': 'Saved templates',
        'view-printer': 'Printer setup',
        'view-history': 'Print history',
        'view-settings': 'Settings'
    };

    function closeMenu() {
        const menu = $('menu');
        const btn = $('btn-menu');
        if (menu) menu.hidden = true;
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    function navigate(viewId, opts) {
        const view = $(viewId);
        if (!view || !view.classList.contains('view')) return;
        $$('.view').forEach((candidate) => candidate.classList.toggle('active', candidate === view));
        $$('.nav-btn[data-view]').forEach((btn) => {
            if (btn.dataset.view === viewId) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        });
        closeMenu();
        const sheet = $('sheet');
        if (sheet && sheet.open) sheet.close();
        if (!opts || !opts.skipHash) {
            try {
                history.replaceState(null, '', '#' + viewId.replace(/^view-/, ''));
            } catch (err) { /* file:// may restrict this */ }
        }
        if ($('main')) $('main').scrollTop = 0;
        const title = VIEW_TITLES[viewId] || 'ThermoPrint';
        document.title = title + ' · ThermoPrint';
        if (!opts || opts.focus !== false) {
            const heading = view.querySelector('h2');
            if (heading) {
                try { heading.focus({ preventScroll: true }); } catch (err) { heading.focus(); }
            }
        }
        if (viewId === 'view-templates') renderTemplates();
        if (viewId === 'view-history') renderHistory();
        if (viewId === 'view-code') renderCode();
        refreshStats();
    }

    function handleCommand(command) {
        switch (command) {
            case 'toggle-theme': toggleTheme(); break;
            case 'install': installApp(); break;
            case 'about': aboutFlow(); break;
            case 'more': {
                const sheet = $('sheet');
                if (sheet) sheet.showModal();
                break;
            }
            case 'receipt-print': printReceipt(); break;
            case 'receipt-reset': resetReceiptFlow(); break;
            case 'receipt-save': saveTemplateFlow(); break;
            case 'receipt-export': exportReceiptHtml(); break;
            case 'document-print': printDocument(); break;
            case 'text-print': printText(); break;
            case 'image-print': printImage(); break;
            case 'code-print': printCode(); break;
            case 'item-add': addItem(); break;
            case 'browser-print': browserPrintFlow(state.pending ? state.pending.desc : receiptDescriptor()); break;
            case 'binary-download': downloadPendingJob(); break;
            case 'goto-printer-close': {
                const dialog = $('unconnected-dialog');
                if (dialog && dialog.open) dialog.close();
                navigate('view-printer');
                break;
            }
            case 'bt-connect': connectBLE(); break;
            case 'usb-connect': connectUSB(); break;
            case 'serial-connect': connectSerial(); break;
            case 'disconnect': disconnectPrinter(false); break;
            case 'test-print': printTestPage(); break;
            case 'status-read': readPrinterStatus(); break;
            case 'templates-refresh':
                loadTemplates().then(() => toast('Templates refreshed', 'info'));
                break;
            case 'history-refresh':
                loadHistory().then(() => toast('History refreshed', 'info'));
                break;
            case 'history-clear': clearHistoryFlow(); break;
            case 'settings-export': exportSettings(); break;
            case 'settings-import': {
                const input = $('settings-file');
                if (input) input.click();
                break;
            }
            case 'data-clear': clearDataFlow(); break;
            case 'profile-clear': clearProfileFlow(); break;
            default: break;
        }
    }

    function handleClick(event) {
        const target = event.target;
        if (!target || !target.closest) return;

        const commandEl = target.closest('[data-cmd]');
        if (commandEl) {
            closeMenu();
            handleCommand(commandEl.dataset.cmd);
            return;
        }

        const gotoEl = target.closest('[data-goto]');
        if (gotoEl) {
            navigate(gotoEl.dataset.goto);
            return;
        }

        const viewEl = target.closest('[data-view]');
        if (viewEl) {
            navigate(viewEl.dataset.view);
            return;
        }

        const paperEl = target.closest('[data-paper]');
        if (paperEl) {
            setPaperWidth(paperEl.dataset.paper);
            return;
        }

        const codeTypeEl = target.closest('[data-code-type]');
        if (codeTypeEl) {
            readCodeForm();
            state.code.type = codeTypeEl.dataset.codeType;
            renderCode();
            persistSoon();
            return;
        }

        const templateEl = target.closest('[data-tpl-action]');
        if (templateEl) {
            const id = templateEl.dataset.id;
            if (templateEl.dataset.tplAction === 'load') loadTemplateFlow(id);
            else if (templateEl.dataset.tplAction === 'rename') renameTemplateFlow(id);
            else if (templateEl.dataset.tplAction === 'delete') deleteTemplateFlow(id);
            return;
        }

        const historyEl = target.closest('[data-hist-action]');
        if (historyEl) {
            const id = historyEl.dataset.id;
            if (historyEl.dataset.histAction === 'reprint') reprintHistory(id);
            else if (historyEl.dataset.histAction === 'delete') deleteHistoryEntry(id);
            return;
        }

        const closeEl = target.closest('[data-close]');
        if (closeEl) {
            const dialog = closeEl.closest('dialog');
            if (dialog) dialog.close();
            return;
        }

        const deleteItem = target.closest('[data-del-item]');
        if (deleteItem) {
            removeItem(deleteItem.closest('.item-row'));
        }
    }

    function bindReceiptEvents() {
        ['rcpt-store', 'rcpt-address', 'rcpt-phone', 'rcpt-gstin', 'rcpt-invoice',
            'rcpt-customer', 'rcpt-date', 'rcpt-gst', 'rcpt-cash', 'rcpt-upi', 'rcpt-footer', 'rcpt-inclusive'
        ].forEach((id) => {
            const el = $(id);
            if (!el) return;
            const handler = () => {
                readReceiptForm();
                renderReceipt();
                persistSoon();
            };
            el.addEventListener('input', handler);
            el.addEventListener('change', handler);
        });

        const items = $('rcpt-items');
        if (items) {
            items.addEventListener('input', (event) => {
                if (!event.target.closest('.item-row')) return;
                readReceiptForm();
                refreshAmounts();
                renderReceipt();
                persistSoon();
            });
            items.addEventListener('click', (event) => {
                const button = event.target.closest('[data-del-item]');
                if (!button) return;
                removeItem(button.closest('.item-row'));
            });
        }
    }

    function bindDocumentEvents() {
        ['doc-org', 'doc-title', 'doc-ref', 'doc-author', 'doc-date', 'doc-body'].forEach((id) => {
            const el = $(id);
            if (!el) return;
            const handler = () => {
                readDocForm();
                renderDocument();
                persistSoon();
            };
            el.addEventListener('input', handler);
            el.addEventListener('change', handler);
        });
    }

    function bindTextEvents() {
        ['raw-text', 'txt-align', 'txt-size', 'txt-feed', 'txt-cut'].forEach((id) => {
            const el = $(id);
            if (!el) return;
            const handler = () => {
                readTextForm();
                renderText();
                persistSoon();
            };
            el.addEventListener('input', handler);
            el.addEventListener('change', handler);
        });
    }

    function bindCodeEvents() {
        ['bc-content', 'bc-title', 'upi-id', 'upi-name', 'upi-amount', 'upi-note'].forEach((id) => {
            const el = $(id);
            if (!el) return;
            const handler = () => {
                readCodeForm();
                renderCode();
                persistSoon();
            };
            el.addEventListener('input', handler);
            el.addEventListener('change', handler);
        });
    }

    function bindImageEvents() {
        const file = $('img-file');
        if (file) {
            file.addEventListener('change', () => {
                handleImageFile(file.files && file.files[0]);
                file.value = '';
            });
        }
        const threshold = $('img-thresh');
        if (threshold) {
            threshold.addEventListener('input', () => {
                if ($('img-thresh-out')) $('img-thresh-out').value = threshold.value;
                if (state.image.source) redrawImage();
            });
        }
        ['img-fit', 'img-dither'].forEach((id) => {
            const el = $(id);
            if (el) el.addEventListener('change', () => { if (state.image.source) redrawImage(); });
        });
    }

    function bindSettingsEvents() {
        if ($('set-theme')) $('set-theme').addEventListener('change', (event) => setThemeMode(event.target.value));
        if ($('set-paper')) $('set-paper').addEventListener('change', (event) => setPaperWidth(event.target.value));
        if ($('set-haptics')) $('set-haptics').addEventListener('change', (event) => setHaptics(event.target.checked));
        if ($('code-page')) $('code-page').addEventListener('change', (event) => setCodePage(event.target.value));
        if ($('qr-mode')) $('qr-mode').addEventListener('change', (event) => setQrMode(event.target.value));

        const settingsFile = $('settings-file');
        if (settingsFile) {
            settingsFile.addEventListener('change', () => {
                importSettingsFile(settingsFile.files && settingsFile.files[0]);
                settingsFile.value = '';
            });
        }
    }

    function bindEvents() {
        document.addEventListener('click', (event) => {
            if (!event.target.closest || !event.target.closest('.menu-wrap')) closeMenu();
            handleClick(event);
        });

        const menuBtn = $('btn-menu');
        if (menuBtn) {
            menuBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                const menu = $('menu');
                if (!menu) return;
                const open = menu.hidden;
                menu.hidden = !open;
                menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            });
        }

        ['modal', 'unconnected-dialog', 'sheet'].forEach((id) => {
            const dialog = $(id);
            if (!dialog) return;
            dialog.addEventListener('click', (event) => {
                if (event.target === dialog) dialog.close();
            });
        });

        const cancelBtn = $('job-cancel');
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                if (!state.busy) return;
                state.cancel = true;
                if ($('job-sub')) $('job-sub').textContent = 'Cancelling…';
            });
        }

        bindReceiptEvents();
        bindDocumentEvents();
        bindTextEvents();
        bindCodeEvents();
        bindImageEvents();
        bindSettingsEvents();

        const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
        if (media) {
            const handler = () => { if (state.settings.theme === 'system') applyTheme(); };
            if (media.addEventListener) media.addEventListener('change', handler);
            else if (media.addListener) media.addListener(handler);
        }

        window.addEventListener('hashchange', () => {
            const id = 'view-' + String(location.hash || '').replace(/^#/, '');
            if ($(id)) navigate(id, { skipHash: true });
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') closeMenu();
        });

        window.addEventListener('beforeinstallprompt', (event) => {
            event.preventDefault();
            state.installPrompt = event;
            if ($('btn-install')) $('btn-install').hidden = false;
            if ($('menu-install')) $('menu-install').hidden = false;
        });

        window.addEventListener('appinstalled', () => {
            state.installPrompt = null;
            if ($('btn-install')) $('btn-install').hidden = true;
            if ($('menu-install')) $('menu-install').hidden = true;
            toast('ThermoPrint installed', 'ok');
        });

        window.addEventListener('pagehide', () => {
            if (!state.receipt) return;
            try {
                localStorage.setItem(DRAFT_KEY, JSON.stringify({
                    receipt: state.receipt,
                    doc: state.doc,
                    text: state.text,
                    code: state.code
                }));
            } catch (err) { /* ignore */ }
        });
    }

    /* -----------------
       Table editor
       ----------------- */

    function renderTableEditor() {
        const rows = Number($('table-rows')?.value || 3);
        const cols = Number($('table-cols')?.value || 3);
        const template = $('table-template')?.value || 'basic';
        const headerAlign = $('table-header-align')?.value || 'left';
        const editor = $('table-editor');
        if (!editor) return;
        editor.innerHTML = '';
        // Add row/column control buttons
        const controls = document.createElement('div');
        controls.style.display = 'flex';
        controls.style.justifyContent = 'space-between';
        controls.style.alignItems = 'center';
        controls.style.marginBottom = '8px';
        const addRowBtn = document.createElement('button');
        addRowBtn.type = 'button';
        addRowBtn.className = 'btn btn-ghost';
        addRowBtn.style.padding = '4px 8px';
        addRowBtn.innerHTML = '+';
        addRowBtn.addEventListener('click', () => {
            const newRows = Math.min(rows + 1, 50);
            $('table-rows').value = newRows;
            renderTableEditor();
            renderTablePreview();
        });
        const addColBtn = document.createElement('button');
        addColBtn.type = 'button';
        addColBtn.className = 'btn btn-ghost';
        addColBtn.style.padding = '4px 8px';
        addColBtn.innerHTML = '+';
        addColBtn.addEventListener('click', () => {
            const newCols = Math.min(cols + 1, 20);
            $('table-cols').value = newCols;
            renderTableEditor();
            renderTablePreview();
        });
        controls.appendChild(addRowBtn);
        controls.appendChild(addColBtn);
        editor.appendChild(controls);
        // Build the table
        const table = document.createElement('table');
        table.style.borderCollapse = 'collapse';
        table.style.width = '100%';
        table.style.tableLayout = 'fixed';
        // Add header row with column numbers
        const headerTr = document.createElement('tr');
        headerTr.style.height = '25px';
        // Header alignment class
        const alignClass = {left: 'text-start', center: 'text-center', right: 'text-end'}[headerAlign] || 'text-start';
        const headerTd = document.createElement('td');
        headerTd.style.border = '1px solid var(--border)';
        headerTd.style.padding = '4px';
        headerTd.style.fontFamily = 'var(--mono)';
        headerTd.style.fontSize = '10px';
        headerTd.style.color = 'var(--muted)';
        headerTd.style.fontWeight = 'bold';
        headerTd.style.width = '30px';
        headerTd.style.textAlign = headerAlign;
        headerTd.className = alignClass;
        headerTd.textContent = '#';
        headerTr.appendChild(headerTd);
        // Template-specific column headers
        const templateHeaders = {invoice: ['Item', 'Qty', 'Price', 'Total'], schedule: ['Task', 'Start', 'End', 'Status'], checklist: ['Task', 'Done'], meeting: ['Topic', 'Owner', 'Action']};
        const tHeader = templateHeaders[template] || ['Col 1', 'Col 2', 'Col 3'];
        for (let c = 0; c < cols; c++) {
            const th = document.createElement('td');
            th.style.border = '1px solid var(--border)';
            th.style.padding = '4px';
            th.style.fontFamily = 'var(--mono)';
            th.style.fontSize = '10px';
            th.style.color = 'var(--muted)';
            th.style.fontWeight = 'bold';
            th.style.textAlign = headerAlign;
            th.style.width = '30px';
            th.textContent = c < tHeader.length ? tHeader[c] : String.fromCharCode(65 + c) || String(c);
            headerTr.appendChild(th);
        }
        table.appendChild(headerTr);
        for (let r = 0; r < rows; r++) {
            const tr = document.createElement('tr');
            tr.style.height = '30px';
            // Row number cell
            const rowNumTd = document.createElement('td');
            rowNumTd.style.border = '1px solid var(--border)';
            rowNumTd.style.padding = '4px';
            rowNumTd.style.fontFamily = 'var(--mono)';
            rowNumTd.style.fontSize = '10px';
            rowNumTd.style.color = 'var(--muted)';
            rowNumTd.style.fontWeight = 'bold';
            rowNumTd.style.textAlign = 'center';
            rowNumTd.style.width = '30px';
            rowNumTd.textContent = String(r + 1);
            tr.appendChild(rowNumTd);
            for (let c = 0; c < cols; c++) {
                const td = document.createElement('td');
                td.style.border = '1px solid var(--border)';
                td.style.padding = '4px';
                td.style.wordBreak = 'break-word';
                td.style.fontFamily = 'var(--mono)';
                td.style.fontSize = '11px';
                td.dataset.r = r;
                td.dataset.c = c;
                const inp = document.createElement('input');
                inp.type = 'text';
                inp.className = 'input';
                inp.style.width = '100%';
                inp.style.boxSizing = 'border-box';
                td.appendChild(inp);
                tr.appendChild(td);
            }
            table.appendChild(tr);
        }
        editor.appendChild(table);
        // Set initial focus on first cell
        const firstInp = editor.querySelector('input');
        if (firstInp) firstInp.focus();
        // Save cell data
        const cells = {};
        editor.querySelectorAll('td').forEach((td) => {
            cells[`${td.dataset.r}-${td.dataset.c}`] = { element: td, input: td.querySelector('input') };
        });
        // Store cells reference for later
        state.table.cells = cells;
        // Handle cell input
        editor.addEventListener('input', (e) => {
            const target = e.target;
            if (target.tagName === 'INPUT') {
                const key = `${target.parentElement.dataset.r}-${target.parentElement.dataset.c}`;
                if (state.table.cells[key]) {
                    state.table.cells[key].input.value = target.value;
                }
            }
        });
    }

    function renderTablePreview() {
        const rows = Number($('table-rows')?.value || 3);
        const cols = Number($('table-cols')?.value || 3);
        const align = $('table-align')?.value || 'left';
        const data = [];
        if (state.table && state.table.cells) {
            const maxR = Math.max(...Object.keys(state.table.cells).map(k => parseInt(k.split('-')[0]))) + 1 || rows;
            const maxC = Math.max(...Object.keys(state.table.cells).map(k => parseInt(k.split('-')[1])) + 1 || cols);
            for (let r = 0; r < rows; r++) {
                const row = [];
                for (let c = 0; c < cols; c++) {
                    const key = `${r}-${c}`;
                    row.push(state.table.cells[key] ? state.table.cells[key].input.value : '');
                }
                data.push(row);
            }
        } else {
            // Empty table with headers
            for (let r = 0; r < rows; r++) {
                data.push(Array(cols).fill(''));
            }
        }
        // Render as text lines
        const width = state.settings.paperWidth === 80 ? 42 : 32;
        const lines = buildTableLines(data, width, state.settings.codePage);
        const preview = $('table-paper');
        if (!preview) return;
        preview.innerHTML = '';
        lines.forEach((line, idx) => {
            const div = document.createElement('div');
            div.className = 'ln' + (line.bold ? ' b' : '');
            div.textContent = line.text || '';
            preview.appendChild(div);
        });
        // Also update the JSON textarea
        const jsonTextarea = $('#table-data-json');
        if (jsonTextarea) {
            jsonTextarea.value = JSON.stringify(data);
            jsonTextarea.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    function handleTablePrint() {
        const rows = Number($('table-rows')?.value || 3);
        const cols = Number($('table-cols')?.value || 3);
        // Collect cell data
        const data = [];
        if (state.table && state.table.cells) {
            const maxR = rows;
            const maxC = cols;
            for (let r = 0; r < maxR; r++) {
                const row = [];
                for (let c = 0; c < maxC; c++) {
                    const key = `${r}-${c}`;
                    row.push(state.table.cells[key] ? state.table.cells[key].input.value : '');
                }
                data.push(row);
            }
        } else {
            for (let r = 0; r < rows; r++) {
                data.push(Array(cols).fill(''));
            }
        }
        // Build lines and print
        const width = state.settings.paperWidth === 80 ? 42 : 32;
        const lines = buildTableLines(data, width, state.settings.codePage);
        const desc = {
            kind: 'table',
            title: 'Table',
            data: { rows, cols, align: $('table-align')?.value || 'left', cells: data }
        };
        // Use the existing submitJob / processJob path
        submitJob(desc, { history: true });
    }

    function bindTableEvents() {
        const rowsInp = $('table-rows');
        const colsInp = $('table-cols');
        if (rowsInp) {
            rowsInp.addEventListener('change', () => {
                renderTableEditor();
                renderTablePreview();
            });
        }
        if (colsInp) {
            colsInp.addEventListener('change', () => {
                renderTableEditor();
                renderTablePreview();
            });
        }
        // Print button
        const printBtn = $('[data-cmd="table-print"]');
        if (printBtn) {
            printBtn.addEventListener('click', handleTablePrint);
        }
    }

    function bindTableEventsOnce() {
        // Only bind once
        if (state.tableBound) return;
        bindTableEvents();
        state.tableBound = true;
    }
