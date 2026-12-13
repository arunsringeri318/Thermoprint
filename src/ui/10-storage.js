    /* =========================================================
       Local database: templates + history
       ========================================================= */

    function fallbackKeyFor(storeName) {
        return storeName === 'templates' ? TEMPLATES_FALLBACK : HISTORY_FALLBACK;
    }

    function readFallback(storeName) {
        try {
            const rows = JSON.parse(localStorage.getItem(fallbackKeyFor(storeName)) || '[]');
            return Array.isArray(rows) ? rows : [];
        } catch (err) {
            return [];
        }
    }

    function writeFallback(storeName, rows) {
        try {
            localStorage.setItem(fallbackKeyFor(storeName), JSON.stringify(rows));
        } catch (err) {
            toast('Local storage is full; older items were not saved.', 'warn');
        }
    }

    function openDatabase() {
        return new Promise((resolve, reject) => {
            if (!('indexedDB' in window)) {
                reject(new Error('IndexedDB unavailable'));
                return;
            }
            let request;
            try {
                request = indexedDB.open('ThermoPrintDB', 2);
            } catch (err) {
                reject(err);
                return;
            }
            request.onupgradeneeded = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('templates')) db.createObjectStore('templates', { keyPath: 'id' });
                if (!db.objectStoreNames.contains('history')) db.createObjectStore('history', { keyPath: 'id' });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('Could not open local database'));
            request.onblocked = () => reject(new Error('Local database is blocked by another tab'));
        });
    }

    async function initDatabase() {
        try {
            state.db = await openDatabase();
            state.dbReady = true;
        } catch (err) {
            state.db = null;
            state.dbFailed = true;
            const warning = $('db-warning');
            if (warning) warning.hidden = false;
        }
    }

    function idbResult(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('Database request failed'));
        });
    }

    async function dbGetAll(storeName) {
        if (!state.db) return readFallback(storeName);
        try {
            const tx = state.db.transaction(storeName, 'readonly');
            return await idbResult(tx.objectStore(storeName).getAll());
        } catch (err) {
            state.db = null;
            if ($('db-warning')) $('db-warning').hidden = false;
            return readFallback(storeName);
        }
    }

    async function dbPut(storeName, record) {
        if (state.db) {
            try {
                const tx = state.db.transaction(storeName, 'readwrite');
                await idbResult(tx.objectStore(storeName).put(record));
                return;
            } catch (err) {
                state.db = null;
                if ($('db-warning')) $('db-warning').hidden = false;
            }
        }
        const rows = readFallback(storeName);
        const index = rows.findIndex((row) => row.id === record.id);
        if (index >= 0) rows[index] = record;
        else rows.push(record);
        writeFallback(storeName, rows);
    }

    async function dbDelete(storeName, id) {
        if (state.db) {
            try {
                const tx = state.db.transaction(storeName, 'readwrite');
                await idbResult(tx.objectStore(storeName).delete(id));
                return;
            } catch (err) {
                state.db = null;
                if ($('db-warning')) $('db-warning').hidden = false;
            }
        }
        writeFallback(storeName, readFallback(storeName).filter((row) => row.id !== id));
    }

    async function dbClear(storeName) {
        if (state.db) {
            try {
                const tx = state.db.transaction(storeName, 'readwrite');
                await idbResult(tx.objectStore(storeName).clear());
            } catch (err) {
                state.db = null;
            }
        }
        try { localStorage.removeItem(fallbackKeyFor(storeName)); } catch (err) { /* ignore */ }
    }

    async function loadTemplates() {
        try {
            const rows = await dbGetAll('templates');
            state.templates = rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        } catch (err) {
            state.templates = [];
        }
        renderTemplates();
        refreshStats();
    }

    async function loadHistory() {
        try {
            const rows = await dbGetAll('history');
            state.history = rows.sort((a, b) => (b.ts || 0) - (a.ts || 0));
        } catch (err) {
            state.history = [];
        }
        if (state.history.length > HISTORY_LIMIT) {
            const extra = state.history.slice(HISTORY_LIMIT);
            state.history = state.history.slice(0, HISTORY_LIMIT);
            for (const entry of extra) {
                await dbDelete('history', entry.id);
            }
        }
        renderHistory();
        refreshStats();
    }

    async function addHistory(desc, bytes) {
        const entry = {
            id: uid(),
            ts: Date.now(),
            kind: desc.kind,
            title: desc.title || kindLabel(desc.kind),
            bytes: bytes ? bytes.length : 0,
            paperWidth: desc.paperWidth || state.settings.paperWidth,
            desc: clone(desc)
        };
        try {
            await dbPut('history', entry);
        } catch (err) {
            toast('Could not save this job to history.', 'warn');
        }
        await loadHistory();
    }

    async function saveTemplateRecord(name) {
        const record = {
            id: uid(),
            name: name,
            createdAt: Date.now(),
            data: clone(state.receipt)
        };
        await dbPut('templates', record);
        await loadTemplates();
        return record;
    }

    async function renameTemplateRecord(id, name) {
        const record = state.templates.find((row) => row.id === id);
        if (!record) return;
        record.name = name;
        await dbPut('templates', record);
        await loadTemplates();
    }

    async function deleteTemplateRecord(id) {
        await dbDelete('templates', id);
        await loadTemplates();
    }

    async function deleteHistoryRecord(id) {
        await dbDelete('history', id);
        await loadHistory();
    }

    async function clearAllHistory() {
        await dbClear('history');
        state.history = [];
        renderHistory();
        refreshStats();
    }

    async function clearAllTemplates() {
        await dbClear('templates');
        state.templates = [];
        renderTemplates();
        refreshStats();
    }
