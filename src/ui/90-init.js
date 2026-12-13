    /* =========================================================
       Boot
       ========================================================= */

    async function init() {
        loadSettings();
        loadDrafts();
        applyTheme();
        bindEvents();
        fillAllForms();

        if ($('img-thresh-out') && $('img-thresh')) $('img-thresh-out').value = $('img-thresh').value;
        if ($('btn-install')) $('btn-install').hidden = true;
        if ($('menu-install')) $('menu-install').hidden = true;

        syncPaperUi();
        renderAll();
        updateConnectionUi();

        await initDatabase();
        await loadTemplates();
        await loadHistory();

        const hashView = 'view-' + String(location.hash || '').replace(/^#/, '');
        const initial = VIEW_TITLES[hashView] ? hashView
            : (location.hash ? 'view-dashboard' : 'view-dashboard');
        navigate(initial, { skipHash: true, focus: false });

        if (navigator.storage && typeof navigator.storage.persist === 'function') {
            try { await navigator.storage.persist(); } catch (err) { /* optional */ }
        }

        globalThis.__THERMOPRINT_READY__ = true;
    }

    init().catch((err) => {
        toast('ThermoPrint could not start: ' + (err.message || err), 'err');
    });
})();
