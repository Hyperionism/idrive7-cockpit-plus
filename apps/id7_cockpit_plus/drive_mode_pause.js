// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 Hyperionism (ID7 Cockpit+ Contributors)
'use strict';

// Keep the old setting keys and boolean semantics for saved driver profiles.
const SPORT = 1, SPORT_PLUS = 2, COMFORT_PLUS = 4, MANUAL = 8;
function pauseMask(value) {
    if (value === true) return SPORT | SPORT_PLUS;
    return typeof value === 'number' && isFinite(value) && value >= 0 && Math.floor(value) === value ? value & 15 : 0;
}

// The existing driveMode stays a coarse family; FES detail distinguishes Plus.
function driveModeDetailOf(raw) {
    const wire = { 1: 'sport', 2: 'sport_plus', 3: 'sport', 4: 'comfort', 5: 'comfort_plus', 6: 'comfort', 7: 'eco', 8: 'eco', 9: 'eco', 10: 'comfort' };
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) raw = Number(raw.trim());
    if (typeof raw === 'number') return wire[raw] || null;
    if (typeof raw !== 'string') return null;
    const name = raw.trim().toUpperCase().replace(/\+/g, '_PLUS').replace(/[\s-]+/g, '_');
    if (/^SPORT_?PLUS(?:_|$)/.test(name)) return 'sport_plus';
    if (/^COMFORT_?PLUS(?:_|$)/.test(name)) return 'comfort_plus';
    if (name.indexOf('SPORT') === 0) return 'sport';
    if (name.indexOf('COMFORT') === 0 || name.indexOf('ADAPTIVE') === 0) return 'comfort';
    if (name.indexOf('ECO') === 0) return 'eco';
    return null;
}

function shouldPause(value, telemetry) {
    const mask = pauseMask(value), t = telemetry || {};
    const mode = driveModeDetailOf(t.driveModeDetail) || driveModeDetailOf(t.driveMode);
    const bit = mode === 'sport' ? SPORT : mode === 'sport_plus' ? SPORT_PLUS : mode === 'comfort_plus' ? COMFORT_PLUS : 0;
    const manual = t.program === 'M' || t.mdriveProgram === 'M' || t.stage === 'M';
    return Boolean((mask & bit) || (manual && (mask & MANUAL)));
}

module.exports = { SPORT, SPORT_PLUS, COMFORT_PLUS, MANUAL, pauseMask, driveModeDetailOf, shouldPause };
