// Web Bluetooth + ELM327 layer for the Vgate iCar Pro BLE ("IOS-Vlink").
// Every command passes the read-only guard (safety.js) before it is written.

import { ADAPTER, POLLING } from './config.js';
import { assertSafe } from './safety.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

export class Log {
  constructor(max = 2000) { this.items = []; this.max = max; this.listeners = []; }
  add(kind, text, extra) {
    const e = { ts: Date.now(), kind, text: String(text), ...(extra || {}) };
    this.items.push(e);
    if (this.items.length > this.max) this.items.shift();
    this.listeners.forEach((fn) => fn(e));
    return e;
  }
  on(fn) { this.listeners.push(fn); }
  toText() {
    return this.items.map((e) => `${new Date(e.ts).toISOString()} [${e.kind}] ${e.text}`).join('\n');
  }
}

export function bluetoothSupport() {
  if (!('bluetooth' in navigator)) return { ok: false, reason: 'This browser has no Web Bluetooth. Use Chrome on Android, opened from the installed Nexon icon or github.io link (not inside another app).' };
  if (!window.isSecureContext) return { ok: false, reason: 'Page is not on HTTPS.' };
  return { ok: true };
}

export class Elm {
  constructor(log) {
    this.log = log;
    this.device = null;
    this.rx = null;
    this.tx = null;
    this.buf = '';
    this.pending = null;
    this.queue = Promise.resolve();
    this.onState = () => {};
    this.state = 'disconnected';
    this.uuids = null;
  }

  setState(s, why) {
    this.state = s;
    this.log.add('state', why ? `${s}: ${why}` : s);
    this.onState(s);
  }

  async pick(showAll = false) {
    const optionalServices = ADAPTER.candidateServices.map((c) => c.service);
    const opts = showAll
      ? { acceptAllDevices: true, optionalServices }
      : { filters: ADAPTER.bleNamePrefixes.map((p) => ({ namePrefix: p })), optionalServices };
    this.log.add('info', `Opening Bluetooth picker (${showAll ? 'all devices' : 'Vlink/OBD names'})`);
    this.device = await navigator.bluetooth.requestDevice(opts);
    this.log.add('info', `Picked "${this.device.name || '(no name)'}"`);
    this.device.addEventListener('gattserverdisconnected', () => this.handleDrop());
    return this.device;
  }

  async connect() {
    if (!this.device) throw new Error('No adapter picked');
    this.setState('connecting');
    const gatt = await withTimeout(this.device.gatt.connect(), 10000, 'GATT connect timed out. Is Car Scanner or another app still connected to the adapter?');
    this.log.add('info', 'GATT connected');
    await this.findChannel(gatt);
    await this.rx.startNotifications();
    this.rx.addEventListener('characteristicvaluechanged', (ev) => this.onData(ev.target.value));
    this.setState('connected');
  }

  async findChannel(gatt) {
    for (const c of ADAPTER.candidateServices) {
      let svc;
      try { svc = await gatt.getPrimaryService(c.service); } catch { continue; }
      this.log.add('info', `Found service ${c.service}`);
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        const p = ch.properties;
        this.log.add('info', `  char ${ch.uuid} notify=${p.notify} indicate=${p.indicate} write=${p.write} writeNoResp=${p.writeWithoutResponse}`);
      }
      const rx = chars.find((ch) => ch.properties.notify || ch.properties.indicate);
      const tx = chars.find((ch) => ch.properties.write || ch.properties.writeWithoutResponse);
      if (rx && tx) {
        this.rx = rx; this.tx = tx;
        this.uuids = { service: c.service, notify: rx.uuid, write: tx.uuid };
        this.log.add('info', `Using notify ${rx.uuid}, write ${tx.uuid}`);
        return;
      }
    }
    throw new Error('None of the known adapter services were found. Send the log so the right UUID can be added.');
  }

  onData(view) {
    const s = dec.decode(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
    this.buf += s;
    if (this.buf.includes('>') && this.pending) {
      const text = this.buf.slice(0, this.buf.indexOf('>'));
      this.buf = this.buf.slice(this.buf.indexOf('>') + 1);
      const p = this.pending; this.pending = null;
      p.resolve(text);
    }
  }

  // Send one command and wait for the ">" prompt. Serialised; never overlaps.
  send(cmd, timeoutMs = POLLING.commandTimeoutMs) {
    const run = async () => {
      assertSafe(cmd);
      if (this.state !== 'connected') throw new Error('Not connected');
      for (let attempt = 0; attempt <= POLLING.retries; attempt++) {
        this.buf = '';
        const t0 = performance.now();
        const reply = new Promise((resolve, reject) => { this.pending = { resolve, reject }; });
        const bytes = enc.encode(cmd + '\r');
        if (this.tx.properties.writeWithoutResponse) await this.tx.writeValueWithoutResponse(bytes);
        else await this.tx.writeValueWithResponse(bytes);
        this.log.add('tx', cmd);
        try {
          const text = await withTimeout(reply, timeoutMs, 'timeout');
          const ms = Math.round(performance.now() - t0);
          const clean = text.replace(/\r+/g, ' ').replace(/\s+/g, ' ').trim();
          this.log.add('rx', `${clean} (${ms} ms)`);
          await sleep(POLLING.minGapMs);
          return { cmd, raw: text, text: clean, ms, ts: Date.now() };
        } catch (e) {
          this.pending = null;
          this.log.add('warn', `${cmd}: no reply in ${timeoutMs} ms (try ${attempt + 1}/${POLLING.retries + 1})`);
          if (attempt === POLLING.retries) throw new Error(`${cmd}: no reply from adapter`);
          await sleep(300 * (attempt + 1));
        }
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  handleDrop() {
    if (this.pending) { this.pending.reject(new Error('disconnected')); this.pending = null; }
    this.setState('disconnected', 'adapter dropped (ignition off, sleep, or out of range)');
  }

  async reconnect(signal) {
    for (const wait of POLLING.reconnectBackoffMs) {
      if (signal?.aborted) return false;
      this.log.add('info', `Reconnecting in ${wait / 1000} s`);
      await sleep(wait);
      try { await this.connect(); return true; } catch (e) { this.log.add('warn', `Reconnect failed: ${e.message}`); }
    }
    return false;
  }

  disconnect() {
    try { this.device?.gatt?.connected && this.device.gatt.disconnect(); } catch {}
    this.setState('disconnected', 'stopped by you');
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function withTimeout(p, ms, msg) {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); })]).finally(() => clearTimeout(t));
}
