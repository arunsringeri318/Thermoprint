/* ============================================================
   ThermoPrint v3 — UI state, helpers, preferences
   This file is the first part of one concatenated script.
   ============================================================ */

(function () {
    'use strict';

    const C = globalThis.ThermoCore;

    const $ = (id) => document.getElementById(id);
    const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));

    const SETTINGS_KEY = 'thermoprint.settings.v3';
    const DRAFT_KEY = 'thermoprint.drafts.v3';
    const HISTORY_LIMIT = 80;
    const HISTORY_FALLBACK = 'thermoprint.history.v3';
    const TEMPLATES_FALLBACK = 'thermoprint.templates.v3';

    const DEFAULT_STORE = {
        store: 'My Store',
        address: '',
        phone: '',
        gstin: '',
        upi: '',
        footer: 'Thank you for shopping with us!'
    };

    const DEFAULT_SETTINGS = {
        theme: 'system',
        paperWidth: 80,
        codePage: 'CP437',
        qrMode: 'native',
        haptics: true,
        store: DEFAULT_STORE
    };

    const DEFAULT_DOC = {
        org: 'My Company',
        title: 'MEMO',
        ref: '',
        author: '',
        date: C.todayISO(),
        body: 'This is a sample document.\n\nReplace this text with your own content. It wraps automatically at the paper width, and long words are split rather than cut off.'
    };

    const DEFAULT_TEXT = {
        text: 'Hello from ThermoPrint!\nThis text is sent to the printer exactly as shown.',
        align: 'left',
        size: 'normal',
        feed: 3,
        cut: true
    };

    const DEFAULT_CODE = {
        type: 'qr',
        content: 'https://example.com',
        title: 'SCAN ME',
        upiId: '',
        upiName: '',
        upiAmount: '',
        upiNote: ''
    };

    const state = {
        settings: null,
        receipt: null,
        doc: null,
        text: null,
        code: null,
        image: { source: null, canvas: null, dataUrl: '', name: '' },
        templates: [],
        history: [],
        db: null,
        dbFailed: false,
        busy: false,
        cancel: false,
        pending: null,
        installPrompt: null,
        saveTimer: 0,
        dbReady: false
    };

    const printer = {
        type: null,
        name: '',
        bleDevice: null,
        characteristic: null,
        notifyCharacteristic: null,
        usb: null,
        endpoint: null,
        interfaceNumber: 0,
        serial: null,
        writer: null
    };

    /* ---------------------------------------------------------
       Generic helpers
       --------------------------------------------------------- */

    function clone(value) {
        if (value == null) return value;
        if (typeof structuredClone === 'function') {
            try { return structuredClone(value); } catch (err) { /* fall through */ }
        }
        return JSON.parse(JSON.stringify(value));
    }

    function uid() {
        if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
        return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
    }

    function on(el, type, fn, opts) {
        if (el) el.addEventListener(type, fn, opts);
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    function fmtDateTime(ts) {
        if (!ts) return '';
        try {
            return new Intl.DateTimeFormat(undefined, {
                day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
            }).format(new Date(ts));
        } catch (err) {
            return new Date(ts).toLocaleString();
        }
    }

    function kindLabel(kind) {
        return {
            receipt: 'Receipt',
            document: 'Document',
            text: 'Text',
            image: 'Image',
            code: 'Code label',
            test: 'Test page'
        }[kind] || 'Job';
    }

    function pickStore(receipt) {
        return {
            store: receipt.store || '',
            address: receipt.address || '',
            phone: receipt.phone || '',
            gstin: receipt.gstin || '',
            upi: receipt.upi || '',
            footer: receipt.footer || ''
        };
    }

    function normalizeReceipt(input) {
        const out = Object.assign({}, input);
        out.items = Array.isArray(input && input.items) ? input.items.map((it) => ({
            id: it.id || uid(),
            name: String(it.name == null ? '' : it.name),
            qty: Number(it.qty) || 0,
            rate: Number(it.rate) || 0
        })) : [];
        if (out.cash == null) out.cash = '';
        return out;
    }

    function defaultReceipt() {
        const store = state.settings ? state.settings.store : DEFAULT_STORE;
        return Object.assign({}, store, {
            invoice: 'INV-0001',
            customer: '',
            date: C.todayISO(),
            gstRate: 0,
            gstInclusive: true,
            cash: '',
            items: [{ id: uid(), name: 'Sample item', qty: 1, rate: 100 }]
        });
    }

    /* ---------------------------------------------------------
       Toasts
       --------------------------------------------------------- */

    function toast(message, kind) {
        const host = $('toasts');
        if (!host) return;
        const tone = kind === 'error' ? 'err' : (kind || 'info');
        const icon = { ok: 'check-circle', err: 'alert', warn: 'alert', info: 'info' }[tone] || 'info';
        const el = document.createElement('div');
        el.className = 'toast ' + tone;
        el.innerHTML = '<svg aria-hidden="true"><use href="#i-' + icon + '"/></svg><span></span>';
        el.lastElementChild.textContent = String(message);
        host.appendChild(el);
        setTimeout(() => {
            el.classList.add('leave');
            setTimeout(() => el.remove(), 260);
        }, 4200);
    }

    /* ---------------------------------------------------------
       Dialogs
       --------------------------------------------------------- */

    function openModal(opts) {
        const dialog = $('modal');
        if (!dialog) return;
        $('modal-title').textContent = opts.title || '';
        const iconUse = $('modal-icon').querySelector('use');
        if (iconUse) iconUse.setAttribute('href', '#i-' + (opts.icon || 'info'));
        const body = $('modal-body');
        body.innerHTML = '';
        if (typeof opts.body === 'string') body.innerHTML = opts.body;
        else if (opts.body) body.appendChild(opts.body);

        const actions = $('modal-actions');
        actions.innerHTML = '';
        (opts.actions || []).forEach((action) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn ' + (action.class || 'btn-ghost');
            btn.textContent = action.label;
            btn.addEventListener('click', async () => {
                let keepOpen = false;
                try {
                    if (action.onClick) keepOpen = (await action.onClick()) === false;
                } catch (err) {
                    toast(err.message || 'Action failed', 'err');
                    keepOpen = true;
                }
                if (!keepOpen && dialog.open) dialog.close();
            });
            actions.appendChild(btn);
        });
        if (!dialog.open) dialog.showModal();
    }

    function askText(opts) {
        return new Promise((resolve) => {
            const dialog = $('modal');
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                dialog.removeEventListener('close', onClose);
                resolve(value);
            };
            const onClose = () => finish(null);

            const wrap = document.createElement('div');
            const label = document.createElement('label');
            label.className = 'field-label';
            label.textContent = opts.label || 'Name';
            label.style.display = 'block';
            label.style.marginBottom = '6px';
            const input = document.createElement('input');
            input.className = 'input';
            input.value = opts.value || '';
            input.placeholder = opts.placeholder || '';
            input.autocomplete = 'off';
            wrap.appendChild(label);
            wrap.appendChild(input);

            dialog.addEventListener('close', onClose);
            openModal({
                title: opts.title || 'Save',
                icon: opts.icon || 'bookmark',
                body: wrap,
                actions: [
                    { label: 'Cancel', onClick: () => finish(null) },
                    {
                        label: opts.confirmLabel || 'Save',
                        class: 'btn-primary',
                        onClick: () => {
                            const value = input.value.trim();
                            if (!value) {
                                input.focus();
                                toast('Please enter a name', 'warn');
                                return false;
                            }
                            finish(value);
                        }
                    }
                ]
            });
            setTimeout(() => { input.focus(); input.select(); }, 40);
        });
    }

    function confirmAction(opts) {
        return new Promise((resolve) => {
            const dialog = $('modal');
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                dialog.removeEventListener('close', onClose);
                resolve(value);
            };
            const onClose = () => finish(false);
            dialog.addEventListener('close', onClose);
            openModal({
                title: opts.title || 'Are you sure?',
                icon: opts.icon || 'alert',
                body: '<p>' + escapeHtml(opts.message || '') + '</p>',
                actions: [
                    { label: 'Cancel', onClick: () => finish(false) },
                    {
                        label: opts.confirmLabel || 'Confirm',
                        class: opts.danger === false ? 'btn-primary' : 'btn-danger',
                        onClick: () => finish(true)
                    }
                ]
            });
        });
    }

    /* ---------------------------------------------------------
       Preferences and drafts
       --------------------------------------------------------- */

    function loadSettings() {
        let raw = {};
        try { raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch (err) { raw = {}; }
        const merged = Object.assign({}, DEFAULT_SETTINGS, raw);
        merged.store = Object.assign({}, DEFAULT_STORE, raw.store || {});
        if (!C.PAPER_SIZES[merged.paperWidth]) merged.paperWidth = 80;
        merged.paperWidth = Number(merged.paperWidth) === 58 ? 58 : 80;
        if (['CP437', 'CP850', 'CP1252'].indexOf(merged.codePage) === -1) merged.codePage = 'CP437';
        if (merged.qrMode !== 'raster') merged.qrMode = 'native';
        if (['system', 'light', 'dark'].indexOf(merged.theme) === -1) merged.theme = 'system';
        merged.haptics = merged.haptics !== false;
        state.settings = merged;
    }

    function saveSettings() {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
        } catch (err) {
            /* Storage can be unavailable in private contexts. */
        }
    }

    function persistSoon() {
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(() => {
            try {
                localStorage.setItem(DRAFT_KEY, JSON.stringify({
                    receipt: state.receipt,
                    doc: state.doc,
                    text: state.text,
                    code: state.code
                }));
            } catch (err) { /* ignore quota errors */ }
            if (state.receipt) state.settings.store = pickStore(state.receipt);
            saveSettings();
        }, 350);
    }

    function loadDrafts() {
        let raw = {};
        try { raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') || {}; } catch (err) { raw = {}; }
        state.receipt = normalizeReceipt(Object.assign(defaultReceipt(), raw.receipt || {}));
        state.doc = Object.assign({}, DEFAULT_DOC, raw.doc || {});
        state.text = Object.assign({}, DEFAULT_TEXT, raw.text || {});
        state.code = Object.assign({}, DEFAULT_CODE, raw.code || {});
        if (['qr', 'barcode', 'upi'].indexOf(state.code.type) === -1) state.code.type = 'qr';
        if (['left', 'center', 'right'].indexOf(state.text.align) === -1) state.text.align = 'left';
        if (['normal', 'double-width', 'double-height', 'double'].indexOf(state.text.size) === -1) state.text.size = 'normal';
        state.settings.store = pickStore(state.receipt);
    }

    /* ---------------------------------------------------------
       Theme
       --------------------------------------------------------- */

    function prefersDark() {
        try { return window.matchMedia('(prefers-color-scheme: dark)').matches; } catch (err) { return false; }
    }

    function applyTheme() {
        const mode = state.settings.theme;
        const dark = mode === 'dark' || (mode === 'system' && prefersDark());
        document.documentElement.classList.toggle('dark', dark);
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', dark ? '#060b14' : '#0b0f14');
        const use = $('theme-icon') ? $('theme-icon').querySelector('use') : null;
        if (use) use.setAttribute('href', dark ? '#i-sun' : '#i-moon');
        const btn = $('btn-theme');
        if (btn) btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
        if ($('set-theme')) $('set-theme').value = mode;
    }
