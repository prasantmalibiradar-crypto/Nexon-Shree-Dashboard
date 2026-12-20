// Live poller. Polls only PIDs the car reported as supported, one at a time,
// paced for K-line (~250 ms per request). Slows down 5x when the engine is off.
import { decodeReading, PIDS } from './pids.js';
import { POLLING } from './config.js';

// Interval per PID in ms (engine running). Order = priority on ties.
export const LIVE_PLAN = [
  ['0C', 1000], ['0D', 1000],                       // RPM, speed (distance, gear)
  ['62', 2000],                                     // torque (fuel model)
  ['5A', 3000], ['0B', 4000], ['10', 4000], ['04', 8000], // pedal, MAP, MAF, load
  ['05', 10000], ['23', 10000], ['2C', 10000], ['42', 10000], ['0F', 10000],
  ['33', 30000], ['21', 60000], ['31', 60000], ['1F', 30000], ['30', 120000], ['4D', 120000], ['4E', 120000],
];
const ADAPTER_VOLT_MS = 15000; // ATRV is answered by the adapter, not the ECU

export class Poller {
  constructor(elm, log) {
    this.elm = elm; this.log = log;
    this.latest = {};           // pid -> record {pid, raw, value, unit, ts, type, confidence, name}
    this.history = [];          // recent records (in memory; Phase 6 stores them)
    this.running = false;
    this.listeners = [];
    this.nextDue = {};
    this.fails = {};
    this.plan = [];
    this.stats = { requests: 0, errors: 0, startedAt: 0 };
  }
  on(fn) { this.listeners.push(fn); }
  emit(r) { this.listeners.forEach((fn) => fn(r)); }

  setSupported(pids) {
    const sup = new Set(pids);
    this.plan = LIVE_PLAN.filter(([p]) => sup.has(p) && PIDS[p]);
    this.log.add('info', `Live plan: ${this.plan.map(([p]) => p).join(' ')}`);
  }

  engineOff() {
    const rpm = this.latest['0C'];
    return rpm && rpm.ok && rpm.value < 100;
  }

  pickNext(now) {
    let best = null, bestLate = -Infinity;
    const factor = this.engineOff() ? POLLING.engineOffFactor : 1;
    for (const [pid, every] of this.plan) {
      const due = this.nextDue[pid] ?? 0;
      const late = now - due;
      if (late >= 0 && late > bestLate) { best = [pid, every * factor]; bestLate = late; }
    }
    if ((this.nextDue.RV ?? 0) <= now && (!best || bestLate < 2000)) return ['RV', ADAPTER_VOLT_MS];
    return best;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.stats.startedAt = Date.now();
    this.log.add('info', 'Live polling started');
    while (this.running) {
      const now = Date.now();
      const next = this.pickNext(now);
      if (!next) { await new Promise((r) => setTimeout(r, 100)); continue; }
      const [pid, every] = next;
      try {
        if (pid === 'RV') {
          const r = await this.elm.send('ATRV');
          const m = r.text.match(/(\d+(\.\d+)?)\s*V/i);
          const rec = { pid: 'ATRV', name: 'Battery at adapter', raw: r.text, ok: !!m, value: m ? +m[1] : null, unit: 'V', ts: r.ts, type: 'measured', confidence: m ? 'high' : 'none' };
          this.store('RV', rec);
          this.nextDue.RV = Date.now() + every;
          continue;
        }
        const r = await this.elm.send('01' + pid, 2500);
        this.stats.requests++;
        const rec = decodeReading(pid, r.text, r.ts);
        rec.ms = r.ms;
        if (!rec.ok) {
          this.stats.errors++;
          this.fails[pid] = (this.fails[pid] || 0) + 1;
          // Back off a PID that keeps failing so it can't hog the slow K-line bus.
          this.nextDue[pid] = Date.now() + (this.fails[pid] >= 3 ? 60000 : every);
          if (this.fails[pid] === 3) this.log.add('warn', `PID ${pid} failed 3 times (${rec.error}); retrying once a minute`);
        } else {
          this.fails[pid] = 0;
          this.nextDue[pid] = Date.now() + every;
        }
        this.store(pid, rec);
      } catch (e) {
        if (!this.running) break;
        this.log.add('error', `Polling stopped: ${e.message}`);
        this.running = false;
        this.emit({ type: 'stopped', reason: e.message });
        break;
      }
    }
  }

  store(key, rec) {
    if (rec.ok || !this.latest[key]) this.latest[key] = rec;
    else this.latest[key] = { ...this.latest[key], lastError: rec.error, lastErrorTs: rec.ts };
    this.history.push(rec);
    if (this.history.length > 5000) this.history.splice(0, 1000);
    this.emit({ type: 'reading', key, rec });
  }

  stop(reason = 'stopped by you') {
    if (this.running) this.log.add('info', `Live polling stopped: ${reason}`);
    this.running = false;
  }

  // Is a value fresh? Stale if older than 3x its interval (min 5 s).
  ageState(key, now = Date.now()) {
    const rec = this.latest[key];
    if (!rec || !rec.ok) return 'none';
    const plan = this.plan.find(([p]) => p === key);
    const every = key === 'RV' ? ADAPTER_VOLT_MS : plan ? plan[1] * (this.engineOff() ? POLLING.engineOffFactor : 1) : 10000;
    return now - rec.ts > Math.max(POLLING.staleAfterMs, every * 3) ? 'stale' : 'live';
  }
}

// Initialise the adapter for this car. Tries K-line fast init (A5, measured) first, then auto.
export async function initForCar(elm, log) {
  for (const c of ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) await elm.send(c, c === 'ATZ' ? 5000 : undefined);
  for (const proto of ['ATSP5', 'ATSP0']) {
    await elm.send(proto);
    const r = await elm.send('0100', 15000).catch((e) => ({ text: e.message }));
    const flat = (r.text || '').replace(/\s/g, '').toUpperCase();
    if (flat.includes('4100')) {
      log.add('info', `ECU answered with ${proto}`);
      return flat;
    }
    log.add('warn', `${proto}: ECU did not answer (${r.text})`);
  }
  throw new Error('ECU did not answer. Is the ignition ON?');
}
