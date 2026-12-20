// Needs: npm i fake-indexeddb (dev only)
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { Store, telemetryCsv } from '../js/db.js';
const s = new Store(); await s.open();
const now = Date.now();
await s.put('sessions', { id: 's1', start: now - 60000, end: now, samples: 3 });
for (const [pid, v, ts] of [['0C', 792, now - 2000], ['0C', 801, now - 1000], ['05', 57, now - 1500], ['0C', 700, now - 400 * 86400000]])
  s.addReading({ pid, name: 'x', value: v, unit: 'u', raw: '41..', ts, type: 'measured', confidence: 'high', session: 's1' });
assert.equal(await s.flush(), 4);
const last = await s.lastValues(['0C', '05', '10']);
assert.equal(last['0C'].value, 801); assert.equal(last['05'].value, 57); assert.ok(!last['10']);
assert.equal(await s.prune(365), 1);
assert.equal(await s.count('telemetry'), 3);
const b = await s.backup({ settings: { a: 1 } });
await s.clear('telemetry'); assert.equal(await s.count('telemetry'), 0);
const r = await s.restore(JSON.parse(JSON.stringify(b)));
assert.equal(r.telemetry, 3); assert.equal(await s.count('telemetry'), 3);
const csv = telemetryCsv(await s.telemetryRange());
assert.ok(csv.startsWith('time,pid,name,value')); console.log(csv.split('\n').length - 1, 'csv rows');
assert.equal((await s.recent('sessions', 5))[0].id, 's1');
await assert.rejects(() => s.restore({ app: 'other' }));
console.log('db ok');
