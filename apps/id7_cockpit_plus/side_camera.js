'use strict';
// SPDX-License-Identifier: GPL-3.0-or-later
// Camera lifecycle adapted from daiyixiao/auramap-idrive cam_wake.js (9bf9db3).
// Uses Cockpit+'s kit signals, no third-party camera service or OAP SDK builder.
const fs = require('fs');
const CAM = 'de.bmw.infotainment.video.cameraproxy.CameraProxy';
const ICAM = 'de.bmw.infotainment.video.cameraproxy.ICAM2Proxy';
const LIGHT = 'de.bmw.body.Light';
const LCA = 'de.bmw.dass.driverassistanceapplications.LateralCollisionAvoidance';
const ADV = 'de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance';
const STATE = '/dev/shm/cockpit-side-camera-state';
const STATUS = '/dev/shm/cockpit-side-camera-status';
function monotonic() { const t = process.hrtime(); return t[0] * 1000 + Math.floor(t[1] / 1e6); }
function norm(v) { return v && typeof v === 'object' ? (v.name !== undefined ? v.name : v.value) : v; }
function application(s) { return s && norm(s.application); }
function idle(s) { return ['DR_STANDBY', '50', 'OFF', '0', 'STANDBY', 'NONE'].indexOf(String(application(s))) !== -1; }
function active(s, view) {
    return s && ['DR_ACTIVE', '51'].indexOf(String(application(s))) !== -1 &&
        String(norm(s.perspective)) === String(view) &&
        String(norm(s.mode)) === 'MODE_MOSAIK';
}
// Source's logical indicator enums; do not confuse stalk BC/high-beam bits with direction.
function direction(v) {
    if (!v || typeof v !== 'object') return 0;
    const c = String(norm(v.controlIndicateDirection));
    if (['8', 'BEIDSEITIGES_BLINKEN_EIN'].indexOf(c) !== -1) return 0;
    if (['1', '3', 'TIPP_BLINKEN_LINKS_EIN', 'DAUER_BLINKEN_LINKS_EIN'].indexOf(c) !== -1) return 1;
    if (['2', '4', 'TIPP_BLINKEN_RECHTS_EIN', 'DAUER_BLINKEN_RECHTS_EIN'].indexOf(c) !== -1) return 2;
    const a = String(norm(v.activeFunctionIndicateDirection));
    if (['7', '9', '18', '20', '22', 'DAUERBLINKEN_LINKS', 'TIPPBLINKEN_LINKS',
        'FAS_RICHTUNGSBLINKEN_LOWPRIO_LINKS', 'FAS_RICHTUNGSBLINKEN_MIDPRIO_LINKS', 'FAS_RICHTUNGSBLINKEN_HIGHPRIO_LINKS'].indexOf(a) !== -1) return 1;
    if (['8', '10', '19', '21', '23', 'DAUERBLINKEN_RECHTS', 'TIPPBLINKEN_RECHTS',
        'FAS_RICHTUNGSBLINKEN_LOWPRIO_RECHTS', 'FAS_RICHTUNGSBLINKEN_MIDPRIO_RECHTS', 'FAS_RICHTUNGSBLINKEN_HIGHPRIO_RECHTS'].indexOf(a) !== -1) return 2;
    return 0;
}
function danger(v) {
    const x = norm(v);
    return x === 1 || x === 2 || x === 3 || /^ACUTE_WARNING|^WARNING_/i.test(String(x));
}
class SideCamera {
    constructor(signals, log, opts) {
        opts = opts || {};
        this.signals = signals; this.log = log;
        this.io = opts.io || fs; this.now = opts.now || monotonic;
        this.enabled = false; this.closed = false; this.busy = false; this.settingUp = false;
        this.cam = null; this.icam = null; this.subs = [];
        this.camAvailable = false; this.icamAvailable = false;
        this.turn = 0; this.turnAt = -Infinity; this.stateAt = -Infinity;
        this.bsm = { left: {}, right: {} }; this.state = null;
        this.cookie = null; this.owned = false; this.view = 0;
        this.session = opts.sessionSeed !== undefined ? opts.sessionSeed : this.now() * 1000 + process.pid % 1000;
        this.blocked = false; this.retryAt = 0; this.readBusy = false; this.requestAt = 0;
        this.timer = opts.manual ? null : setInterval(() => { this.tick().catch((e) => this.warn(e)); }, 150);
        this.publish(0);
    }
    warn(e) { if (this.log && this.log.warn) this.log.warn('side-camera: ' + String(e)); }
    update(enabled) {
        const was = this.enabled;
        this.enabled = enabled === true && !this.closed;
        if (was && !this.enabled) this.publish(0); // invalidate even while attach/changeState awaits
    }
    feedTurn(v) {
        const turn = direction(v), changed = turn !== this.turn;
        this.turn = turn; this.turnAt = this.now();
        if (!turn) this.blocked = false;
        if (changed || !turn) this.publish(0);
    }
    feedBsm(source, left, right) {
        const at = this.now();
        if (left !== undefined) this.bsm.left[source] = { danger: danger(left), at };
        if (right !== undefined) this.bsm.right[source] = { danger: danger(right), at };
    }
    feedState(v) {
        this.state = v; this.stateAt = this.now();
        if (this.owned && !active(v, this.view)) {
            if (!idle(v)) this.blocked = true;
            this.publish(0); // OEM takeover / standby: never retain the old feed
        }
    }
    wanted() {
        return this.enabled && !this.closed && !this.blocked && this.camAvailable && this.icamAvailable &&
            this.now() - this.turnAt < 1200 && this.now() - this.stateAt < 1200 ? this.turn : 0;
    }
    publish(turn) {
        const now = this.now();
        const side = turn === 1 ? this.bsm.left : this.bsm.right;
        const risk = Object.keys(side).some((k) => side[k].danger && now - side[k].at < 1200);
        try {
            // Atomic rename avoids partial records; only a successful owned session grants a lease.
            this.io.writeFileSync(STATE + '.tmp', '1 ' + (turn ? now + 500 : 0) + ' ' + turn + ' ' + Number(risk) + ' ' + this.session + '\n', { mode: 0o600 });
            this.io.renameSync(STATE + '.tmp', STATE);
        } catch (e) { this.warn(e); }
    }
    isShowing() {
        if (!this.wanted() || !this.owned || !active(this.state, this.view)) return false;
        try {
            const v = String(this.io.readFileSync(STATUS, 'utf8')).trim().split(/\s+/).map(Number);
            return v.length === 4 && v[0] === 1 && v[1] > this.now() && v[1] - this.now() <= 300 &&
                v[2] === this.turn && v[3] === this.session;
        } catch (e) { return false; }
    }
    async setup() {
        if (this.settingUp || this.closed || !this.enabled || !this.signals.hasNative() || this.now() < this.retryAt) return;
        this.settingUp = true; this.retryAt = this.now() + 2000;
        try {
            if (!this.cam) this.cam = await this.signals.proxy(CAM, '1');
            if (!this.icam) this.icam = await this.signals.proxy(ICAM, '1');
            await this.signals.onAvailable(this.cam, (v) => { this.camAvailable = v; if (!v) this.publish(0); });
            await this.signals.onAvailable(this.icam, (v) => { this.icamAvailable = v; if (!v) this.publish(0); });
            await this.signals.on(this.icam, 'currentState', (v) => this.feedState(v), this.log);
            const watch = async (iface, field, handler) => {
                const sub = await this.signals.watch(iface, '1', { [field]: handler }, this.log);
                this.subs.push({ sub, field, handler });
            };
            await watch(LIGHT, 'StatusFunctionsIndicators', (v) => this.feedTurn(v));
            await watch(LCA, 'requestWarningSteeringWheelExteriorMirror', (v) => {
                if (v) this.feedBsm('lca', v.requestExteriorMirrorDisplayWarningLeftHand, v.requestExteriorMirrorDisplayWarningRightHand);
            });
            await watch(ADV, 'assistedDrivingViewLcaInput', (v) => {
                const s = v && v.statusLaneChangeWarning;
                if (s) this.feedBsm('adv', s.statusLaneChangeWarningLeft, s.statusLaneChangeWarningRight);
            });
            this.ready = true;
        } catch (e) {
            this.warn(e);
            await Promise.all(this.subs.map((x) => x.sub.shutdown()));
            this.subs = [];
            for (const p of [this.cam, this.icam]) if (p && p.shutdown) await p.shutdown();
            this.cam = null; this.icam = null;
            this.camAvailable = false; this.icamAvailable = false;
        }
        finally { this.settingUp = false; }
    }
    refresh() {
        if (this.readBusy || !this.icam || !this.icamAvailable) return;
        this.readBusy = true;
        const jobs = [this.icam.getValue('currentState', 600).then((v) => this.feedState(v)).catch(() => {})];
        // Light and LCA are event-only in the MGU catalog: never request invented getters.
        Promise.all(jobs).then(() => { this.readBusy = false; });
    }
    async release(standby) {
        this.publish(0);
        const c = this.cookie, view = this.view;
        this.cookie = null; this.owned = false; this.view = 0;
        if (c === null) return;
        try {
            if (standby && this.icamAvailable) await this.signals.call(this.icam, 'changeState', {
                cookie: c, desiredState: { application: 'DR_STANDBY', mode: 'MODE_MOSAIK', perspective: view }
            }, 800);
        } catch (e) { this.warn(e); }
        finally {
            try { await this.signals.call(this.cam, 'clientDetach', { cookie: c }, 800); } catch (e) { this.warn(e); }
        }
    }
    async tick() {
        if (this.closed && !this.cookie) return;
        if (!this.enabled && this.cookie === null && !this.busy) return;
        if (!this.ready && this.enabled) await this.setup();
        if (this.busy) return;
        this.refresh();
        this.busy = true;
        try {
            const turn = this.wanted(), view = turn + 2;
            if (this.owned && !idle(this.state) && !active(this.state, this.view)) {
                this.blocked = true;
                await this.release(false);
                return;
            }
            if (!turn) {
                await this.release(this.owned && !this.blocked && this.now() - this.stateAt < 1200 && active(this.state, this.view));
                return;
            }
            if (this.cookie !== null && this.view !== view) {
                await this.release(active(this.state, this.view));
                return;
            }
            if (this.cookie === null) {
                if (!idle(this.state) || this.now() < this.retryAt) { this.publish(0); return; }
                this.retryAt = this.now() + 1000;
                const r = await this.signals.call(this.cam, 'clientAttach', { type: 'CLIENT_INDIRECT' }, 800);
                const c = r && typeof r === 'object' ? r.cookie : r;
                if (typeof c !== 'number' || !isFinite(c) || c < 0 || c > 0xffffffff || Math.floor(c) !== c) throw new Error('invalid CameraProxy cookie');
                this.cookie = c;
                if (this.wanted() !== turn || !idle(this.state)) { await this.release(false); return; }
                this.view = view;
                await this.signals.call(this.icam, 'changeState', {
                    cookie: c, desiredState: { application: 'DR_ACTIVE', mode: 'MODE_MOSAIK', perspective: view }
                }, 800);
                this.owned = true; this.requestAt = this.now(); this.session++;
                if (!idle(this.state) && !active(this.state, view)) this.blocked = true;
                if (this.wanted() !== turn) {
                    await this.release(!this.blocked && active(this.state, view)); return;
                }
            }
            if (this.owned && idle(this.state) && this.now() - this.requestAt > 1200) {
                await this.release(false); return; // no currentState acknowledgement
            }
            this.publish(this.wanted() === turn && active(this.state, view) ? turn : 0);
        } catch (e) { this.warn(e); await this.release(false); }
        finally { this.busy = false; }
    }
    async shutdown() {
        this.closed = true; this.update(false); clearInterval(this.timer);
        // Drain an in-flight attach before detaching: a late cookie must never leak.
        while (this.busy || this.settingUp) await new Promise((resolve) => setTimeout(resolve, 10));
        await this.release(!this.blocked && this.now() - this.stateAt < 1200 && active(this.state, this.view));
        await Promise.all(this.subs.map((x) => x.sub.shutdown()));
        for (const p of [this.cam, this.icam]) if (p && p.shutdown) await p.shutdown();
    }
}
module.exports = { SideCamera, direction, danger, idle, active, monotonic };
