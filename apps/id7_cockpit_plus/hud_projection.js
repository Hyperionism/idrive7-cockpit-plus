'use strict';
// SPDX-License-Identifier: GPL-3.0-only
// Screen frames come from the native CID daemon, never from synthetic HUD redraws.
const fs = require('fs');
const path = require('path');
const MIRROR_W = 544, MIRROR_H = 204, HEADER_BYTES = 32, MAX_AGE_MS = 2500;
function projectionSource(value) {
    return value === 'cluster' || value === 'headunit' ? value : 'native';
}
function requestedProjection(settings, telemetry, calibration) {
    const s = settings || {}, t = telemetry || {};
    if (s.enabled === false || s.displayTarget === 'cluster' || s.demoMode || calibration ||
        t.huPowerOff || t.carLocked || t.callActive || (t.hudNav && t.hudNav.popupSlot) ||
        (s.hudPauseInSport && t.driveMode === 'sport')) return 'native';
    return projectionSource(s.hudProjectionSource);
}
function validProjection(frame, source, now) {
    if (projectionSource(source) === 'native' || !frame || frame.source !== source ||
        frame.w !== MIRROR_W || frame.h !== MIRROR_H || !Buffer.isBuffer(frame.rgba) ||
        frame.rgba.length !== MIRROR_W * MIRROR_H * 4 || !Number.isFinite(frame.ts) ||
        now < frame.ts || now - frame.ts > MAX_AGE_MS) return null;
    return frame;
}
function readMirrorFrame(dir, source, token, now) {
    if (projectionSource(source) === 'native') return null;
    try {
        const file = path.join(dir, 'mirror.rgba');
        const bytes = HEADER_BYTES + MIRROR_W * MIRROR_H * 4;
        if (fs.statSync(file).size !== bytes) return null;
        const b = fs.readFileSync(file);
        if (b.length !== bytes || b.toString('ascii', 0, 4) !== 'HMS1' ||
            b.readUInt32LE(8) !== token || b.readUInt32LE(24) !== MIRROR_W || b.readUInt32LE(28) !== MIRROR_H) return null;
        const frame = {
            source: b.readUInt32LE(4) === 1 ? 'cluster' : b.readUInt32LE(4) === 2 ? 'headunit' : 'native',
            id: token + ':' + b.readUInt32LE(12),
            ts: b.readUInt32LE(16) + b.readUInt32LE(20) * 4294967296,
            w: MIRROR_W, h: MIRROR_H, rgba: b.slice(HEADER_BYTES),
        };
        return validProjection(frame, source, now);
    } catch (e) { return null; }
}
module.exports = { MIRROR_W, MIRROR_H, MAX_AGE_MS, projectionSource, requestedProjection, validProjection, readMirrorFrame };
