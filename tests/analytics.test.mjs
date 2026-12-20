import assert from 'node:assert/strict';
import { fuelRateLph, TripTracker, learnGears, gearFor, calibrate } from '../js/analytics.js';
const idle = fuelRateLph(799, 9); console.log('idle L/h', idle.toFixed(2));
assert.ok(idle > 0.3 && idle < 1.2);
assert.equal(fuelRateLph(1900, -5), 0);
// Simulate: 60 s idle, accelerate to 60 km/h in 3rd-like ratio, cruise 10 min, brake hard.
const tr = new TripTracker({ start: 0 });
let ts = 0;
const step = (v, rpm, tq) => { ts += 1000; tr.feed('0C', rpm, ts); tr.feed('62', tq, ts); tr.feed('0D', v, ts); };
for (let i = 0; i < 60; i++) step(0, 800, 9);
for (let v = 0; v <= 60; v += 5) step(v, 1200 + v * 20, 45);
for (let i = 0; i < 600; i++) step(60, 1800, 30);
step(45, 1400, -5); step(30, 1100, -5); step(10, 900, -5); step(0, 800, 9);
const s = tr.summary();
console.log({ km: s.distanceKm.toFixed(2), L: s.fuelL.toFixed(3), kmL: s.kmL.toFixed(1), idleS: s.idleS, hardBrake: s.hardBrake, hardAccel: s.hardAccel, eco: s.eco });
assert.ok(Math.abs(s.distanceKm - 10.2) < 0.4);
assert.ok(s.hardBrake >= 1); assert.ok(s.idleS >= 59);
// Gears
const ratios = []; for (const g of [8, 15, 24, 33, 42, 50]) for (let i = 0; i < 100; i++) ratios.push(g + (Math.random() - 0.5));
const c = learnGears(ratios); console.log('gears', c);
assert.equal(gearFor(c, 60, 1800), 4); assert.equal(gearFor(c, 20, 2500), 1);
// Calibration: app says raw 1 L per 30 km; actually 1 L per 15 km -> factor 2.
const cal = calibrate([{ ts: 0, litres: 40, odometerKm: 1000, full: true }, { ts: 10, litres: 20, odometerKm: 1300, full: true }], [{ start: 5, distanceKm: 300, fuelLRaw: 10 }]);
assert.equal(Math.round(cal.factor * 100) / 100, 2); console.log('calibration ok');

// Distance still counts when speed readings are up to 15 s apart (busy K-line), not beyond.
{
  const { TripTracker } = await import('../js/analytics.js');
  const tr = new TripTracker({ start: 0 });
  tr.feed('0D', 36, 0); tr.feed('0D', 36, 10000);   // 10 s at 36 km/h = 0.1 km
  if (Math.abs(tr.t.distanceKm - 0.1) > 1e-9) throw new Error('10 s gap distance ' + tr.t.distanceKm);
  tr.feed('0D', 36, 40000);                          // 30 s gap: not counted
  if (Math.abs(tr.t.distanceKm - 0.1) > 1e-9) throw new Error('30 s gap counted');
  console.log('distance gap test passed');
}
