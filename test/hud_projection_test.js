'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os');
const { CidVisionClient } = require('../apps/id7_cockpit_plus/cid_vision_client');
const p = require('../apps/id7_cockpit_plus/hud_projection');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hud-projection-'));
let count = 0;
function test(name, run) { run(); count++; console.log('PASS ' + name); }
function packet(source, token, ts, seq) {
    const b = Buffer.alloc(32 + p.MIRROR_W * p.MIRROR_H * 4, 60);
    b.write('HMS1'); b.writeUInt32LE(source, 4); b.writeUInt32LE(token, 8); b.writeUInt32LE(seq || 1, 12);
    b.writeUInt32LE(ts >>> 0, 16); b.writeUInt32LE(Math.floor(ts / 4294967296), 20);
    b.writeUInt32LE(p.MIRROR_W, 24); b.writeUInt32LE(p.MIRROR_H, 28); return b;
}
try {
    const client = new CidVisionClient({ shmDir: tmp });
    test('select instrument cluster and head unit independently of active navigation', () => {
        client.updateControl({ active: false, mirrorSource: 'cluster' }, 10000);
        let c = JSON.parse(fs.readFileSync(path.join(tmp, 'control.json')));
        assert.equal(c.active, false); assert.equal(c.mirrorSource, 1); assert(c.mirrorToken > 0);
        fs.writeFileSync(path.join(tmp, 'mirror.rgba'), packet(1, c.mirrorToken, 10000));
        assert.equal(client.pollMirror(10100).source, 'cluster');
        client.updateControl({ active: false, mirrorSource: 'headunit' }, 10200);
        const h = JSON.parse(fs.readFileSync(path.join(tmp, 'control.json')));
        assert.equal(h.mirrorSource, 2); assert.notEqual(h.mirrorToken, c.mirrorToken);
        assert.equal(client.pollMirror(10200), null); // previous instrument frame rejected
        fs.writeFileSync(path.join(tmp, 'mirror.rgba'), packet(2, h.mirrorToken, 10200));
        assert.equal(client.pollMirror(10300).source, 'headunit');
        client.updateControl({ active: false, mirrorSource: 'cluster' }, 10400);
        assert.equal(client.pollMirror(10400), null); // A -> B -> A never replays old A
    });
    test('mirror heartbeat is renewed without a route; stopping clears the requested source', () => {
        client.updateControl({ mirrorSource: 'cluster' }, 14000);
        assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'control.json'))).ts, 14000);
        client.updateControl({ mirrorSource: 'native' }, 14100);
        assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'control.json'))).mirrorSource, 0);
        assert.equal(client.pollMirror(14100), null);
    });
    test('reject missing, stale, future, malformed, wrong-source and wrong-session frames', () => {
        const file = path.join(tmp, 'mirror.rgba');
        for (const [b, source, token, now] of [
            [packet(1, 8, 10000), 'cluster', 8, 13000],
            [packet(1, 8, 10000), 'cluster', 8, 9999],
            [packet(2, 8, 10000), 'cluster', 8, 10000],
            [packet(1, 7, 10000), 'cluster', 8, 10000],
            [Buffer.alloc(80), 'cluster', 8, 10000],
        ]) { fs.writeFileSync(file, b); assert.equal(p.readMirrorFrame(tmp, source, token, now), null); }
        const b = packet(1, 8, 10000); b.writeUInt32LE(100, 24);
        fs.writeFileSync(file, b); assert.equal(p.readMirrorFrame(tmp, 'cluster', 8, 10000), null);
        fs.unlinkSync(file); assert.equal(p.readMirrorFrame(tmp, 'cluster', 8, 10000), null);
    });
    test('sleep, lock, OEM popup, call, disabled HUD, calibration and demo stop mirror requests', () => {
        const s = { hudProjectionSource: 'cluster' };
        assert.equal(p.requestedProjection(s, {}, false), 'cluster');
        for (const t of [{ huPowerOff: true }, { carLocked: true }, { callActive: true }, { hudNav: { popupSlot: '0x324' } }])
            assert.equal(p.requestedProjection(s, t, false), 'native');
        for (const v of [{ enabled: false }, { displayTarget: 'cluster' }, { demoMode: true }])
            assert.equal(p.requestedProjection(Object.assign({}, s, v), {}, false), 'native');
        assert.equal(p.requestedProjection(s, {}, true), 'native');
        assert.equal(p.requestedProjection(Object.assign({}, s, { hudPauseInSport: true }), { driveMode: 'sport' }), 'native');
        assert.equal(p.projectionSource('bogus'), 'native');
    });
    test('classic and graphical HUD menus expose the persistent source setting', () => {
        const spec = require('../apps/id7_cockpit_plus/app.json');
        const setting = spec.settings.find(x => x.key === 'hudProjectionSource');
        assert.equal(setting.default, 'native');
        assert.deepEqual(setting.options.map(x => x[0]), ['native', 'cluster', 'headunit']);
        assert(spec.screens.find(x => x.name === 'HUD').settings.includes(setting.key));
        assert(fs.readFileSync(path.join(__dirname, '../apps/id7_cockpit_plus/cockpit_menu.js'), 'utf8').includes('scene hudProjectionSource hudNavMode'));
    });
    test('runtime settings preserve the selected source across a restart and cycle back to HUD mode', () => {
        const spec = require('../apps/id7_cockpit_plus/app.json');
        const text = fs.readFileSync(path.join(__dirname, '../vendor/cauliflowermossgrape-idrive7-apps/kit/runtime/mgu.js'), 'utf8');
        const context = { path, DATA_DIR: tmp, fs, log: { warn() {} } };
        const settingsClass = text.slice(text.indexOf('class Settings {'), text.indexOf('/* ---------------- UI wrapper'));
        require('vm').runInNewContext(settingsClass + '; this.RuntimeSettings = Settings;', context);
        const first = new context.RuntimeSettings(spec.settings);
        assert.equal(first.get('hudProjectionSource'), 'native');
        first.cycle('hudProjectionSource'); assert.equal(first.get('hudProjectionSource'), 'cluster');
        first.cycle('hudProjectionSource'); assert.equal(first.get('hudProjectionSource'), 'headunit');
        const restarted = new context.RuntimeSettings(spec.settings);
        assert.equal(restarted.get('hudProjectionSource'), 'headunit');
        restarted.cycle('hudProjectionSource'); assert.equal(restarted.get('hudProjectionSource'), 'native');
    });
    console.log(count + ' HUD projection tests passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
