import assert from 'node:assert/strict';
import { analyze, answer, toFrames, expectedMafGs, cloudRequest, askCloud, topicsFor, CLOUD } from '../js/assistant.js';

// Health as read in the car on 20 Dec 2026: MIL off, stored P1101, nothing pending, no Mode 0A.
const health = { ts: Date.parse('2026-12-20T16:40:00+05:30'), mil: false, stored: ['P1101'], pending: [], permanent: null,
  freeze: { code: 'P1101', values: [{ pid: '0D', name: 'Vehicle speed', value: 96, unit: 'km/h' }, { pid: '10', name: 'MAF', value: 10.96, unit: 'g/s' }] } };
const now = Date.parse('2026-12-20T17:00:00+05:30');

// 1) Idle-only data like the first live session (799 rpm, 14.2 V, 57 °C, 225 bar, MAF 8.8, MAP 95 = baro).
const rows = [];
const t0 = now - 10 * 60000;
for (let i = 0; i < 120; i++) {
  const ts = t0 + i * 1000;
  for (const [pid, value] of [['0C', 799], ['0D', 0], ['42', 14.2], ['05', 57 + i / 20], ['23', 22500], ['10', 8.8], ['0B', 95], ['33', 95], ['0F', 30], ['2C', 35], ['04', 20]]) rows.push({ pid, value, ts, ok: true });
}
const F = analyze({ health, rows, trips: [], fillups: [], settings: { fuelFactor: 1 }, now });
const by = (t, k) => F.filter((f) => f.topic === t && (!k || f.kind === k));
assert.equal(by('codes', 'confirmed').length, 1);
assert.match(by('codes', 'confirmed')[0].title, /P1101/);
assert.ok(by('codes', 'confirmed')[0].evidence.some((e) => /Freeze frame/.test(e)));
assert.equal(by('battery', 'ok').length, 1, 'charging 14.2 V is normal');
assert.equal(by('rail', 'ok').length, 1, '225 bar idle is normal');
assert.equal(by('airflow', 'unknown').length, 1, 'idle MAF with EGR open is not judged');
assert.equal(by('boost', 'unknown').length, 1, 'no high-load data yet');
assert.equal(by('economy', 'unknown').length, 1);
assert.equal(by('coolant', 'unknown').length, 1, 'not warmed up in 2 min');
assert.ok(!F.some((f) => /clear/i.test(f.detail) && !/never|not|only/i.test(f.detail)), 'no advice to clear codes');

// 2) A drive with low MAF, low boost and low charging voltage.
const rows2 = [];
const t1 = now - 30 * 60000;
for (let i = 0; i < 600; i++) {
  const ts = t1 + i * 3000;
  const rpm = 2400, map = 120, iat = 35;
  const exp = expectedMafGs(rpm, map, iat);
  for (const [pid, value] of [['0C', rpm], ['0D', 70], ['42', 12.9], ['05', 64], ['23', 90000], ['10', exp * 0.55], ['0B', map], ['33', 95], ['0F', iat], ['2C', 0], ['04', 85], ['5A', 80]]) rows2.push({ pid, value, ts, ok: true });
}
const F2 = analyze({ health: { ...health, stored: [] }, rows: rows2, now });
const k2 = (t) => F2.filter((f) => f.topic === t).map((f) => f.kind);
assert.deepEqual(k2('airflow'), ['possible']);
assert.deepEqual(k2('boost'), ['possible'], '25 kPa boost at full load is low');
assert.ok(k2('battery').includes('possible'));
assert.ok(k2('coolant').includes('possible'), '30 min running and still 64 °C');
assert.deepEqual(k2('codes'), ['ok']);

// 3) Expected MAF sanity: ~1.5 L at 2000 rpm, 100 kPa, 25 °C → ~24.8 g/s (matches the ~22-25 g/s estimate for the P1101 freeze frame).
assert.ok(Math.abs(expectedMafGs(2000, 100, 25) - 24.8) < 0.5);

// 4) Questions.
const a1 = answer('Can I clear the codes?', F);
assert.match(a1.notes[0], /never clears codes/);
const a2 = answer('Is the battery charging?', F);
assert.deepEqual(a2.topics.slice(0, 1), ['battery']);
assert.equal(a2.groups.ok[0].topic, 'battery');
const a3 = answer('Why is my mileage low?', F);
assert.ok(a3.topics.includes('economy') && a3.topics.includes('airflow'));
const a4 = answer('What does P0299 mean?', F);
assert.ok(a4.notes.some((n) => /P0299 is not in your last code read/.test(n)));
assert.ok(a4.groups.confirmed.some((f) => f.code === 'P1101'));
const a5 = answer('remap for more power', F);
assert.ok(a5.notes.some((n) => /read-only/.test(n)));
const a6 = answer('Is my car OK?', F);
assert.equal(a6.topics.length, 9);
const a7 = answer('airbag light is on', F);
assert.ok(a7.notes.some((n) => /Tata service centre/.test(n)));
const a8 = answer('blah', F);
assert.equal(a8.matched, false);
assert.deepEqual(topicsFor('Is the turbo OK?'), ['boost']);

// 5) Frames carry slow PIDs forward.
const fr = toFrames([{ pid: '33', value: 95, ts: 0, ok: true }, { pid: '0B', value: 150, ts: 9000, ok: true }]);
assert.equal(fr[1]['33'], 95);

// 6) Cloud request shape and fallback on error (no network: mocked fetch).
const body = cloudRequest('Is the turbo OK?', F, { odometerKm: 190881 });
assert.equal(body.model, 'claude-opus-5-5');
assert.equal(body.fallbacks, 'default');
assert.ok(!('thinking' in body) && !('temperature' in body));
assert.match(body.system, /Never suggest clearing codes/);
assert.ok(!/"(lat|lng|gps)"/i.test(body.messages[0].content), 'no location sent');
let seen;
const ok = await askCloud('k', 'q', F, {}, async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Confirmed faults: P1101' }] }) }; });
assert.equal(ok.text, 'Confirmed faults: P1101');
assert.equal(seen.url, CLOUD.url);
assert.equal(seen.init.headers['anthropic-dangerous-direct-browser-access'], 'true');
assert.equal(seen.init.headers['x-api-key'], 'k');
await assert.rejects(askCloud('k', 'q', F, {}, async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid x-api-key' } }) })), /401: invalid x-api-key/);
await assert.rejects(askCloud('k', 'q', F, {}, async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'refusal', content: [] }) })), /declined/);
await assert.rejects(askCloud('', 'q', F), /No API key/);

console.log(JSON.stringify(a3.groups.unknown.map((f) => f.title)));
console.log(JSON.stringify(F2.filter((f) => f.kind === 'possible').map((f) => [f.title, f.evidence.join(' | ')]), null, 1));
console.log('assistant ok');
