'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.resolve(__dirname, '..');
const app = path.join(root, 'apps/id7_cockpit_plus');
const kit = path.join(root, 'vendor/cauliflowermossgrape-idrive7-apps/kit/runtime');

module.exports = function () {
    const { SPORT, SPORT_PLUS, COMFORT_PLUS, MANUAL, pauseMask, driveModeDetailOf, shouldPause } = require(path.join(app, 'drive_mode_pause'));
    const spec = require(path.join(app, 'app.json'));
    const schema = spec.settings.filter(s => s.key === 'clusterPauseInSport' || s.key === 'hudPauseInSport');
    assert.strictEqual(schema.length, 2);
    schema.forEach(s => {
        assert.strictEqual(s.type, 'multi');
        assert.strictEqual(s.default, 0);
        assert.deepStrictEqual(s.options.map(o => o[0]), [COMFORT_PLUS, SPORT, SPORT_PLUS, MANUAL]);
    });
    [true, false, 0, 1, 2, 4, 8, 15, 31, null, '15', -1, 1.5, NaN].forEach((value, i) => {
        assert.strictEqual(pauseMask(value), [3, 0, 0, 1, 2, 4, 8, 15, 15, 0, 0, 0, 0, 0][i]);
    });
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].forEach((value, i) => {
        assert.strictEqual(driveModeDetailOf(value), ['sport', 'sport_plus', 'sport', 'comfort', 'comfort_plus', 'comfort', 'eco', 'eco', 'eco', 'comfort'][i]);
        assert.strictEqual(driveModeDetailOf(String(value)), driveModeDetailOf(value));
    });
    ['SPORT_PLUS', 'SPORT PLUS', 'Sport+', 'SPORTPLUS'].forEach(v => assert.strictEqual(driveModeDetailOf(v), 'sport_plus'));
    ['COMFORT_PLUS', 'Comfort Plus', 'Comfort+', 'COMFORTPLUS'].forEach(v => assert.strictEqual(driveModeDetailOf(v), 'comfort_plus'));
    ['invalid', '', null, 0, 15].forEach(v => assert.strictEqual(driveModeDetailOf(v), null));
    const modes = [{ driveMode: 'sport' }, { driveMode: 'sport', driveModeDetail: 'sport_plus' }, { driveMode: 'comfort', driveModeDetail: 'comfort_plus' }, { driveMode: 'comfort', program: 'M' }];
    const bits = [SPORT, SPORT_PLUS, COMFORT_PLUS, MANUAL];
    modes.forEach((t, i) => bits.forEach((b, j) => assert.strictEqual(shouldPause(b, t), i === j)));
    modes.forEach(t => assert(shouldPause(15, t)));
    assert(shouldPause(true, modes[0]) && shouldPause(true, modes[1]));
    assert(!shouldPause(true, modes[2]) && !shouldPause(true, modes[3]));
    assert(!shouldPause(15, { driveMode: 'comfort', program: 'D' }));
    assert(!shouldPause(15, { driveMode: 'eco', program: 'D' }));
    assert(!shouldPause(15, {}));

    const { SignalHub, programOf } = require(path.join(app, 'signals'));
    assert.strictEqual(programOf({ gearboxProgram: 'M' }), 'M');
    assert.strictEqual(programOf({ gearboxProgram: 'D' }), 'D');
    const watches = {};
    const hub = new SignalHub({ spec, settings: { get: key => key === 'demo' ? 'off' : undefined },
        log: { info() {}, warn() {}, error() {} },
        signals: { watch(iface, inst, handlers) { watches[iface] = handlers; return { shutdown() {} }; } },
    });
    try {
        hub.start();
        const fes = watches['de.bmw.infotainment.drivingexcitement.FES'].statusFESVehicleDynamicSwitchHMI;
        fes({ actualValueModeDrivingExperience: 2 });
        assert.strictEqual(hub.live.driveMode, 'sport');
        assert.strictEqual(hub.snapshot().driveModeDetail, 'sport_plus');
        fes({ actualValueModeDrivingExperience: 5 });
        assert.strictEqual(hub.live.driveMode, 'comfort');
        assert.strictEqual(hub.snapshot().driveModeDetail, 'comfort_plus');
        fes({ actualValueModeDrivingExperience: 'INVALID' });
        assert.strictEqual(hub.snapshot().driveModeDetail, 'comfort_plus');
        const gear = watches['de.bmw.infrastructure.VehicleInformation'].statusGearboxDrive;
        const mdrive = watches['de.bmw.infotainment.misc.MDrive'].dataDisplayGearbox;
        mdrive({ displayProgramGearbox: 'D' });
        gear({ gearboxProgram: 'M' });
        assert.strictEqual(hub.snapshot().program, 'M', 'inactive MDrive must not mask the normal gearbox manual program');
        gear({ gearboxProgram: 'D' });
        assert.strictEqual(hub.snapshot().program, 'D', 'leaving manual must clear the pause');
    } finally { hub.stop(); }

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-mode-pause-'));
    let renderer;
    try {
        // Exercise the actual Settings class, including saved boolean migration.
        const src = fs.readFileSync(path.join(kit, 'mgu.js'), 'utf8');
        const classSource = src.match(/class Settings[\s\S]*?\n}\n/)[0];
        const Settings = new Function('fs', 'path', 'DATA_DIR', 'log', classSource + '\nreturn Settings;')(fs, path, tmp, { warn() {}, error() {} });
        fs.writeFileSync(path.join(tmp, 'settings.json'), JSON.stringify({ clusterPauseInSport: true, hudPauseInSport: false }));
        const settings = new Settings(schema);
        assert.strictEqual(settings.values.clusterPauseInSport, SPORT | SPORT_PLUS);
        assert.strictEqual(settings.get('hudPauseInSport'), 0);
        assert.strictEqual(JSON.parse(fs.readFileSync(settings.file)).clusterPauseInSport, 3);
        settings.set('clusterPauseInSport', COMFORT_PLUS | MANUAL);
        assert.strictEqual(new Settings(schema).get('clusterPauseInSport'), COMFORT_PLUS | MANUAL);
        assert.strictEqual(settings.display('clusterPauseInSport'), 'Comfort Plus, Manual (M)');
        settings.set('hudPauseInSport', true);
        assert.strictEqual(settings.get('hudPauseInSport'), 3);
        settings.set('hudPauseInSport', 'invalid');
        assert.strictEqual(settings.get('hudPauseInSport'), 0);

        const { DriverProfileStore } = require(path.join(app, 'driver_profile'));
        const profiles = new DriverProfileStore({ settings, dataDir: tmp });
        profiles._applyValuesToSettings({ clusterPauseInSport: false, hudPauseInSport: true }, true);
        assert.strictEqual(settings.values.clusterPauseInSport, 0);
        assert.strictEqual(settings.values.hudPauseInSport, 3);
        profiles._applyValuesToSettings({ clusterPauseInSport: 12, hudPauseInSport: 8 }, true);
        assert.strictEqual(settings.values.clusterPauseInSport, 12);
        assert.strictEqual(settings.values.hudPauseInSport, 8);
        profiles.stop();

        // Classic GPU sheet toggles stay open and support removing every selection.
        const { listSheet } = require(path.join(kit, 'sheet'));
        settings.set('clusterPauseInSport', 0);
        const sheet = listSheet(settings);
        sheet.focus = schema.findIndex(s => s.key === 'clusterPauseInSport');
        sheet.choose();
        assert.strictEqual(sheet.open.key, 'clusterPauseInSport');
        sheet.sub = 0; sheet.choose();
        sheet.sub = 3; sheet.press();
        assert.strictEqual(settings.get('clusterPauseInSport'), 12);
        assert(sheet.open && sheet.rows()[0].on && sheet.rows()[3].on);
        sheet.sub = 0; sheet.choose(); sheet.sub = 3; sheet.choose();
        assert.strictEqual(settings.get('clusterPauseInSport'), 0);
        sheet.back(); assert.strictEqual(sheet.open, null);

        // Native RHMI checkbox rows use the same independent bit toggles.
        const callbacks = {}, checked = [];
        const ui = {
            comp: () => true, rhmi: { getByName: () => true },
            onClick: (name, fn) => { callbacks[name] = fn; }, text: () => Promise.resolve(),
            checked: (name, on, row) => { checked.push([name, on, row]); return Promise.resolve(); },
        };
        const wireSource = src.slice(src.indexOf('function wireSettings(ctx)'), src.indexOf('// widget text cells:'));
        const wire = new Function('SPEC', 'listSheet', 'translate', wireSource + '\nreturn wireSettings;')(spec, listSheet, s => s);
        // Hide the unrelated Settings button to avoid opening a real head-unit page.
        ui.comp = name => name !== 'BTN_SETTINGS';
        wire({ ui, settings, display: {} });
        const comp = 'SET_CLUSTERPAUSEINSPORT';
        callbacks[comp]({ row: 0 }); callbacks[comp]({ row: 3 });
        assert.strictEqual(settings.get('clusterPauseInSport'), 12);
        assert(checked.some(v => v[0] === comp && v[1] && v[2] === 3));
        callbacks[comp]({ row: 0 }); callbacks[comp]({ row: 3 });
        assert.strictEqual(settings.get('clusterPauseInSport'), 0);

        const { EventEmitter } = require('events');
        class RenderStub extends EventEmitter {
            connect() { this.emit('connect', { protocol: 3, targets: ['panel', 'hud', 'map'], host: ['map'] }); }
            close() {} image() { return ++this.n; } pixels() { return true; }
            set() {} drop() {} host() {} unhost() {}
            constructor() { super(); this.n = 0; }
        }
        const { OverlayRenderer } = require(path.join(app, 'overlay_renderer'));
        renderer = new OverlayRenderer({ ClusterRender: RenderStub, allowPanel: true });
        renderer.nativeZoomPath = path.join(tmp, 'zoom'); renderer.connect();
        const base = { units: require(path.join(app, 'units')).METRIC_PRESET, profile: { vehicleType: 'ice', engineOn: true, mode: 'ice_drive', isEv: false, isCold: false, alert: null }, efficiency: {}, telemetry: { speedKmh: 60, rpm: 1800, stage: 'D', program: 'D', gear: 4, media: { active: false } } };
        let now = 1000;
        const render = (t, config, extra) => {
            renderer.render(Object.assign({}, base, extra, { telemetry: Object.assign({}, base.telemetry, t) }), Object.assign({ enabled: true, hudLine1: 'efficiency_gear' }, config), now += 2500);
            return renderer.lastSummary;
        };
        modes.forEach((t, i) => {
            const selected = render(t, { clusterPauseInSport: bits[i], hudPauseInSport: bits[i] });
            assert(selected.sportPaused && !selected.panelAllowed && selected.hudPauseInSport);
            assert(fs.existsSync(renderer.nativeZoomPath + '-sport'));
            const resumed = render({ driveMode: 'comfort', driveModeDetail: 'comfort', program: 'D' }, { clusterPauseInSport: bits[i], hudPauseInSport: bits[i] });
            assert(!resumed.sportPaused && resumed.panelAllowed && !resumed.hudPauseInSport);
            assert(!fs.existsSync(renderer.nativeZoomPath + '-sport'));
            const hudOnly = render(t, { clusterPauseInSport: 0, hudPauseInSport: bits[i] });
            assert(!hudOnly.sportPaused && hudOnly.panelAllowed && hudOnly.hudPauseInSport);
            const clusterOnly = render(t, { clusterPauseInSport: bits[i], hudPauseInSport: 0 });
            assert(clusterOnly.sportPaused && !clusterOnly.hudPauseInSport);
            assert(!render(t, { hudPauseInSport: bits[i] }, { hudCalibActive: true }).hudPauseInSport);
            assert(!render(t, { hudPauseInSport: bits[i] }, { hudReplayActive: true }).hudPauseInSport);
            assert(!render(Object.assign({}, t, { carLocked: true }), { clusterPauseInSport: bits[i] }).sportPaused);
        });
    } finally {
        if (renderer) renderer.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
};
