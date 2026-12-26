'use strict';
const assert = require('assert');
const fs = require('fs');
const { SideCamera, direction, danger, active, idle } = require('../apps/id7_cockpit_plus/side_camera');
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok ' + passed + ' - ' + name); }
function fixture(callOverride) {
    let now = 5000;
    const files = {}, calls = [];
    const io = {
        writeFileSync(p, data) { files[p] = data; },
        renameSync(a, b) { files[b] = files[a]; delete files[a]; },
        readFileSync(p) { if (!(p in files)) throw new Error('ENOENT'); return files[p]; }
    };
    const signals = {
        hasNative: () => true,
        call: async (p, method, args) => {
            calls.push({ method, args });
            if (callOverride) return callOverride(method, args);
            return method === 'clientAttach' ? { cookie: 42 } : {};
        }
    };
    const cam = new SideCamera(signals, null, { manual: true, io, sessionSeed: 0, now: () => now });
    cam.ready = true; cam.cam = {}; cam.icam = {};
    cam.camAvailable = true; cam.icamAvailable = true;
    cam.refresh = () => {};
    cam.retryAt = 0; cam.update(true);
    cam.feedState({ application: 'OFF' });
    cam.feedTurn({ controlIndicateDirection: 'DAUER_BLINKEN_LINKS_EIN' });
    return { cam, files, calls, now: () => now, advance: (n) => { now += n; },
        state: (view) => cam.feedState({ application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: view }),
        lease: () => files['/dev/shm/cockpit-side-camera-state'].trim().split(/\s+/).map(Number) };
}
async function main() {
    await test('indicator enum variants, off, invalid and hazards', () => {
        for (const value of [1, 3, '1', { name: 'DAUER_BLINKEN_LINKS_EIN' }]) assert.equal(direction({ controlIndicateDirection: value }), 1);
        for (const value of [2, 4, 'TIPP_BLINKEN_RECHTS_EIN']) assert.equal(direction({ controlIndicateDirection: value }), 2);
        assert.equal(direction({ controlIndicateDirection: 8, activeFunctionIndicateDirection: 9 }), 0);
        assert.equal(direction({ activeFunctionIndicateDirection: 'DAUERBLINKEN_RECHTS' }), 2);
        assert.equal(direction({ operationColumnStalks: 0x40 }), 0);
        assert.equal(direction(null), 0);
    });
    await test('BSM warning levels and clear values', () => {
        [1, 2, 3, 'WARNING_ACTIVE', 'ACUTE_WARNING'].forEach((v) => assert(danger(v)));
        [0, 255, 'NO_WARNING_ACTIVE', 'UNKNOWN', undefined].forEach((v) => assert(!danger(v)));
    });
    await test('unknown/current OEM camera state is never idle', () => {
        assert(!idle(null)); assert(!idle({ application: 'PARKING' }));
        assert(idle({ application: { value: 50 } }));
        assert(!active({ application: 'DR_ACTIVE', mode: 'OTHER', perspective: 3 }, 3));
    });
    await test('native lease waits for successful attach AND acknowledged perspective', async () => {
        const f = fixture(); await f.cam.tick();
        assert.deepEqual(f.calls.map((x) => x.method), ['clientAttach', 'changeState']);
        assert.equal(f.lease()[2], 0);
        f.state(3); await f.cam.tick(); assert.equal(f.lease()[2], 1);
        assert.equal(f.lease()[1], f.now() + 500); assert.equal(f.lease()[4], 1);
        f.cam.feedBsm('lca', 2, 0); await f.cam.tick(); assert.equal(f.lease()[3], 1);
        f.cam.feedBsm('lca', 0, 0); await f.cam.tick(); assert.equal(f.lease()[3], 0);
    });
    await test('off/hazard hides immediately and releases only owned camera', async () => {
        const f = fixture(); await f.cam.tick(); f.state(3); await f.cam.tick();
        f.cam.feedTurn({ controlIndicateDirection: 8 }); assert.equal(f.lease()[2], 0);
        await f.cam.tick(); assert.equal(f.cam.cookie, null);
        assert.equal(f.calls[2].args.desiredState.application, 'DR_STANDBY');
        assert.equal(f.calls[3].method, 'clientDetach');
    });
    await test('left/right switch releases and starts a new isolated session', async () => {
        const f = fixture(); await f.cam.tick(); f.state(3); await f.cam.tick();
        f.cam.feedTurn({ controlIndicateDirection: 2 }); await f.cam.tick(); assert.equal(f.lease()[2], 0);
        f.advance(1001); f.cam.feedState({ application: 'OFF' }); f.cam.feedTurn({ controlIndicateDirection: 2 });
        await f.cam.tick(); f.state(4); await f.cam.tick();
        assert.equal(f.lease()[2], 2); assert.equal(f.lease()[4], 2);
    });
    await test('OEM takeover detaches without standby and cannot restart until off', async () => {
        const f = fixture(); await f.cam.tick(); f.state(3); await f.cam.tick();
        f.cam.feedState({ application: 'PARKING', mode: '360', perspective: 4 });
        assert.equal(f.lease()[2], 0); await f.cam.tick();
        assert.equal(f.calls[f.calls.length - 1].method, 'clientDetach');
        assert(!f.calls.some((x) => x.args.desiredState && x.args.desiredState.application === 'DR_STANDBY'));
        f.cam.feedState({ application: 'OFF' }); f.advance(2000); await f.cam.tick();
        assert.equal(f.calls.filter((x) => x.method === 'clientAttach').length, 1);
    });
    await test('expired signal / state / lost provider fails closed', async () => {
        for (const kind of ['turn', 'state', 'provider']) {
            const f = fixture(); await f.cam.tick(); f.state(3); await f.cam.tick();
            f.advance(1201);
            if (kind !== 'turn') f.cam.feedTurn({ controlIndicateDirection: 1 });
            if (kind !== 'state') f.state(3);
            if (kind === 'provider') f.cam.icamAvailable = false;
            await f.cam.tick(); assert.equal(f.lease()[2], 0); assert.equal(f.cam.cookie, null);
        }
    });
    await test('stale/opposite BSM does not produce orange border', async () => {
        const f = fixture(); await f.cam.tick(); f.state(3);
        f.cam.feedBsm('lca', 0, 2); await f.cam.tick(); assert.equal(f.lease()[3], 0);
        f.cam.feedBsm('lca', 2, 0); f.advance(1201); f.state(3); f.cam.feedTurn({ controlIndicateDirection: 1 });
        await f.cam.tick(); assert.equal(f.lease()[3], 0);
    });
    await test('late attach after disable is detached, never activated', async () => {
        let resolve;
        const f = fixture((method) => method === 'clientAttach' ? new Promise((r) => { resolve = r; }) : {});
        const tick = f.cam.tick(); await Promise.resolve();
        f.cam.update(false); assert.equal(f.lease()[2], 0);
        resolve({ cookie: 90 }); await tick;
        assert.deepEqual(f.calls.map((x) => x.method), ['clientAttach', 'clientDetach']);
        assert.equal(f.cam.cookie, null);
    });
    await test('late changeState racing OEM takeover never stops OEM', async () => {
        let resolve;
        const f = fixture((method, args) => method === 'clientAttach' ? { cookie: 90 } :
            method === 'changeState' && args.desiredState.application === 'DR_ACTIVE' ? new Promise((r) => { resolve = r; }) : {});
        const tick = f.cam.tick(); await Promise.resolve(); await Promise.resolve();
        f.cam.feedState({ application: 'REVERSE' }); resolve({}); await tick;
        assert.equal(f.lease()[2], 0); assert.equal(f.cam.cookie, null);
        assert.equal(f.calls.length, 3); assert.equal(f.calls[2].method, 'clientDetach');
    });
    await test('invalid cookie / failed activation does not grant a lease', async () => {
        for (const cookie of [-1, 0x100000000, 1.5, '4', NaN]) {
            const f = fixture(() => ({ cookie })); await f.cam.tick(); assert.equal(f.lease()[2], 0);
        }
        const f = fixture((method) => { if (method === 'changeState') throw new Error('unavailable'); return { cookie: 2 }; });
        await f.cam.tick(); assert.equal(f.lease()[2], 0); assert.equal(f.cam.cookie, null);
        assert.equal(f.calls[f.calls.length - 1].method, 'clientDetach');
    });
    await test('fresh native status gates conflicting HUD content; stale/other session rejected', async () => {
        const f = fixture(); await f.cam.tick(); f.state(3); await f.cam.tick();
        const p = '/dev/shm/cockpit-side-camera-status';
        f.files[p] = '1 ' + (f.now() + 300) + ' 1 1'; assert(f.cam.isShowing());
        f.files[p] = '1 ' + (f.now() + 300) + ' 2 1'; assert(!f.cam.isShowing());
        f.files[p] = '1 ' + (f.now() + 300) + ' 1 99'; assert(!f.cam.isShowing());
        f.files[p] = '1 ' + f.now() + ' 1 1'; assert(!f.cam.isShowing());
    });
    await test('shutdown drains attach, detaches late cookie and stops renewals', async () => {
        let resolve;
        const f = fixture((method) => method === 'clientAttach' ? new Promise((r) => { resolve = r; }) : {});
        const tick = f.cam.tick(); await Promise.resolve(); const closing = f.cam.shutdown();
        resolve({ cookie: 3 }); await tick; await closing;
        assert.equal(f.cam.cookie, null); assert.equal(f.lease()[2], 0);
        assert(f.cam.closed);
    });
    await test('setup uses kit proxies, event-only subscriptions and shuts them down', async () => {
        const f = fixture(); const subscribed = [], proxies = [], stopped = [];
        f.cam.ready = false; f.cam.cam = null; f.cam.icam = null;
        f.cam.signals.proxy = async (iface) => {
            proxies.push(iface);
            return { getValue: async (field) => {
                assert.equal(field, 'currentState'); return { application: 'OFF' };
            }, shutdown: async () => { stopped.push(iface); } };
        };
        f.cam.signals.onAvailable = async (p, cb) => cb(true);
        f.cam.signals.on = async (p, name) => assert.equal(name, 'currentState');
        f.cam.signals.watch = async (iface, instance, handlers) => {
            assert.equal(instance, '1'); subscribed.push(Object.keys(handlers)[0]);
            return { available: true, proxy: { getValue: () => { throw new Error('event-only getter requested'); } },
                shutdown: async () => { stopped.push(iface); } };
        };
        await f.cam.tick(); assert(f.cam.ready);
        assert.equal(proxies.length, 2); assert.equal(subscribed.length, 3);
        f.cam.refresh = SideCamera.prototype.refresh.bind(f.cam);
        f.cam.refresh(); await Promise.resolve(); await Promise.resolve();
        await f.cam.shutdown(); assert.equal(stopped.length, 5);
        assert.equal(f.lease()[2], 0);
    });
    await test('explicitly disabled controller does not request native services', async () => {
        const f = fixture(); f.cam.ready = false; f.cam.update(false);
        f.cam.signals.proxy = () => { throw new Error('disabled must never set up'); };
        await f.cam.tick(); assert.equal(f.calls.length, 0);
    });
    await test('manifest default-on setting, HUD menu and optional method permissions', () => {
        const spec = JSON.parse(fs.readFileSync(require.resolve('../apps/id7_cockpit_plus/app.json')));
        assert.equal(spec.settings.find((x) => x.key === 'hudSideCamera').default, true);
        assert(spec.screens.find((x) => x.name === 'HUD').settings.indexOf('hudSideCamera') !== -1);
        assert(spec.signals['de.bmw.infotainment.video.cameraproxy.CameraProxy']._methods.indexOf('clientAttach') !== -1);
        assert(spec.signals['de.bmw.infotainment.video.cameraproxy.ICAM2Proxy']._optional);
    });
    await test('runtime settings enable fresh installs and preserve an explicit opt-out', () => {
        const spec = JSON.parse(fs.readFileSync(require.resolve('../apps/id7_cockpit_plus/app.json')));
        const runtime = fs.readFileSync(require.resolve('../vendor/cauliflowermossgrape-idrive7-apps/kit/runtime/mgu.js'), 'utf8');
        const settingsClass = runtime.slice(runtime.indexOf('class Settings {'), runtime.indexOf('/* ---------------- UI wrapper'));
        function load(saved) {
            const context = { path: require('path'), DATA_DIR: '/test', log: { warn() {} }, fs: {
                readFileSync() { if (saved === undefined) throw new Error('ENOENT'); return JSON.stringify(saved); },
                existsSync() { return saved !== undefined; }, writeFileSync() {}
            } };
            require('vm').runInNewContext(settingsClass + '; this.RuntimeSettings = Settings;', context);
            return new context.RuntimeSettings(spec.settings);
        }
        assert.strictEqual(load().get('hudSideCamera'), true);
        assert.strictEqual(load({ enabled: true }).get('hudSideCamera'), true);
        assert.strictEqual(load({ hudSideCamera: false }).get('hudSideCamera'), false);
        const enabled = load(); enabled.cycle('hudSideCamera');
        assert.strictEqual(enabled.get('hudSideCamera'), false);
    });
    console.log(passed + ' side-camera tests passed');
}
main().catch((e) => { console.error(e.stack); process.exitCode = 1; });
