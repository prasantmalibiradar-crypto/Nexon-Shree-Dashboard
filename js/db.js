// On-phone storage (IndexedDB). Versioned schema; every upgrade step is kept so old data migrates.
export const DB_NAME = 'nexon';
export const DB_VERSION = 1;
export const STORES = ['telemetry', 'sessions', 'trips', 'fillups', 'dtcs', 'freezeFrames', 'logs', 'pidInventory', 'kv'];

const UPGRADES = {
  1(db) {
    const t = db.createObjectStore('telemetry', { keyPath: 'id', autoIncrement: true });
    t.createIndex('ts', 'ts'); t.createIndex('session', 'session'); t.createIndex('pid_ts', ['pid', 'ts']);
    db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('start', 'start');
    db.createObjectStore('trips', { keyPath: 'id' }).createIndex('start', 'start');
    db.createObjectStore('fillups', { keyPath: 'id', autoIncrement: true }).createIndex('ts', 'ts');
    db.createObjectStore('dtcs', { keyPath: 'id', autoIncrement: true }).createIndex('ts', 'ts');
    db.createObjectStore('freezeFrames', { keyPath: 'id', autoIncrement: true }).createIndex('ts', 'ts');
    db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true }).createIndex('ts', 'ts');
    db.createObjectStore('pidInventory', { keyPath: 'key' });
    db.createObjectStore('kv', { keyPath: 'key' });
  },
};

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });

export class Store {
  constructor(idb = globalThis.indexedDB) { this.idb = idb; this.db = null; this.buffer = []; this.timer = null; }

  async open() {
    if (this.db) return this.db;
    const r = this.idb.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = (e) => {
      for (let v = e.oldVersion + 1; v <= DB_VERSION; v++) UPGRADES[v](r.result);
    };
    this.db = await req(r);
    return this.db;
  }

  async put(store, value) { const tx = this.db.transaction(store, 'readwrite'); const k = await req(tx.objectStore(store).put(value)); await done(tx); return k; }
  async get(store, key) { return req(this.db.transaction(store).objectStore(store).get(key)); }
  async all(store) { return req(this.db.transaction(store).objectStore(store).getAll()); }
  async count(store) { return req(this.db.transaction(store).objectStore(store).count()); }
  async clear(store) { const tx = this.db.transaction(store, 'readwrite'); tx.objectStore(store).clear(); await done(tx); }
  async del(store, key) { const tx = this.db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); await done(tx); }

  // Telemetry is buffered and written every few seconds in one transaction.
  addReading(rec) {
    this.buffer.push(rec);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 5000);
  }
  async flush() {
    clearTimeout(this.timer); this.timer = null;
    if (!this.buffer.length || !this.db) return 0;
    const batch = this.buffer.splice(0);
    const tx = this.db.transaction('telemetry', 'readwrite');
    const os = tx.objectStore('telemetry');
    for (const r of batch) os.add(r);
    await done(tx);
    return batch.length;
  }

  async recent(store, n = 20, index = 'start') {
    const out = [];
    const tx = this.db.transaction(store);
    const src = index ? tx.objectStore(store).index(index) : tx.objectStore(store);
    await new Promise((res, rej) => {
      const c = src.openCursor(null, 'prev');
      c.onsuccess = () => { const cur = c.result; if (cur && out.length < n) { out.push(cur.value); cur.continue(); } else res(); };
      c.onerror = () => rej(c.error);
    });
    return out;
  }

  // Latest stored value for each PID (to show after a restart).
  async lastValues(pids) {
    const out = {};
    const tx = this.db.transaction('telemetry');
    const idx = tx.objectStore('telemetry').index('pid_ts');
    for (const pid of pids) {
      const v = await new Promise((res, rej) => {
        const c = idx.openCursor(IDBKeyRange.bound([pid, 0], [pid, Infinity]), 'prev');
        c.onsuccess = () => res(c.result ? c.result.value : null);
        c.onerror = () => rej(c.error);
      });
      if (v) out[pid] = v;
    }
    return out;
  }

  async telemetryRange(from = 0, to = Infinity) {
    return req(this.db.transaction('telemetry').objectStore('telemetry').index('ts').getAll(IDBKeyRange.bound(from, to)));
  }

  // Delete telemetry and logs older than `days`.
  async prune(days) {
    const cutoff = Date.now() - days * 86400000;
    let n = 0;
    for (const store of ['telemetry', 'logs']) {
      const tx = this.db.transaction(store, 'readwrite');
      const c = tx.objectStore(store).index('ts').openCursor(IDBKeyRange.upperBound(cutoff));
      c.onsuccess = () => { const cur = c.result; if (cur) { cur.delete(); n++; cur.continue(); } };
      await done(tx);
    }
    return n;
  }

  async backup(extra = {}) {
    const data = {};
    for (const s of STORES) data[s] = await this.all(s);
    return { app: 'nexon-dashboard', schema: DB_VERSION, exportedAt: new Date().toISOString(), ...extra, data };
  }

  async restore(obj) {
    if (!obj || obj.app !== 'nexon-dashboard' || typeof obj.data !== 'object') throw new Error('Not a Nexon dashboard backup file');
    if (obj.schema > DB_VERSION) throw new Error(`Backup is from a newer app version (schema ${obj.schema})`);
    const tx = this.db.transaction(STORES, 'readwrite');
    for (const s of STORES) {
      const os = tx.objectStore(s); os.clear();
      for (const row of obj.data[s] || []) os.put(row);
    }
    await done(tx);
    return Object.fromEntries(STORES.map((s) => [s, (obj.data[s] || []).length]));
  }
}

// CSV helpers. Values are quoted so commas in names can't break columns.
export function toCsv(rows, cols) {
  const q = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => q(typeof c === 'function' ? c(r) : r[c])).join(','))].join('\n');
}

export function telemetryCsv(rows) {
  const out = rows.map((r) => ({ ...r, time: new Date(r.ts).toISOString(), value: typeof r.value === 'number' ? Math.round(r.value * 1000) / 1000 : r.value }));
  return toCsv(out, ['time', 'pid', 'name', 'value', 'unit', 'raw', 'type', 'confidence', 'session']);
}
