import assert from 'node:assert/strict';
import { buildKids, mascotSvg, readingState, connInfo } from '../js/kids.js';
import { KID_LIMITS } from '../js/config.js';

const now = 1_800_000_000_000;
const rec = (value, age = 1000) => ({ ok: true, value, ts: now - age });
const SUP = ['0D', '0C', '05', '42', '04', '5A'];
const card = (d, id) => d.cards.find((c) => c.id === id);

// Offline: Nexy is offline whatever the last values were; nothing is invented.
let d = buildKids({ latest: {}, now, conn: 'disconnected', supported: SUP });
assert.equal(d.mood, 'offline');
assert.match(d.line, /offline/);
assert.equal(d.conn.label, 'Offline');
assert.equal(card(d, 'speed').value, null);
assert.equal(card(d, 'speed').status, 'No reading');
assert.equal(card(d, 'fuel').value, null, 'no trip, no fuel number');
assert.equal(card(d, 'worry').status, 'Not checked yet');
assert.equal(connInfo('error').label, 'Need help');

// Connected, no readings yet: waiting.
d = buildKids({ latest: {}, now, conn: 'connected', supported: SUP });
assert.equal(d.mood, 'waiting');

// Normal warm idle (the real 20 Dec values): happy, all measured, real units.
const idle = { '0D': rec(0), '0C': rec(799), '05': rec(84), '42': rec(14.2), '04': rec(20), '5A': rec(0) };
d = buildKids({ latest: idle, now, conn: 'connected', supported: SUP });
assert.equal(d.mood, 'happy');
assert.equal(card(d, 'rpm').value, 799); assert.equal(card(d, 'rpm').unit, 'RPM'); assert.equal(card(d, 'rpm').status, 'Calm');
assert.equal(card(d, 'temp').status, 'Cozy'); assert.equal(card(d, 'temp').badge, 'measured');
assert.equal(card(d, 'volt').status, 'Strong'); assert.equal(card(d, 'volt').value, 14.2);
assert.equal(card(d, 'speed').status, 'Stopped');
assert.equal(card(d, 'work').status, 'Light work');

// Stale reading: shown with its time, marked stale, value still the real last one.
d = buildKids({ latest: { ...idle, '05': rec(84, KID_LIMITS.staleAfterMs + 5000) }, now, conn: 'connected', supported: SUP });
assert.equal(card(d, 'temp').state, 'stale'); assert.equal(card(d, 'temp').value, 84);

// Hot engine -> warm mood, warn level. Limits come from config, not hardcoded.
d = buildKids({ latest: { ...idle, '05': rec(KID_LIMITS.coolant.hot + 1) }, now, conn: 'connected', supported: SUP });
assert.equal(d.mood, 'warm'); assert.equal(card(d, 'temp').level, 'warn');
d = buildKids({ latest: { ...idle, '05': rec(105) }, now, conn: 'connected', supported: SUP, limits: { ...KID_LIMITS, coolant: { cold: 60, warm: 100, hot: 110 } } });
assert.equal(d.mood, 'happy', '105 °C is only warm with these limits'); assert.equal(card(d, 'temp').level, 'attn');

// Low voltage, engine off -> sleepy.
d = buildKids({ latest: { '0C': rec(0), '42': rec(11.8) }, now, conn: 'connected', supported: SUP });
assert.equal(d.mood, 'sleepy'); assert.equal(card(d, 'volt').status, 'Sleepy');
// 12.6 V with engine off is fine (it is not judged by the running range).
d = buildKids({ latest: { '0C': rec(0), '42': rec(12.6) }, now, conn: 'connected', supported: SUP });
assert.equal(card(d, 'volt').status, 'Strong');

// Stored (old) code only: NOT a worry. Pending or warning light: worry.
d = buildKids({ latest: idle, now, conn: 'connected', supported: SUP, health: { ts: now, stored: ['P1101'], pending: [], mil: false } });
assert.equal(d.mood, 'happy'); assert.equal(card(d, 'worry').status, 'Nothing new to check');
d = buildKids({ latest: idle, now, conn: 'connected', supported: SUP, health: { ts: now, stored: [], pending: ['P0380'], mil: false } });
assert.equal(d.mood, 'worried'); assert.match(card(d, 'worry').status, /grown-up/);
assert.match(card(d, 'worry').why, /does not mean the car is broken/);
d = buildKids({ latest: idle, now, conn: 'connected', supported: SUP, health: { ts: now, stored: ['P1101'], pending: [], mil: true } });
assert.equal(d.mood, 'worried');

// Unsupported reading: says so, no number.
d = buildKids({ latest: idle, now, conn: 'connected', supported: ['0D', '42'] });
assert.equal(card(d, 'rpm').badge, 'na'); assert.equal(card(d, 'rpm').status, 'Not on this car'); assert.equal(card(d, 'rpm').value, null);

// Trip: fuel, distance and stars are estimates; badges never shame.
const trip = { start: now - 20 * 60000, end: now, distanceKm: 8, fuelL: 0.5, kmL: 16, avgSpeed: 30, eco: 92, hardAccel: 0, hardBrake: 1, overspeedS: 0 };
d = buildKids({ latest: idle, now, conn: 'connected', supported: SUP, trip });
assert.equal(card(d, 'fuel').title, 'Fuel drank this trip');
for (const id of ['fuel', 'trip', 'stars']) assert.equal(card(d, id).badge, 'estimate', id);
assert.equal(card(d, 'stars').value, 5); assert.equal(d.mood, 'excited');
assert.deepEqual(card(d, 'stars').badges.map((b) => b.won), [true, false, true]);
assert.match(card(d, 'stars').why, /not a safety rating/);
d = buildKids({ latest: idle, now, conn: 'connected', supported: SUP, trip: { ...trip, eco: 40 } });
assert.equal(card(d, 'stars').status, 'Try again next trip');

// Overspeed uses the Settings value.
d = buildKids({ latest: { ...idle, '0D': rec(110) }, now, conn: 'connected', supported: SUP, overspeedKmh: 100 });
assert.equal(card(d, 'speed').level, 'warn'); assert.match(card(d, 'speed').status, /Grown-up check/);

// Mascot: one SVG per face, labelled for screen readers.
for (const f of ['happy', 'excited', 'warm', 'sleepy', 'worried', 'offline']) assert.match(mascotSvg(f, 'Nexy'), /role="img" aria-label="Nexy"/);
assert.equal(readingState({ ok: false }, now).state, 'none');
console.log('kids tests passed');
