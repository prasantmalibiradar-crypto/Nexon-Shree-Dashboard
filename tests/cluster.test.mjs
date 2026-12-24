import assert from 'node:assert/strict';
import { angleFor, SWEEP, SMALL, lamps, dialSvg, DIALS } from '../js/cluster.js';

// Needles: zero and no-reading both park at the start; values are clamped to the scale.
assert.equal(angleFor(0, 0, 5000), SWEEP.a0);
assert.equal(angleFor(null, 0, 5000), SWEEP.a0, 'no reading = needle parked');
assert.equal(angleFor(5000, 0, 5000), SWEEP.a1);
assert.equal(angleFor(9000, 0, 5000), SWEEP.a1, 'clamped at the top');
assert.equal(angleFor(2500, 0, 5000), (SWEEP.a0 + SWEEP.a1) / 2);
assert.equal(angleFor(40, 40, 120, SMALL.a0, SMALL.a1), SMALL.a0);

// Dials draw their ticks and the high-rpm zone from config.
const rpm = dialSvg('rpm', 'temp');
assert.equal((rpm.match(/class="num/g) || []).length, 6, '0–5 ×1000 rpm');
assert.match(rpm, /warnarc/); assert.match(rpm, /data-small="temp"/);
assert.equal((dialSvg('speed', 'volt').match(/class="num/g) || []).length, DIALS.speed.max / DIALS.speed.major + 1);

const by = (ls) => Object.fromEntries(ls.map((l) => [l.id, l.state]));
// Nothing read yet: lamps are unknown, never "on".
assert.deepEqual(by(lamps({ rpm: null, speed: null, coolant: null, volt: null, mil: null, pending: 0 })), { mil: 'unknown', batt: 'unknown', temp: 'unknown' });
// Warm idle like 24 Dec (782 rpm, 14.2 V, 84 °C), stored P1101 only, light off: all quiet.
assert.deepEqual(by(lamps({ rpm: 782, speed: 0, coolant: 84, volt: 14.2, mil: false, pending: 0, overspeedKmh: 100 })), { mil: 'off', batt: 'off', temp: 'off' });
// Engine running but not charging -> battery lamp; engine off at 12.5 V is fine.
assert.equal(by(lamps({ rpm: 800, coolant: 84, volt: 12.4, mil: false, pending: 0 })).batt, 'on');
assert.equal(by(lamps({ rpm: 0, coolant: 30, volt: 12.5, mil: false, pending: 0 })).batt, 'off');
// Hot, cold, check-engine, pending, over speed.
assert.equal(by(lamps({ rpm: 900, coolant: 110, volt: 14, mil: false, pending: 0 })).temp, 'on');
assert.equal(by(lamps({ rpm: 900, coolant: 45, volt: 14, mil: false, pending: 0 })).cold, 'on');
const all = by(lamps({ rpm: 2000, speed: 110, coolant: 90, volt: 14, mil: true, pending: 1, overspeedKmh: 100 }));
assert.equal(all.mil, 'on'); assert.equal(all.pending, 'on'); assert.equal(all.over, 'on');
// No fuel, door, belt, ABS or airbag lamps: the car does not send them.
for (const id of ['fuel', 'door', 'belt', 'abs', 'airbag']) assert.ok(!(id in all));
console.log('cluster tests passed');
