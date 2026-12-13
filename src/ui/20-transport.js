    /* =========================================================
       Transports: Bluetooth LE, USB, Web Serial
       ========================================================= */

    const BLE_SERVICES = [
        '000018f0-0000-1000-8000-00805f9b34fb',
        '0000ff00-0000-1000-8000-00805f9b34fb',
        '0000ffe0-0000-1000-8000-00805f9b34fb',
        '49535343-fe7d-4ae5-8fa9-9fafd205e455',
        'e7810a71-73ae-499d-8c15-faa9aef0c3f2'
    ];

    const jobQueue = [];
    let queueRunning = false;
    let bleWriteChain = Promise.resolve();

    function resetPrinter() {
        printer.type = null;
        printer.name = '';
        printer.bleDevice = null;
        printer.characteristic = null;
        printer.notifyCharacteristic = null;
        printer.usb = null;
        printer.endpoint = null;
        printer.interfaceNumber = 0;
        printer.serial = null;
        printer.writer = null;
        bleWriteChain = Promise.resolve();
        updateConnectionUi();
    }

    function updateConnectionUi() {
        const connected = !!printer.type;
        const name = printer.name || 'Printer';
        const dot = $('hdr-dot');
        if (dot) dot.className = 'dot' + (connected ? ' is-ok' : '');
        if ($('hdr-status')) $('hdr-status').textContent = connected ? 'Connected · ' + name : 'Not connected';

        const badge = $('printer-badge');
        if (badge) {
            badge.textContent = connected ? name : 'Not connected';
            badge.className = 'badge' + (connected ? ' ok' : '');
        }
        const states = [
            ['bt-state', 'ble'],
            ['usb-state', 'usb'],
            ['serial-state', 'serial']
        ];
        states.forEach(([id, type]) => {
            const el = $(id);
            if (!el) return;
            const active = printer.type === type;
            el.textContent = active ? 'Connected' : (printer.type ? 'Off' : 'Off');
            el.className = 'badge conn-state' + (active ? ' ok' : '');
        });

        const note = $('printer-note');
        if (note) {
            note.textContent = connected
                ? 'Connected. Jobs stream in small chunks, with a download fallback if a transfer fails.'
                : 'No printer connected. Jobs can still be exported as a raw .bin ESC/POS file.';
        }
    }

    async function disconnectPrinter(silent) {
        const wasConnected = !!printer.type;
        try {
            if (printer.type === 'ble' && printer.bleDevice && printer.bleDevice.gatt) {
                try { printer.bleDevice.gatt.disconnect(); } catch (err) { /* ignore */ }
            } else if (printer.type === 'usb' && printer.usb) {
                try { await printer.usb.releaseInterface(printer.interfaceNumber); } catch (err) { /* ignore */ }
                try { await printer.usb.close(); } catch (err) { /* ignore */ }
            } else if (printer.type === 'serial') {
                try { if (printer.writer) printer.writer.releaseLock(); } catch (err) { /* ignore */ }
                try { if (printer.serial) await printer.serial.close(); } catch (err) { /* ignore */ }
            }
        } finally {
            resetPrinter();
            if (wasConnected && !silent) toast('Printer disconnected', 'info');
        }
    }

    async function findBleChannels(server) {
        const services = [];
        for (const uuid of BLE_SERVICES) {
            try { services.push(await server.getPrimaryService(uuid)); } catch (err) { /* not present */ }
        }
        if (!services.length) {
            try {
                const all = await server.getPrimaryServices();
                all.forEach((service) => services.push(service));
            } catch (err) { /* ignore */ }
        }

        let writeChar = null;
        let notifyChar = null;
        for (const service of services) {
            let characteristics = [];
            try { characteristics = await service.getCharacteristics(); } catch (err) { continue; }
            for (const characteristic of characteristics) {
                const props = characteristic.properties || {};
                if (!writeChar && (props.writeWithoutResponse || props.write)) writeChar = characteristic;
                if (!notifyChar && (props.notify || props.indicate)) notifyChar = characteristic;
            }
            if (writeChar && notifyChar) break;
        }
        if (!writeChar) throw new Error('No writable channel found. This device may not be a printer.');
        return { writeChar, notifyChar };
    }

    async function connectBLE() {
        if (!navigator.bluetooth) {
            toast('Bluetooth is blocked in this view. Open the app in Chrome using localhost or HTTPS; embedded previews do not expose Web Bluetooth.', 'err');
            return;
        }
        if (printer.type) await disconnectPrinter(true);
        try {
            const device = await navigator.bluetooth.requestDevice({
                acceptAllDevices: true,
                optionalServices: BLE_SERVICES
            });
            const server = await device.gatt.connect();
            const channels = await findBleChannels(server);
            printer.type = 'ble';
            printer.name = device.name || 'Bluetooth printer';
            printer.bleDevice = device;
            printer.characteristic = channels.writeChar;
            printer.notifyCharacteristic = channels.notifyChar;
            device.addEventListener('gattserverdisconnected', () => {
                if (printer.bleDevice === device) {
                    resetPrinter();
                    toast('Bluetooth printer disconnected', 'warn');
                }
            });
            updateConnectionUi();
            toast('Connected to ' + printer.name, 'ok');
        } catch (err) {
            if (err && (err.name === 'NotFoundError' || err.name === 'AbortError')) return;
            toast('Bluetooth connection failed: ' + (err.message || err), 'err');
        }
    }

    async function connectUSB() {
        if (!navigator.usb) {
            toast('WebUSB is not available here. Try desktop Chrome or Edge.', 'err');
            return;
        }
        if (printer.type) await disconnectPrinter(true);
        try {
            const device = await navigator.usb.requestDevice({ filters: [] });
            await device.open();
            if (!device.configuration) await device.selectConfiguration(1);

            let endpoint = null;
            let interfaceNumber = 0;
            const interfaces = device.configuration && device.configuration.interfaces
                ? device.configuration.interfaces : [];
            for (const iface of interfaces) {
                for (const alternate of iface.alternates) {
                    const found = alternate.endpoints.find((ep) => ep.direction === 'out' && ep.type === 'bulk');
                    if (found) {
                        endpoint = found;
                        interfaceNumber = iface.interfaceNumber;
                        break;
                    }
                }
                if (endpoint) break;
            }
            if (!endpoint) throw new Error('No USB OUT endpoint found');
            await device.claimInterface(interfaceNumber);

            printer.type = 'usb';
            printer.name = device.productName || 'USB printer';
            printer.usb = device;
            printer.endpoint = endpoint;
            printer.interfaceNumber = interfaceNumber;
            updateConnectionUi();
            toast('Connected to ' + printer.name, 'ok');
        } catch (err) {
            if (err && (err.name === 'NotFoundError' || err.name === 'AbortError')) return;
            toast('USB connection failed: ' + (err.message || err), 'err');
        }
    }

    async function connectSerial() {
        if (!navigator.serial) {
            toast('Web Serial is not available here. Try Chrome or Edge.', 'err');
            return;
        }
        if (printer.type) await disconnectPrinter(true);
        try {
            const port = await navigator.serial.requestPort();
            const baud = Number($('serial-baud') ? $('serial-baud').value : 9600) || 9600;
            await port.open({ baudRate: baud });
            printer.type = 'serial';
            printer.name = 'Serial printer · ' + baud;
            printer.serial = port;
            printer.writer = port.writable.getWriter();
            updateConnectionUi();
            toast('Serial port connected at ' + baud + ' baud', 'ok');
        } catch (err) {
            if (err && (err.name === 'NotFoundError' || err.name === 'AbortError')) return;
            toast('Serial connection failed: ' + (err.message || err), 'err');
        }
    }

    function showJobBar(title) {
        state.busy = true;
        const bar = $('job-bar');
        if (!bar) return;
        bar.hidden = false;
        $('job-title').textContent = title || 'Sending job…';
        $('job-sub').textContent = '0%';
        $('job-fill').style.width = '0%';
    }

    function setJobProgress(fraction, label) {
        const pct = Math.max(0, Math.min(1, Number(fraction) || 0));
        if ($('job-fill')) $('job-fill').style.width = (pct * 100).toFixed(1) + '%';
        if ($('job-sub')) $('job-sub').textContent = label || (Math.round(pct * 100) + '%');
    }

    function hideJobBar() {
        state.busy = false;
        const bar = $('job-bar');
        if (bar) bar.hidden = true;
    }

    async function writeBleChunk(chunk) {
        const characteristic = printer.characteristic;
        const props = characteristic.properties || {};
        const withoutResponse = props.writeWithoutResponse && typeof characteristic.writeValueWithoutResponse === 'function';
        bleWriteChain = bleWriteChain.catch(() => {}).then(() => (withoutResponse
            ? characteristic.writeValueWithoutResponse(chunk)
            : characteristic.writeValue(chunk)));
        return bleWriteChain;
    }

    async function sendBLE(bytes, onProgress) {
        const chunkSize = 20;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            if (state.cancel) return false;
            const chunk = bytes.slice(offset, offset + chunkSize);
            await writeBleChunk(chunk);
            onProgress(Math.min(1, (offset + chunk.length) / bytes.length));
            if (offset + chunkSize < bytes.length) await sleep(12);
        }
        return true;
    }

    async function sendUSB(bytes, onProgress) {
        const chunkSize = 64;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            if (state.cancel) return false;
            const chunk = bytes.slice(offset, offset + chunkSize);
            await printer.usb.transferOut(printer.endpoint.endpointNumber, chunk);
            onProgress(Math.min(1, (offset + chunk.length) / bytes.length));
            if (offset + chunkSize < bytes.length) await sleep(4);
        }
        return true;
    }

    async function sendSerial(bytes, onProgress) {
        const chunkSize = 128;
        for (let offset = 0; offset < bytes.length; offset += chunkSize) {
            if (state.cancel) return false;
            const chunk = bytes.slice(offset, offset + chunkSize);
            await printer.writer.write(chunk);
            onProgress(Math.min(1, (offset + chunk.length) / bytes.length));
            if (offset + chunkSize < bytes.length) await sleep(6);
        }
        return true;
    }

    async function sendJob(bytes, title) {
        showJobBar(title || 'Sending job…');
        setJobProgress(0);
        state.cancel = false;
        try {
            const progress = (fraction) => setJobProgress(fraction);
            let ok = false;
            if (printer.type === 'ble') ok = await sendBLE(bytes, progress);
            else if (printer.type === 'usb') ok = await sendUSB(bytes, progress);
            else if (printer.type === 'serial') ok = await sendSerial(bytes, progress);

            if (ok && !state.cancel) {
                setJobProgress(1, 'Done');
                return true;
            }
            if (state.cancel) toast('Print cancelled', 'warn');
            else toast('The printer did not accept the whole job. Try the .bin export.', 'err');
            return false;
        } catch (err) {
            toast('Print failed: ' + (err.message || err), 'err');
            if (printer.type && (err.name === 'NetworkError' || err.name === 'NotFoundError')) {
                resetPrinter();
                toast('The printer connection dropped. Reconnect and retry.', 'warn');
            }
            return false;
        } finally {
            hideJobBar();
        }
    }

    async function processJob(desc, opts) {
        let bytes;
        try {
            bytes = await buildPayload(desc);
        } catch (err) {
            toast('Could not prepare “' + (desc.title || 'job') + '”: ' + (err.message || err), 'err');
            return;
        }

        if (!printer.type) {
            state.pending = { desc: desc, bytes: bytes };
            if ($('unconnected-job')) $('unconnected-job').textContent = desc.title || 'Print';
            const dialog = $('unconnected-dialog');
            if (dialog && !dialog.open) dialog.showModal();
            return;
        }

        const ok = await sendJob(bytes, desc.title || 'Sending job…');
        if (ok) {
            await addHistory(desc, bytes);
            if (state.settings.haptics && navigator.vibrate) {
                try { navigator.vibrate(35); } catch (err) { /* ignore */ }
            }
            toast((opts && opts.history ? 'Reprinted “' : 'Printed “') + (desc.title || 'job') + '”', 'ok');
        }
    }

    async function runQueue() {
        if (queueRunning) return;
        queueRunning = true;
        try {
            while (jobQueue.length) {
                const item = jobQueue.shift();
                await processJob(item.desc, item.opts);
            }
        } finally {
            queueRunning = false;
        }
    }

    function submitJob(desc, opts) {
        if (!desc) return;
        if (state.pending) {
            state.pending = null;
            const dialog = $('unconnected-dialog');
            if (dialog && dialog.open) dialog.close();
        }
        jobQueue.push({ desc: desc, opts: opts || {} });
        if (!queueRunning) runQueue();
    }

    function saveBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
    }

    function safeFilename(name, fallback) {
        const base = String(name || fallback || 'thermoprint')
            .replace(/[\\/:*?"<>|]+/g, '-')
            .replace(/\s+/g, '-')
            .slice(0, 60);
        return base || 'thermoprint';
    }

    function downloadBytes(bytes, filename) {
        saveBlob(new Blob([bytes], { type: 'application/octet-stream' }), filename);
    }

    async function bleReadStatus() {
        const notify = printer.notifyCharacteristic;
        if (!notify) return null;
        return new Promise(async (resolve) => {
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                try { notify.removeEventListener('characteristicvaluechanged', handler); } catch (err) { /* ignore */ }
                if (notify.stopNotifications) notify.stopNotifications().catch(() => {});
                resolve(value);
            };
            const handler = (event) => {
                const value = event.target.value;
                finish(value && value.byteLength ? value.getUint8(0) : null);
            };
            try {
                await notify.startNotifications();
                notify.addEventListener('characteristicvaluechanged', handler);
                await writeBleChunk(Uint8Array.from([0x10, 0x04, 0x01]));
            } catch (err) {
                finish(null);
                return;
            }
            setTimeout(() => finish(null), 1800);
        });
    }

    async function serialReadStatus() {
        if (!printer.writer) return null;
        await printer.writer.write(Uint8Array.from([0x10, 0x04, 0x01]));
        let reader = null;
        try {
            reader = printer.serial.readable.getReader();
            const timeout = sleep(1800).then(() => ({ timeout: true }));
            const result = await Promise.race([reader.read(), timeout]);
            if (result.timeout || !result.value || result.value.length === 0) return null;
            return result.value[0];
        } catch (err) {
            return null;
        } finally {
            if (reader) {
                try { await reader.cancel(); } catch (err) { /* ignore */ }
                try { reader.releaseLock(); } catch (err) { /* ignore */ }
            }
        }
    }

    async function readPrinterStatus() {
        if (!printer.type) {
            toast('Connect a printer first.', 'warn');
            return;
        }
        try {
            let value = null;
            if (printer.type === 'ble') value = await bleReadStatus();
            else if (printer.type === 'serial') value = await serialReadStatus();
            else {
                toast('Status reading is available over Bluetooth or serial. USB printers usually report through the driver.', 'warn');
                return;
            }
            if (value == null) {
                toast('The printer did not reply to the status request.', 'warn');
                return;
            }
            const offline = !!(value & 0x08);
            const error = !!(value & 0x40) || !!(value & 0x20);
            toast('Status 0x' + value.toString(16).padStart(2, '0') + ' — ' +
                (offline || error ? 'check paper, cover or power' : 'online and ready'), offline || error ? 'warn' : 'ok');
        } catch (err) {
            toast('Status read failed: ' + (err.message || err), 'err');
        }
    }
