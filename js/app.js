import { FACTS, CAPABILITIES, VEHICLE, labelInfo } from './profile.js';
import { checkCommand, SAFETY_SUMMARY } from './safety.js';
import { loadSettings, saveSettings, POLLING, ADAPTER } from './config.js';
import { Elm, Log, bluetoothSupport } from './ble.js';
import { runAdapterTest } from './adaptertest.js';
import { Poller, initForCar } from './poller.js';
import { SUPPORTED_PIDS_MEASURED } from './profile.js';
import { Store, telemetryCsv, toCsv } from './db.js';
import { readHealth, explain, diffCodes } from './health.js';
import { DIALS, SMALL, angleFor, dialSvg, lamps, LAMP_ICON } from './cluster.js';
import { TripTracker, learnGears, gearFor, calibrate, FUEL_MODEL } from './analytics.js';
import { analyze, answer, askCloud, QUICK, TOPICS } from './assistant.js';
import { buildReport, reportCsv, shift, KINDS as REPORT_KINDS } from './reports.js';
import { buildKids, mascotSvg, ICONS, shapeSvg, FUN_FACTS, LEVELS } from './kids.js';
import { DEFAULT_SETTINGS } from './config.js';
import { newShareIds, cleanDbUrl, shareLink, snapshot, publish, unpublish, RULES as SHARE_RULES } from './share.js';

// ---------- Trips and fuel (Phase 7/8) ----------
let tracker = null;
let gpsWatch = null;
let gpsMsg = '';
let gears = null;          // learned gear centroids
let gearRatios = [];       // stored ratio samples
let tripCache = null, fillCache = null;
let selTrip = null;
let health = null, prevHealth = null, healthBusy = false, healthMsg = '';
let carReady = false;   // adapter initialised for this car since the last connect
const fuelFactor = () => settings.fuelFactor || 1;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const idleRaw = (t) => t.idleFuelLRaw ?? ((t.fuelL > 0 && t.fuelLRaw) ? (t.idleFuelL || 0) * t.fuelLRaw / t.fuelL : (t.idleFuelL || 0));
// ---------- PUC reminder (Phase 12) ----------
function pucBanner() {
  const d = settings.pucValidUntil ? new Date(settings.pucValidUntil + 'T23:59:59') : null;
  if (!d || isNaN(d)) return '';
  const days = Math.floor((d - Date.now()) / 86400000);
  if (days > 30) return '';
  return `<div class="card alert"><b>${days < 0 ? `PUC (emission) certificate expired ${-days} days ago` : `PUC certificate expires in ${days} day${days === 1 ? '' : 's'}`}</b> (valid until ${esc(d.toLocaleDateString('en-IN', { dateStyle: 'medium' }))}). Get it tested at an emission centre, then update the date in <a href="#prefs">Settings</a>.</div>`;
}

// ---------- Reports (Phase 11) ----------
let repKind = 'week', repAnchor = Date.now(), repData = null;
async function loadReportData() {
  if (!storageOk) return;
  await store.flush().catch(() => {});
  const [trips, sessions, fillups, healths] = await Promise.all(['trips', 'sessions', 'fillups', 'dtcs'].map((x) => store.all(x).catch(() => [])));
  repData = { trips, sessions, fillups, healths };
  if (location.hash === '#reports') render();
}
const fmt = (x, d = 1) => (x == null || !Number.isFinite(x) ? '\u2014' : x.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }));

// ---------- Assistant (Phase 10) ----------
let askLog = [];          // [{q, res, ts, cloud: {state, text, error}}] newest first
let askBusy = false;

// Gather what the app knows: last health read, recent sessions' readings, trips, fill-ups.
async function assistantData() {
  let rows = [];
  if (storageOk) {
    await store.flush().catch(() => {});
    const ss = await store.recent('sessions', 6).catch(() => []);
    const from = ss.length ? Math.min(...ss.map((x) => x.start)) : Date.now() - 7 * 86400000;
    rows = await store.telemetryRange(Math.max(from, Date.now() - 14 * 86400000)).catch(() => []);
  }
  if (!rows.length) rows = poller.history;
  const trips = storageOk ? await store.recent('trips', 200, 'start').catch(() => []) : [];
  const fillups = storageOk ? await store.all('fillups').catch(() => []) : [];
  return { health, rows, trips, fillups, settings, now: Date.now() };
}

async function ask(q) {
  q = String(q || '').trim();
  if (!q || askBusy) return;
  askBusy = true; render();
  try {
    const d = await assistantData();
    const findings = analyze(d);
    const res = answer(q, findings);
    const item = { q, res, ts: Date.now(), n: d.rows.length, cloud: null };
    askLog.unshift(item); askLog = askLog.slice(0, 10);
    const ai = settings.cloudAi || {};
    if (ai.enabled && ai.apiKey) {
      item.cloud = { state: 'busy' };
      askBusy = false; render();
      try { const r = await askCloud(ai.apiKey, q, findings, { odometerKm: settings.odometerKm }); item.cloud = { state: 'ok', text: r.text, model: r.model }; }
      catch (e) { item.cloud = { state: 'err', error: e.message }; }
    }
  } catch (e) { askLog.unshift({ q, ts: Date.now(), error: e.message }); }
  askBusy = false;
  if (location.hash === '#ask') render();
}

const KIND_HEAD = {
  confirmed: ['Confirmed faults', 'var(--red)', 'Stored fault codes from the ECU.'],
  possible: ['Possible issues', 'var(--orange)', 'Your data points this way, but nothing is confirmed.'],
  unknown: ['Unknown', 'var(--dim)', 'No data yet, or the car can\u2019t report it.'],
  ok: ['Looks normal or measured', 'var(--green)', ''],
};
function answerHtml(it) {
  if (it.error) return `<div class="card"><p class="q">${esc(it.q)}</p><p class="alert">Couldn't answer: ${esc(it.error)}</p></div>`;
  const r = it.res;
  const fx = (f) => `<div class="row finding">
      <div><b>${esc(f.title)}</b> ${f.calc ? '<span class="tag calculated">Estimated</span>' : ''}${f.safety && f.kind !== 'unknown' ? ' <span class="tag sev-high">Safety</span>' : ''}</div>
      <div>${esc(f.detail)}</div>
      ${f.affects ? `<div class="note">Affects: ${esc(f.affects)}</div>` : ''}
      ${f.evidence?.length ? `<ul class="ev">${f.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    </div>`;
  const cloud = it.cloud ? `<div class="aibox">
      <div class="hint"><b>Cloud AI</b> ${it.cloud.model ? esc(it.cloud.model) : ''} · answers from the same data below</div>
      ${it.cloud.state === 'busy' ? '<p class="hint">Asking…</p>' : it.cloud.state === 'ok' ? `<div class="aitext">${esc(it.cloud.text)}</div>` : `<p class="hint">Cloud AI failed (${esc(it.cloud.error)}). The rule-based answer below still applies.</p>`}
    </div>` : '';
  return `<div class="card answer">
    <p class="q">${esc(it.q)}</p>
    ${!r.matched ? '<p class="hint">I can only answer from your car\u2019s data, and I didn\u2019t recognise the topic, so here is everything. Try one of the quick questions.</p>' : ''}
    ${r.notes.map((n) => `<div class="note-strong">${esc(n)}</div>`).join('')}
    ${cloud}
    ${['confirmed', 'possible', 'unknown', 'ok'].map((k) => r.groups[k].length ? `<h3 style="color:${KIND_HEAD[k][1]}">${KIND_HEAD[k][0]} (${r.groups[k].length})</h3>${KIND_HEAD[k][2] ? `<p class="hint">${KIND_HEAD[k][2]}</p>` : ''}${r.groups[k].map(fx).join('')}` : (k === 'confirmed' && r.topics.includes('codes') ? `<h3 style="color:${KIND_HEAD[k][1]}">${KIND_HEAD[k][0]}</h3><p>None in the data.</p>` : '')).join('')}
    <p class="hint">Based on ${it.n.toLocaleString()} saved readings${health ? `, codes read ${esc(new Date(health.ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}` : ', no code read yet'}. Answered ${esc(new Date(it.ts).toLocaleTimeString([], { timeStyle: 'short' }))}.</p>
  </div>`;
}

const rupees = (x) => '₹' + Math.round(x).toLocaleString('en-IN');

// ---------- Storage (Phase 6) ----------
const store = new Store();
let storageOk = false;
let session = null;
let dataInfo = null;   // counts + recent sessions for the Settings screen
let delArmed = false;

const log = new Log();
const elm = new Elm(log);
let steps = [];
let report = loadLast();
const poller = new Poller(elm, log);
let wantLive = false;      // the user asked for live data; reconnect if it drops
let liveMsg = '';
let reconnecting = false;
let busy = false;
let wakeLock = null;

function loadLast() { try { return JSON.parse(localStorage.getItem('nexon.lastAdapterTest') || 'null'); } catch { return null; } }
function saveLast(r) { try { localStorage.setItem('nexon.lastAdapterTest', JSON.stringify(r)); } catch {} }

const connPill = document.getElementById('conn');
elm.onState = (st) => {
  connPill.textContent = st === 'connected' ? 'Connected' : st === 'connecting' ? 'Connecting…' : 'Disconnected';
  connPill.className = 'pill ' + (st === 'connected' ? 'live' : st === 'connecting' ? 'stale' : 'off');
  if (st === 'connected' && settings.keepScreenOn && 'wakeLock' in navigator) navigator.wakeLock.request('screen').then((w) => (wakeLock = w)).catch(() => {});
  if (st === 'disconnected' && wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  if (st === 'disconnected') { poller.stop('adapter disconnected'); carReady = false; }
  if (st === 'disconnected' && wantLive && !reconnecting) autoReconnect();
  const v = location.hash.slice(1) || 'live';
  if (v === 'connect') render();
  if (v === 'live') updateLiveHeader();
};
log.on((e) => {
  if (storageOk && e.kind !== 'tx' && e.kind !== 'rx') store.put('logs', { ts: e.ts, kind: e.kind, text: e.text }).catch(() => {});
  const box = document.getElementById('logbox');
  if (box) { box.textContent += `${new Date(e.ts).toLocaleTimeString()} [${e.kind}] ${e.text}\n`; box.scrollTop = box.scrollHeight; }
});

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tag = (label) => `<span class="tag ${esc(label)}">${esc(labelInfo(label).text)}</span>`;
const view = document.getElementById('view');
let settings = loadSettings();
let capFilter = 'all';

// ---------- Live (Phase 5) ----------
const fx = (d) => (v) => (v == null ? '—' : Number(v).toFixed(d));
const pUnit = () => settings.pressureUnit === 'bar' ? 'bar' : 'kPa';
const pConv = (kpa) => (settings.pressureUnit === 'bar' ? kpa / 100 : kpa);
const TILES = [
  { key: '0C', label: 'RPM', unit: 'rpm', fmt: fx(0), max: 5000, big: true },
  { key: '0D', label: 'Speed', unit: 'km/h', fmt: fx(0), max: 160, big: true },
  { key: 'GEAR', label: 'Gear', unit: '', fmt: (v) => (v == null ? '—' : String(v)), calc: true, note: 'From RPM ÷ speed' },
  { key: 'KML', label: 'Instant', unit: 'km/L', fmt: (v) => (v == null ? '—' : v === Infinity ? '∞' : v > 99 ? '99+' : v.toFixed(1)), calc: true, note: 'Estimate' },
  { key: 'TRIPKM', label: 'This trip', unit: 'km', fmt: fx(1), calc: true },
  { key: 'TRIPFUEL', label: 'Trip fuel', unit: 'L', fmt: (v) => (v == null ? '—' : v.toFixed(2)), calc: true, note: '' },
  { key: '05', label: 'Coolant', unit: '°C', fmt: fx(0), max: 120, tone: (v) => (v < 60 ? 'cold' : v > 105 ? 'hot' : '') },
  { key: '42', label: 'ECU voltage', unit: 'V', fmt: fx(2), tone: (v) => (v < 12.2 || v > 15 ? 'hot' : '') },
  { key: 'BOOST', label: 'Boost', unit: pUnit, fmt: (v) => (v == null ? '—' : settings.pressureUnit === 'bar' ? (v / 100).toFixed(2) : Math.round(v)), note: 'MAP − baro', calc: true },
  { key: '10', label: 'MAF', unit: 'g/s', fmt: fx(1), note: 'Under-reads (P1101)' },
  { key: '23', label: 'Rail pressure', unit: 'bar', fmt: (v) => (v == null ? '—' : Math.round(v / 100)) },
  { key: '04', label: 'Load', unit: '%', fmt: fx(0), max: 100 },
  { key: '5A', label: 'Pedal', unit: '%', fmt: fx(0), max: 100 },
  { key: '2C', label: 'EGR commanded', unit: '%', fmt: fx(0), max: 100 },
  { key: '0F', label: 'Intake air', unit: '°C', fmt: fx(0) },
  { key: '62', label: 'Torque', unit: '%', fmt: fx(0) },
  { key: '0B', label: 'MAP', unit: pUnit, fmt: (v) => (v == null ? '—' : settings.pressureUnit === 'bar' ? (v / 100).toFixed(2) : Math.round(v)) },
  { key: 'RV', label: 'Battery (adapter)', unit: 'V', fmt: fx(1) },
];

function supported() {
  return report?.supportedPids?.length ? report.supportedPids : SUPPORTED_PIDS_MEASURED;
}

function tileValue(t) {
  if (['GEAR', 'KML', 'TRIPKM', 'TRIPFUEL'].includes(t.key)) {
    if (!tracker) return { v: null, state: 'none' };
    const st = poller.ageState('0D');
    const T = tracker.t;
    if (t.key === 'GEAR') return { v: gears ? gearFor(gears, poller.latest['0D']?.value, poller.latest['0C']?.value) : null, state: st };
    if (t.key === 'KML') return { v: tracker.instKmL, state: st };
    if (t.key === 'TRIPKM') return { v: T.distanceKm, state: st };
    return { v: T.fuelL, state: st };
  }
  if (t.key === 'BOOST') {
    const map = poller.latest['0B'], baro = poller.latest['33'];
    if (!map?.ok || !baro?.ok) return { v: null, state: 'none' };
    const st = poller.ageState('0B');
    return { v: map.value - baro.value, state: st };
  }
  const r = poller.latest[t.key];
  return { v: r?.ok ? r.value : null, state: poller.ageState(t.key) };
}

function updateLiveHeader() {
  const el = document.getElementById('livestate');
  if (!el) return;
  const st = elm.state;
  const set = (node, html) => { if (node && node.dataset.h !== html) { node.innerHTML = html; node.dataset.h = html; } };
  set(el, st === 'connected' && poller.running
    ? `<span class="pill live">Live</span> <span class="hint">${poller.engineOff() ? 'Engine off: polling slowed' : 'Polling ' + poller.plan.length + ' sensors'}</span>`
    : st === 'connected' && settings.diagnosticOnly ? `<span class="pill live">Connected</span> <span class="hint">${esc(liveMsg)}</span>`
    : reconnecting ? '<span class="pill stale">Reconnecting…</span>'
    : st === 'connecting' ? '<span class="pill stale">Connecting…</span>'
    : `<span class="pill off">Disconnected</span> <span class="hint">${esc(liveMsg)}</span>${liveMsg ? ' <a href="#help">Troubleshooting</a>' : ''}`);
  set(document.getElementById('livebtns'), poller.running || reconnecting || (st === 'connected' && settings.diagnosticOnly)
    ? '<button id="b-livestop">Stop</button>'
    : `<button class="primary" id="b-live" ${bluetoothSupport().ok ? '' : 'disabled'}>Connect and go live</button>`);
}

// ---------- Instrument cluster (car-style dials on the Live screen) ----------
function clusterHtml() {
  return `<section class="cluster" id="cluster" aria-label="Instrument cluster">
    <div class="cdial c-rpm">${dialSvg('rpm', 'temp')}</div>
    <div class="cmid">
      <div class="cgear"><span class="l">Gear</span> <b id="c-gear">—</b> <span class="tag calculated">Estimate</span></div>
      <div class="clamps" id="c-lamps"></div>
      <div class="cinfo">
        <div><span class="l">This trip</span> <b id="c-trip">—</b> km</div>
        <div><span class="l">Instant</span> <b id="c-kml">—</b> km/L <span class="tag calculated">Estimate</span></div>
        <div><span class="l">Odometer (saved)</span> <b id="c-odo">—</b> km</div>
      </div>
    </div>
    <div class="cdial c-speed">${dialSvg('speed', 'volt')}</div>
    <p class="cnote">Lamps light only from readings your car sends. The car does not report fuel level, doors, seat belts, ABS or airbags to this app, so those lamps are not shown.</p>
  </section>`;
}

function updateCluster() {
  const box = document.getElementById('cluster');
  if (!box) return;
  const read = (k) => { const st = poller.ageState(k); const r = poller.latest[k]; return { v: st !== 'none' && r?.ok ? r.value : null, st }; };
  const rpm = read('0C'), spd = read('0D'), cool = read('05');
  const volt = poller.latest['42']?.ok ? read('42') : read('RV');
  const needle = (sel, val, a) => { const g = box.querySelector(sel); if (!g) return; const t = `rotate(${a}deg)`; if (g.style.transform !== t) g.style.transform = t; g.classList.toggle('dim', val.st !== 'live'); };
  needle('[data-dial="rpm"]', rpm, angleFor(rpm.v, DIALS.rpm.min, DIALS.rpm.max));
  needle('[data-dial="speed"]', spd, angleFor(spd.v, DIALS.speed.min, DIALS.speed.max));
  needle('[data-small="temp"]', cool, angleFor(cool.v ?? DIALS.temp.min, DIALS.temp.min, DIALS.temp.max, SMALL.a0, SMALL.a1));
  needle('[data-small="volt"]', volt, angleFor(volt.v ?? DIALS.volt.min, DIALS.volt.min, DIALS.volt.max, SMALL.a0, SMALL.a1));
  const txt = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
  txt(box.querySelector('[data-dig="rpm"]'), rpm.v == null ? '—' : String(Math.round(rpm.v)));
  txt(box.querySelector('[data-dig="speed"]'), spd.v == null ? '—' : String(Math.round(spd.v)));
  const g = tileValue({ key: 'GEAR' });
  txt(document.getElementById('c-gear'), g.v == null || spd.v == null || spd.v < 3 ? '—' : String(g.v));
  txt(document.getElementById('c-trip'), tracker ? tracker.t.distanceKm.toFixed(1) : '—');
  const k = tracker?.instKmL;
  txt(document.getElementById('c-kml'), k == null ? '—' : k === Infinity ? '∞' : k > 99 ? '99+' : k.toFixed(1));
  txt(document.getElementById('c-odo'), settings.odometerKm ? Math.round(settings.odometerKm).toLocaleString('en-IN') : '—');
  const live = (x) => (x.st === 'live' ? x.v : null);
  const ls = lamps({ rpm: live(rpm), speed: live(spd), coolant: live(cool), volt: live(volt), mil: health ? !!health.mil : null, pending: health?.pending?.length || 0, overspeedKmh: settings.overspeedKmh || 100 });
  const html = ls.map((l) => `<span class="lamp ${l.state}" title="${esc(l.why)}" aria-label="${esc(l.label)}: ${esc(l.why)}">${LAMP_ICON[l.id] || ''}<span>${esc(l.label)}</span></span>`).join('');
  const lb = document.getElementById('c-lamps');
  if (lb && lb.dataset.h !== html) { lb.innerHTML = html; lb.dataset.h = html; }
}

function updateTiles() {
  updateCluster();
  const now = Date.now();
  for (const t of TILES) {
    const el = document.getElementById('t-' + t.key);
    if (!el) continue;
    const { v, state } = tileValue(t);
    el.dataset.state = state;
    el.querySelector('.n').textContent = t.fmt(v);
    const u = typeof t.unit === 'function' ? t.unit() : t.unit;
    el.querySelector('.u').textContent = u;
    const src = t.key === 'BOOST' ? poller.latest['0B'] : poller.latest[t.key];
    el.querySelector('.s').textContent = state === 'stale' ? (src?.fromStorage ? 'Last saved ' + new Date(src.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Stale') : '';
    const tone = v != null && t.tone ? t.tone(v) : '';
    el.dataset.tone = tone;
    const bar = el.querySelector('.bar i');
    if (t.key === 'TRIPFUEL' && tracker) el.querySelector('.hint').textContent = rupees(tracker.t.fuelL * settings.dieselPricePerL) + ' at ₹' + settings.dieselPricePerL + '/L';
    if (t.key === 'GEAR' && !gears) el.querySelector('.hint').textContent = 'Learning (needs a few drives)';
    if (bar && t.max) bar.style.width = v == null ? '0%' : Math.max(0, Math.min(100, (v / t.max) * 100)) + '%';
  }
  const raw = document.getElementById('rawbody');
  if (raw) {
    raw.innerHTML = Object.entries(poller.latest).map(([k, r]) => `<tr><td>${esc(r.pid)}</td><td>${esc(r.name || '')}</td><td>${esc(r.raw)}</td><td>${r.ok ? esc(typeof r.value === 'number' ? Math.round(r.value * 100) / 100 : r.value) + ' ' + esc(r.unit) : esc(r.error || r.lastError || '')}</td><td>${((now - r.ts) / 1000).toFixed(1)} s</td></tr>`).join('');
  }
  const stats = document.getElementById('livestats');
  if (stats && poller.stats.startedAt) {
    const secs = (now - poller.stats.startedAt) / 1000;
    stats.textContent = `${poller.stats.requests} requests, ${poller.stats.errors} errors, ${(poller.stats.requests / Math.max(1, secs)).toFixed(1)} per second`;
  }
}

async function ensureConnected() {
  if (!elm.device) {
    const known = navigator.bluetooth.getDevices ? (await navigator.bluetooth.getDevices().catch(() => [])) : [];
    const dev = known.find((d) => /vlink/i.test(d.name || ''));
    if (dev) { elm.device = dev; dev.addEventListener('gattserverdisconnected', () => elm.handleDrop()); }
    else await elm.pick(false);
  }
  if (elm.state !== 'connected') await elm.connect();
}

async function doHealth() {
  healthBusy = true; healthMsg = 'Connecting…'; render();
  const wasLive = poller.running;
  try {
    await ensureConnected();
    if (wasLive) { poller.stop('health check'); await new Promise((r) => setTimeout(r, 400)); }
    if (!carReady) { healthMsg = 'Talking to the ECU…'; render(); await initForCar(elm, log); carReady = true; }
    healthMsg = 'Reading codes, freeze frame and monitors…'; render();
    const can = /CAN/.test(report?.protocol || '');
    const h = await readHealth(elm, { can });
    prevHealth = health; health = h; healthMsg = '';
    if (storageOk) {
      await store.put('dtcs', h).catch(() => {});
      if (h.freeze) await store.put('freezeFrames', { ts: h.ts, ...h.freeze }).catch(() => {});
    }
    log.add('info', `Health read: MIL ${h.mil ? 'on' : 'off'}, stored ${h.stored.join(' ') || 'none'}, pending ${h.pending.join(' ') || 'none'}`);
  } catch (e) {
    healthMsg = e.name === 'NotFoundError' ? 'No adapter chosen.' : `Couldn't read: ${e.message}`;
  }
  healthBusy = false;
  if (wasLive && elm.state === 'connected') { poller.start().then(() => updateLiveHeader()); }
  render();
}

async function goLive() {
  wantLive = true; liveMsg = '';
  try {
    if (!elm.device) {
      // Re-use a device Chrome already allowed, if the browser supports it; else show the picker.
      const known = navigator.bluetooth.getDevices ? (await navigator.bluetooth.getDevices().catch(() => [])) : [];
      const dev = known.find((d) => /vlink/i.test(d.name || ''));
      if (dev) { elm.device = dev; dev.addEventListener('gattserverdisconnected', () => elm.handleDrop()); log.add('info', `Re-using allowed device ${dev.name}`); }
      else await elm.pick(false);
    }
    if (elm.state !== 'connected') await elm.connect();
    updateLiveHeader();
    await startPolling();
  } catch (e) {
    wantLive = false;
    liveMsg = e.name === 'NotFoundError' ? 'No adapter chosen.' : e.message;
    log.add('error', liveMsg);
    if (elm.state === 'connecting') elm.setState('disconnected', liveMsg);
    updateLiveHeader();
  }
}

async function beginSession() {
  if (!storageOk) return;
  // A reconnect within 5 minutes continues the same session and trip.
  if (session && Date.now() - session.end < 300000) { startGps(); return; }
  if (session) await endSession();
  session = { id: 'S' + Date.now(), start: Date.now(), end: Date.now(), samples: 0, odometerKm: settings.odometerKm, protocol: report?.protocol || '' };
  await store.put('sessions', session).catch(() => {});
  tracker = new TripTracker({ id: 'T' + session.start, start: session.start, factor: fuelFactor(), overspeedKmh: settings.overspeedKmh || 100 });
  startGps();
}

function startGps() {
  gpsMsg = '';
  if (!settings.gpsTrips || !('geolocation' in navigator) || gpsWatch != null) return;
  gpsWatch = navigator.geolocation.watchPosition(
    (p) => { gpsMsg = ''; tracker?.addGps(p.coords.latitude, p.coords.longitude, p.coords.accuracy, p.timestamp, p.coords.speed != null ? p.coords.speed * 3.6 : null); },
    (err) => { gpsMsg = 'GPS: ' + err.message; log.add('warn', gpsMsg); },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
function stopGps() { if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch); gpsWatch = null; }

async function saveTrip(final) {
  if (!storageOk || !tracker) return;
  const t = tracker.summary();
  if (final && t.distanceKm < 0.05 && t.idleS < 60) { await store.del('trips', t.id).catch(() => {}); return; }
  const { ratios, ...rest } = t;
  await store.put('trips', { ...rest, session: session?.id }).catch(() => {});
  if (final && ratios.length) {
    gearRatios = gearRatios.concat(ratios).slice(-4000);
    gears = learnGears(gearRatios) || gears;
    await store.put('kv', { key: 'gears', ratios: gearRatios, centroids: gears }).catch(() => {});
  }
  tripCache = null;
}
async function endSession() {
  stopGps();
  if (tracker) { await saveTrip(true); tracker = null; }
  if (!storageOk || !session) return;
  const s = session; session = null;
  await store.flush().catch(() => {});
  await store.put('sessions', s).catch(() => {});
}
setInterval(() => { if (storageOk && session) { store.put('sessions', session).catch(() => {}); saveTrip(false); } }, 15000);
addEventListener('visibilitychange', () => { if (document.hidden && storageOk) { store.flush().catch(() => {}); if (session) store.put('sessions', session).catch(() => {}); } });

async function startPolling() {
  await initForCar(elm, log);
  carReady = true;
  if (settings.diagnosticOnly) {
    liveMsg = 'Diagnostic-only mode is on, so live polling is off. Use Health to read codes, or turn it off in Settings.';
    log.add('info', 'Diagnostic-only mode: connected, not polling');
    updateLiveHeader();
    return;
  }
  await beginSession();
  poller.setSupported(supported());
  updateLiveHeader();
  poller.start().then(() => updateLiveHeader());
}

async function autoReconnect() {
  reconnecting = true; updateLiveHeader();
  const ok = await elm.reconnect();
  if (ok && wantLive) {
    try { await startPolling(); } catch (e) { liveMsg = e.message; }
  } else if (!ok) {
    liveMsg = 'Lost the adapter. Check the ignition, then tap Connect.';
    wantLive = false;
    if (elm.state !== 'disconnected') { elm.state = 'disconnected'; elm.onState('disconnected'); }
  }
  reconnecting = false; updateLiveHeader();
}

function stopLive() {
  wantLive = false;
  poller.stop();
  endSession();
  elm.disconnect();
  updateLiveHeader();
}

poller.on((e) => {
  if (e.type === 'reading' && storageOk && session) {
    const r = e.rec;
    store.addReading({ pid: r.pid, name: r.name || '', raw: r.raw, value: r.ok ? r.value : null, unit: r.unit || '', ts: r.ts, type: r.type, confidence: r.confidence, ok: !!r.ok, error: r.error || '', session: session.id });
    session.samples++; session.end = r.ts;
  }
  if (e.type === 'reading' && tracker && e.rec.ok) tracker.feed(e.key === 'RV' ? 'RV' : e.rec.pid, e.rec.value, e.rec.ts);
  if (e.type === 'stopped') { updateLiveHeader(); return; }
  if ((location.hash.slice(1) || 'live') === 'live') updateTiles();
});
setInterval(() => { if (kidsMode() && !gateStep) { if (!document.hidden) updateKids(); return; } if ((location.hash.slice(1) || 'live') === 'live') { updateTiles(); updateLiveHeader(); } }, 1000);

// ---------- Kids mode (Nexy the Car Buddy) ----------
// Same live readings as the grown-up screen (poller.latest, tracker, health); only the words
// and pictures change. Limits live in config.js (KID_LIMITS).
const kidsCfg = () => ({ ...DEFAULT_SETTINGS.kids, ...(settings.kids || {}) });
const kidsMode = () => kidsCfg().mode === 'child';
let gateMsg = '', gateStep = null;   // null | 'setpin' | 'enter'
let factIdx = Math.floor(Math.random() * FUN_FACTS.length), factTs = 0, lastStars = null;
const BADGE_TEXT = { measured: ['Measured', 'measured'], estimate: ['Estimate', 'calculated'], na: ['Not on this car', 'unsupported_vehicle'], none: ['', ''] };
const TECH = { speed: 'Vehicle speed', rpm: 'Engine RPM', temp: 'Coolant temperature', volt: 'Battery voltage', work: 'Engine load and pedal', fuel: 'Fuel used (model)', trip: 'Trip distance', stars: 'Eco score', worry: 'Fault codes (pending, warning light)' };
const hhmm = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function kidsInput() {
  const st = reconnecting ? 'reconnecting' : elm.state === 'disconnected' && liveMsg ? 'error' : elm.state;
  const k = kidsCfg();
  return {
    latest: poller.latest, now: Date.now(), conn: st, supported: supported(),
    trip: tracker ? tracker.summary() : null, health, overspeedKmh: settings.overspeedKmh || 100, mascotName: k.mascotName || 'Nexy',
  };
}

function kidCardHtml(c) {
  return `<section class="kcard lvl-${c.level}" id="k-${c.id}" aria-labelledby="kt-${c.id}">
    <div class="khead"><svg class="kicon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[c.icon] || ''}</svg>
      <h3 id="kt-${c.id}">${esc(c.title)}</h3><span class="kbadge"></span></div>
    <p class="ktech hint"></p>
    <p class="kval" aria-live="off"><b class="kn">—</b> <span class="ku"></span></p>
    ${c.id === 'work' ? `<div class="kmeter" role="meter" aria-label="Work meter" aria-valuemin="0" aria-valuemax="100"><i></i></div>
      <p class="ksub"><b>Go pedal</b> <span class="kpd">—</span></p><div class="kmeter kpdbar" role="meter" aria-label="Go pedal" aria-valuemin="0" aria-valuemax="100"><i></i></div>`
      : c.bar !== undefined && ['speed', 'rpm', 'temp', 'volt'].includes(c.id) ? `<div class="kmeter" role="meter" aria-label="${esc(c.title)}" aria-valuemin="0" aria-valuemax="100"><i></i></div>` : ''}
    ${c.id === 'trip' || c.id === 'stars' ? '<p class="kstars" aria-hidden="true"></p>' : ''}
    ${c.id === 'trip' ? `<div class="kmap" id="kmap"></div>
      <a class="kbtn" id="knav" href="https://www.google.com/maps/dir/?api=1&travelmode=driving" target="_blank" rel="noopener">Navigate with Google Maps</a>
      <p class="hint">For the grown-up driver: set the route before you drive.</p>` : ''}
    ${c.id === 'stars' ? '<ul class="kbadges"></ul><p class="hint">This is not a safety rating.</p>' : ''}
    <p class="kstatus"><span class="kshape"></span> <span class="kword"></span></p>
    <details class="kwhy"><summary>Why?</summary><p></p></details>
    <p class="kupd hint"></p>
  </section>`;
}

function updateKids() {
  const root = document.getElementById('kids');
  if (!root) return;
  const k = kidsCfg();
  const d = buildKids(kidsInput());
  const set = (el, prop, val) => { if (el && el[prop] !== val) el[prop] = val; };
  const hello = document.getElementById('khello');
  if (hello && hello.dataset.face !== d.face) { hello.querySelector('.nexywrap').innerHTML = mascotSvg(d.face, `${k.mascotName || 'Nexy'} the car looks ${d.mood}`); hello.dataset.face = d.face; }
  set(document.getElementById('kline'), 'textContent', d.line);
  set(document.getElementById('ktime'), 'textContent', new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  const cb = document.getElementById('kconn');
  if (cb) { set(cb, 'textContent', d.conn.label); cb.className = 'kpill lvl-' + d.conn.kind; }
  for (const c of d.cards) {
    const el = document.getElementById('k-' + c.id);
    if (!el) continue;
    el.className = `kcard lvl-${c.level} st-${c.state}`;
    set(el.querySelector('.kn'), 'textContent', c.value == null ? (c.badge === 'na' ? '—' : c.id === 'worry' ? '' : '—') : c.value.toLocaleString('en-IN'));
    set(el.querySelector('.ku'), 'textContent', c.value == null ? '' : c.unit);
    const [bt, bc] = BADGE_TEXT[c.badge] || ['', ''];
    const showB = bt && !(c.badge === 'measured' && c.value == null && c.id !== 'worry');
    const b = el.querySelector('.kbadge'); set(b, 'textContent', bt); b.className = 'kbadge tag ' + bc; b.hidden = !showB;
    set(el.querySelector('.ktech'), 'textContent', k.ageGroup === '9-12' ? TECH[c.id] || '' : '');
    set(el.querySelector('.kshape'), 'innerHTML', shapeSvg(c.level));
    set(el.querySelector('.kword'), 'textContent', c.status);
    set(el.querySelector('.kwhy p'), 'textContent', c.why);
    set(el.querySelector('.kupd'), 'textContent', c.ts ? `${c.state === 'stale' ? 'Old reading · ' : ''}Last updated ${hhmm(c.ts)}` : c.badge === 'na' ? '' : 'No reading yet');
    const m = el.querySelector('.kmeter:not(.kpdbar)');
    if (m) { m.querySelector('i').style.width = (c.bar ?? 0) + '%'; m.setAttribute('aria-valuenow', Math.round(c.bar ?? 0)); m.setAttribute('aria-valuetext', c.value == null ? 'No reading' : `${c.value} ${c.unit}, ${c.status}`); }
    if (c.extra) {
      set(el.querySelector('.kpd'), 'textContent', c.extra.value == null ? 'No reading' : `${c.extra.value} %`);
      const pb = el.querySelector('.kpdbar'); pb.querySelector('i').style.width = (c.extra.bar ?? 0) + '%'; pb.setAttribute('aria-valuenow', Math.round(c.extra.bar ?? 0));
    }
    const ks = el.querySelector('.kstars');
    if (ks) { const n = c.stars ?? (c.id === 'stars' ? c.value : null); ks.textContent = n == null ? '' : '★'.repeat(n) + '☆'.repeat(5 - n); ks.setAttribute('aria-label', n == null ? '' : `${n} of 5 stars`); }
    const kb = el.querySelector('.kbadges');
    if (kb) set(kb, 'innerHTML', c.badges.map((x) => `<li class="${x.won ? 'won' : ''}">${x.won ? '★' : '☆'} ${esc(x.label)}<span class="sr">${x.won ? ' earned' : ' try again next trip'}</span></li>`).join(''));
    if (c.id === 'stars' && c.value != null) {
      const speed = poller.latest['0D'];
      if (lastStars != null && c.value > lastStars && k.sound && (!speed?.ok || speed.value < 1)) chime();
      lastStars = c.value;
    }
  }
  updateKidMap();
  if (Date.now() - factTs > 20000) { factTs = Date.now(); factIdx = (factIdx + 1) % FUN_FACTS.length; set(document.getElementById('kfact'), 'textContent', FUN_FACTS[factIdx]); }
}

// Google map of where the car is now (from this trip's GPS), redrawn only after a 50 m move.
// The map loads from Google only while Kids mode is open and GPS trips are on.
let kidMapAt = null;
function updateKidMap() {
  const box = document.getElementById('kmap');
  if (!box) return;
  const pts = tracker?.t?.gps || [];
  const last = pts[pts.length - 1];
  if (!last) {
    if (box.dataset.state !== 'none') { box.dataset.state = 'none'; box.innerHTML = `<p class="hint">${settings.gpsTrips ? 'The map shows once the phone finds GPS during a trip.' : 'Turn on “Record trips with GPS” in Settings to see the map.'}</p>`; kidMapAt = null; }
    return;
  }
  const [lat, lng] = last;
  const moved = !kidMapAt || Math.hypot((lat - kidMapAt[0]) * 111000, (lng - kidMapAt[1]) * 111000 * Math.cos(lat * Math.PI / 180)) > 50;
  const nav = document.getElementById('knav');
  if (nav) nav.href = `https://www.google.com/maps/dir/?api=1&origin=${lat.toFixed(5)},${lng.toFixed(5)}&travelmode=driving`;
  if (!moved && box.dataset.state === 'map') return;
  kidMapAt = [lat, lng]; box.dataset.state = 'map';
  box.innerHTML = `<iframe title="Google map of where the car is now" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${lat.toFixed(5)},${lng.toFixed(5)}&z=15&output=embed"></iframe>`;
}

// ---------- Live share (family can watch from anywhere) ----------
const shareCfg = () => ({ ...DEFAULT_SETTINGS.share, ...(settings.share || {}) });
let shareMsg = '', shareLast = 0, shareBusy = false;
const shareBase = () => location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '');
const myShareLink = () => { const c = shareCfg(); return c.db && c.id ? shareLink(shareBase(), c.db, c.id, c.key) : ''; };
async function shareTick(force = false) {
  const c = shareCfg();
  if (!c.on || !c.db || !c.id || shareBusy) return;
  const st = reconnecting ? 'reconnecting' : elm.state;
  const every = st === 'connected' ? 5000 : 30000;
  if (!force && Date.now() - shareLast < every) return;
  shareBusy = true;
  try {
    await publish(c.db, c.id, c.key, snapshot({ latest: poller.latest, tracker, health, conn: st, name: c.name }));
    shareLast = Date.now(); shareMsg = `Sharing. Last sent ${new Date(shareLast).toLocaleTimeString()}.`;
  } catch (e) { shareMsg = 'Not sent: ' + (navigator.onLine === false ? 'no internet.' : e.message); shareLast = Date.now(); }
  shareBusy = false;
  const m = document.getElementById('sharemsg'); if (m) m.textContent = shareMsg;
  updateSharePill();
}
setInterval(() => shareTick(), 1000);
function updateSharePill() {
  const p = document.getElementById('sharepill');
  if (p) p.hidden = !shareCfg().on;
}
function sharePrefs() {
  const c = shareCfg();
  const link = myShareLink();
  return `<form class="card" id="shareform">
    <h3>Live share link</h3>
    <p>Lets family in another city watch the car live (speed, engine, battery, trip, map) on a web page, with no app or login. Your phone sends a small encrypted update every 5 seconds while you are connected. Tell anyone driving with you that sharing is on.</p>
    <label for="sdb">Your Firebase database URL <span class="hint">one-time setup, see below</span></label>
    <input id="sdb" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app" value="${esc(c.db)}">
    <label for="sname">Name shown to viewers <span class="hint">optional</span></label>
    <input id="sname" maxlength="20" value="${esc(c.name)}" autocomplete="off">
    <div class="btns"><button class="primary" type="submit">${c.on ? 'Save' : 'Save and start sharing'}</button>${c.on ? '<button type="button" id="b-sharestop">Stop sharing</button>' : ''}</div>
    <p class="saved" id="sharemsg" role="status">${esc(shareMsg)}</p>
    ${link ? `<label for="slink">Share link</label><input id="slink" readonly value="${esc(link)}">
      <div class="btns"><button type="button" id="b-sharesend">Send link</button><button type="button" id="b-sharenew">New link (old one stops working)</button></div>
      <p class="hint">Anyone with this link can watch while sharing is on. Keep it private.</p>` : ''}
    <details><summary>One-time setup (about 10 minutes)</summary>
      <ol>
        <li>Open <a href="https://console.firebase.google.com/" target="_blank" rel="noopener">console.firebase.google.com</a> and sign in with your Google account.</li>
        <li>Create a project (any name, Google Analytics off).</li>
        <li>Build › Realtime Database › Create database › location Singapore (asia-southeast1) › Start in <b>locked mode</b>.</li>
        <li>Open the Rules tab, replace everything with the rules below, and Publish.</li>
        <li>Copy the database URL shown at the top of the Data tab and paste it above.</li>
      </ol>
      <textarea id="srules" readonly rows="14" style="width:100%;font-family:monospace;font-size:13px">${esc(SHARE_RULES)}</textarea>
      <button type="button" id="b-copyrules">Copy rules</button>
      <p class="hint">Free plan (Spark): no card needed. Only the encrypted summary is stored; the key is only in your link.</p>
    </details>
  </form>`;
}

// One soft two-note chime, only when sound is on and the car is not moving. Never an alarm.
let actx = null;
function chime() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    [523, 659].forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + i * 0.18;
      o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + 0.4);
    });
  } catch { /* no sound is fine */ }
}

function gateView() {
  const set = gateStep === 'setpin';
  return `<form class="card kgate" id="gateform">
    <h2>${set ? 'Set a parent PIN' : 'Grown-ups only'}</h2>
    <p>${set ? 'Choose 4 digits. They are needed to leave Kids mode, so a child can’t open fault codes, raw data or settings.' : 'Enter the parent PIN to open Grown-up mode.'}</p>
    <label for="pin1">${set ? 'New PIN' : 'PIN'}</label>
    <input id="pin1" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required>
    ${set ? '<label for="pin2">Same PIN again</label><input id="pin2" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required>' : ''}
    <div class="btns"><button class="primary" type="submit">${set ? 'Save PIN and open Kids mode' : 'Open Grown-up mode'}</button><button type="button" id="b-gatecancel">Cancel</button></div>
    ${set ? '' : '<details><summary>Forgot the PIN?</summary><p>Type the odometer reading saved in Settings (in km) instead of the PIN.</p><input id="pinodo" type="number" inputmode="numeric" aria-label="Odometer in km"></details>'}
    <p class="saved" role="status">${esc(gateMsg)}</p>
  </form>`;
}

function kidsPrefs() {
  const k = kidsCfg();
  return `<form class="card" id="kform">
    <h3>Kids mode</h3>
    <p class="hint">Saved only on this phone. Kids mode shows the same real readings in simple words. Its limits for this car are listed in js/config.js (KID_LIMITS).</p>
    <label for="kname">Child’s name <span class="hint">optional</span></label>
    <input id="kname" maxlength="20" value="${esc(k.childName)}" autocomplete="off">
    <label for="kage">Age group</label>
    <select id="kage"><option value="6-8" ${k.ageGroup === '6-8' ? 'selected' : ''}>6 to 8 (simplest words)</option><option value="9-12" ${k.ageGroup === '9-12' ? 'selected' : ''}>9 to 12 (also shows the real sensor names)</option></select>
    <label for="kmascot">Mascot name</label>
    <input id="kmascot" maxlength="16" value="${esc(k.mascotName || 'Nexy')}" autocomplete="off">
    <div class="check"><input id="ksound" type="checkbox" ${k.sound ? 'checked' : ''}><label for="ksound" style="margin:0">Soft chime when a star is earned (only when the car is stopped)</label></div>
    <div class="check"><input id="kgate" type="checkbox" ${k.gate ? 'checked' : ''}><label for="kgate" style="margin:0">Ask for the parent PIN to leave Kids mode</label></div>
    <label for="kpin">${/^\d{4}$/.test(k.pin || '') ? 'Change parent PIN' : 'Parent PIN'} <span class="hint">4 digits${/^\d{4}$/.test(k.pin || '') ? ', leave empty to keep it' : ''}</span></label>
    <input id="kpin" type="password" inputmode="numeric" maxlength="4" autocomplete="off">
    <button class="primary" type="submit">Save</button>
    <div class="saved" id="ksaved" role="status"></div>
  </form>`;
}

function setMode(mode) {
  settings = { ...settings, kids: { ...kidsCfg(), mode } };
  saveSettings(settings); gateStep = null; gateMsg = '';
  if (mode === 'grownup' && location.hash === '#kids') location.hash = '#live';
  render(); window.scrollTo(0, 0);
}

document.getElementById('modebtn')?.addEventListener('click', () => {
  const k = kidsCfg();
  if (gateStep) { gateStep = null; render(); return; }
  if (!kidsMode()) { if (k.gate && !/^\d{4}$/.test(k.pin || '')) { gateStep = 'setpin'; gateMsg = ''; render(); return; } setMode('child'); return; }
  if (k.gate && /^\d{4}$/.test(k.pin || '')) { gateStep = 'enter'; gateMsg = ''; render(); return; }
  setMode('grownup');
});

document.addEventListener('visibilitychange', () => document.body.classList.toggle('paused', document.hidden));

const views = {
  kids() {
    const k = kidsCfg();
    const d = buildKids(kidsInput());
    return `<div id="kids">
      <section class="kcard khello" id="khello" data-face="" aria-label="Hello">
        <div class="nexywrap"></div>
        <div class="khi">
          <h2>Hello${k.childName ? ', ' + esc(k.childName) : ', driver'}!</h2>
          <p class="kline" id="kline" aria-live="polite"></p>
          <p class="krow"><span class="kpill" id="kconn">Offline</span><span class="kpill lvl-info">Read-only mode</span><span class="ktime" id="ktime"></span></p>
          <p class="hint">Read-only means this screen can only look. It cannot change the car.</p>
        </div>
      </section>
      <div class="kgrid">${d.cards.map(kidCardHtml).join('')}</div>
      <section class="kcard kfact" aria-labelledby="kft"><h3 id="kft">Fun fact</h3><p class="hint">Not a reading from your car</p><p id="kfact">${esc(FUN_FACTS[factIdx])}</p></section>
    </div>`;
  },

  live() {
    return `
      ${pucBanner()}
      <div class="livebar"><div id="livestate"></div><div id="livebtns" class="btns"></div></div>
      ${clusterHtml()}
      <div class="tiles">
        ${TILES.filter((t) => t.key === 'BOOST' ? supported().includes('0B') && supported().includes('33') : ['RV', 'GEAR', 'KML', 'TRIPKM', 'TRIPFUEL'].includes(t.key) || supported().includes(t.key)).map((t) => `
          <div class="tile ${t.big ? 'big' : ''}" id="t-${t.key}" data-state="none">
            <div class="l">${esc(t.label)} ${t.calc ? '<span class="tag calculated">Calc</span>' : ''}<span class="s"></span></div>
            <div><b class="n">—</b> <span class="u"></span></div>
            ${t.max ? '<div class="bar"><i></i></div>' : ''}
            ${t.note != null ? `<div class="hint">${esc(t.note)}</div>` : ''}
          </div>`).join('')}
      </div>
      <p class="hint" id="livestats"></p>
      ${settings.gpsTrips ? `<p class="hint" id="gpsmsg">${esc(gpsMsg)}</p>` : ''}
      <details class="card"><summary><b>Raw data</b> (PID, raw reply, value, age)</summary>
        <div class="scroll"><table class="raw"><thead><tr><th>PID</th><th>Name</th><th>Raw</th><th>Value</th><th>Age</th></tr></thead><tbody id="rawbody"></tbody></table></div>
      </details>
      <p class="hint">Grey values are stale (no fresh reading). Turn the phone sideways for the mount view.</p>`;
  },

  trips() {
    if (!storageOk) return '<h2>Trips</h2><div class="card alert">Storage unavailable, so trips can\'t be kept.</div>';
    if (!tripCache) { loadTrips(); return '<h2>Trips</h2><p class="hint">Loading…</p>'; }
    const f = fuelFactor();
    const trips = tripCache.filter((t) => t.distanceKm >= 0.1 || t.idleS >= 60);
    const t = selTrip && trips.find((x) => x.id === selTrip);
    if (t) {
      const L = (t.fuelLRaw || 0) * f;
      const mins = (t.end - t.start) / 60000;
      const rows = [
        ['Distance', `${t.distanceKm.toFixed(1)} km (OBD)${t.gpsKm ? ` · ${t.gpsKm.toFixed(1)} km (GPS)` : ''}`],
        ['Duration', `${Math.round(mins)} min · moving ${Math.round(t.driveS / 60)} min · idle ${Math.round(t.idleS / 60)} min`],
        ['Fuel (est.)', `${L.toFixed(2)} L · ${rupees(L * settings.dieselPricePerL)} · idle ${(idleRaw(t) * f).toFixed(2)} L`],
        ['Economy (est.)', L > 0.01 ? `${(t.distanceKm / L).toFixed(1)} km/L · ${rupees((L * settings.dieselPricePerL) / Math.max(0.1, t.distanceKm))}/km` : '—'],
        ['Speed', `avg ${Math.round(t.avgSpeed || 0)} km/h · max ${Math.round(t.maxSpeed)} km/h`],
        ['Driving', `${plural(t.hardAccel, 'hard acceleration')} · ${plural(t.hardBrake, 'hard brake')} · ${Math.round(t.highRpmS)} s above 3500 rpm · ${Math.round(t.overspeedS)} s above ${settings.overspeedKmh || 100} km/h`],
        ['Eco score', `${t.eco} / 100`],
      ];
      setTimeout(() => drawMap(t), 0);
      return `
        <div class="btns"><button id="b-tripback">← All trips</button></div>
        <h2>${esc(new Date(t.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</h2>
        ${t.gps?.length > 1 ? '<div id="map" class="map"></div>' : `<p class="hint">${settings.gpsTrips ? 'No GPS track for this trip.' : 'GPS trips are off in Settings.'}</p>`}
        <div class="card facts">${rows.map(([k, v]) => `<div class="fact"><div class="k">${k}</div><div>${esc(v)}</div></div>`).join('')}</div>
        <p class="hint">All trip figures are calculated. Fuel uses the engine power model × calibration ${f.toFixed(2)}.</p>`;
    }
    const tot = trips.reduce((a, x) => ({ km: a.km + x.distanceKm, L: a.L + (x.fuelLRaw || 0) * f }), { km: 0, L: 0 });
    return `
      <h2>Trips</h2>
      <div class="btns"><a class="btn" href="#reports">Reports (day, week, month)</a></div>
      <div class="counts">
        <div class="count"><b>${trips.length}</b><span>trips</span></div>
        <div class="count"><b>${tot.km < 100 ? tot.km.toFixed(1) : tot.km.toFixed(0)}</b><span>km logged</span></div>
        <div class="count"><b>${tot.L > 0.05 ? (tot.km / tot.L).toFixed(1) : '—'}</b><span>km/L (est.)</span></div>
      </div>
      ${trips.length ? `<div class="card">${trips.map((x) => {
        const L = (x.fuelLRaw || 0) * f;
        return `<button class="triprow" data-trip="${esc(x.id)}">
          <span><b>${esc(new Date(x.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</b><br>
          <span class="hint">${x.distanceKm.toFixed(1)} km${x.gpsKm ? ` (GPS ${x.gpsKm.toFixed(1)})` : ''} · ${Math.round((x.end - x.start) / 60000)} min · ${L.toFixed(2)} L · ${rupees(L * settings.dieselPricePerL)}</span></span>
          <span class="eco" data-eco="${x.eco >= 80 ? 'good' : x.eco >= 60 ? 'ok' : 'poor'}">${x.eco}</span></button>`;
      }).join('')}</div>
      <div class="btns"><button id="b-tripcsv">Trips CSV</button></div>` : '<div class="card"><p>No trips yet. Go live and drive; each session with movement becomes a trip.</p></div>'}
      <p class="hint">The number on the right is the eco score (0–100).</p>`;
  },

  fuel() {
    if (!storageOk) return '<h2>Fuel</h2><div class="card alert">Storage unavailable.</div>';
    if (!tripCache || !fillCache) { loadTrips(); return '<h2>Fuel</h2><p class="hint">Loading…</p>'; }
    const cal = calibrate(fillCache, tripCache);
    const f = fuelFactor();
    const price = settings.dieselPricePerL;
    const now = new Date(); const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const d30 = Date.now() - 30 * 86400000;
    const sum = (arr) => arr.reduce((a, x) => ({ km: a.km + x.distanceKm, L: a.L + (x.fuelLRaw || 0) * f, idleL: a.idleL + idleRaw(x) * f }), { km: 0, L: 0, idleL: 0 });
    const m = sum(tripCache.filter((t) => t.start >= monthStart));
    const last30 = sum(tripCache.filter((t) => t.start >= d30));
    const kmL = last30.L > 0.2 ? last30.km / last30.L : null;
    const spentMonth = fillCache.filter((x) => x.ts >= monthStart).reduce((a, x) => a + (x.rupees || 0), 0);
    const lastFull = fillCache.filter((x) => x.full).sort((a, b) => b.ts - a.ts)[0];
    const since = lastFull ? sum(tripCache.filter((t) => t.start >= lastFull.ts)) : null;
    const left = since ? Math.max(0, settings.tankLitres - since.L) : null;
    const range = left != null && kmL ? left * kmL : null;
    const big = (v, l, sub) => `<div class="count"><b>${v}</b><span>${l}</span>${sub ? `<span class="hint" style="display:block">${sub}</span>` : ''}</div>`;
    return `
      <h2>Fuel</h2>
      <div class="counts">
        ${big(kmL ? kmL.toFixed(1) : '—', 'km/L, last 30 days', 'estimate')}
        ${big(kmL ? '₹' + (price / kmL).toFixed(2) : '—', 'per km', 'estimate')}
        ${big(range ? Math.round(range) + ' km' : '—', 'range left', lastFull ? `since full fill ${new Date(lastFull.ts).toLocaleDateString()}` : 'log a full fill-up')}
      </div>
      <div class="card facts">
        <div class="fact"><div class="k">This month</div><div>${m.km.toFixed(0)} km logged · ${m.L.toFixed(1)} L est. · ${rupees(m.L * price)} est.<br><span class="hint">Idle used ${m.idleL.toFixed(2)} L (${rupees(m.idleL * price)})</span></div></div>
        <div class="fact"><div class="k">Spent (fill-ups)</div><div>${rupees(spentMonth)} this month <span class="tag measured">Your entries</span></div></div>
        <div class="fact"><div class="k">Fuel left (est.)</div><div>${left != null ? `${left.toFixed(1)} of ${settings.tankLitres} L` : '—'}<div class="why">The car doesn't report fuel level. This assumes the tank was full at your last full fill and only counts trips the app logged.</div></div></div>
        <div class="fact"><div class="k">Calibration</div><div>× ${f.toFixed(2)} ${cal.factor ? tag('calculated') : '<span class="tag unknown">Not calibrated</span>'}
          <div class="why">${cal.factor ? 'Learned from your full-tank fill-ups.' : 'Needs two full-tank fill-ups with the app logging most of the driving in between.'} Model: torque (PID 62) × RPM × 260 Nm, ${Math.round(FUEL_MODEL.efficiency * 100)}% efficiency. No fuel-rate PID on this car.</div></div></div>
      </div>
      <div class="card">
        <h3>Between full fills (actual)</h3>
        ${cal.pairs.length ? `<table class="raw"><thead><tr><th>To</th><th>km</th><th>L</th><th>km/L</th><th>App saw</th></tr></thead><tbody>
          ${cal.pairs.slice(-6).reverse().map((p) => `<tr><td>${new Date(p.to).toLocaleDateString()}</td><td>${Math.round(p.km)}</td><td>${p.litres}</td><td>${p.actualKmL.toFixed(1)}</td><td>${Math.round(p.coverage * 100)}%</td></tr>`).join('')}
        </tbody></table>` : '<p class="hint">Log two full-tank fill-ups (Settings → Add a fill-up) to see real km/L from the pump.</p>'}
        <p><a href="#prefs">Add a fill-up →</a></p>
      </div>`;
  },

  health() {
    const h = health;
    const sev = { high: 'Serious', medium: 'Check soon', low: 'Minor', unknown: 'Unknown' };
    const codeCard = (c, kind) => {
      const x = explain(c);
      return `<div class="row dtc" data-sev="${x.sev}">
        <div><b class="code">${esc(c)}</b> <span class="tag ${x.sev === 'high' ? 'sev-high' : x.sev === 'medium' ? 'unknown' : 'unsupported_vehicle'}">${sev[x.sev]}</span> <span class="hint">${kind}</span></div>
        <div>${esc(x.text)}${x.src ? ` <span class="hint">(meaning from ${esc(x.src)})</span>` : ''}</div>
        <div class="note">${esc(x.advice)}</div>
        ${x.safety ? '<div class="note" style="color:var(--orange)"><b>Safety-related:</b> please get this checked at a Tata service centre.</div>' : ''}
      </div>`;
    };
    const diff = h ? diffCodes(prevHealth, h) : null;
    return `
      <h2>Health</h2>
      ${pucBanner()}
      <div class="btns"><button class="primary" id="b-health" ${healthBusy || !bluetoothSupport().ok ? 'disabled' : ''}>${healthBusy ? 'Reading…' : 'Read codes and health'}</button></div>
      ${healthMsg ? `<p class="hint">${esc(healthMsg)}</p>` : ''}
      ${!h ? '<div class="card"><p>No health check yet. Tap the button with the ignition ON. It takes about 15 seconds and only reads.</p></div>' : `
      <p class="hint">Read ${esc(new Date(h.ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</p>
      <div class="counts">
        <div class="count"><b style="color:${h.mil ? 'var(--orange)' : 'var(--green)'}">${h.mil == null ? '—' : h.mil ? 'ON' : 'OFF'}</b><span>check-engine light</span></div>
        <div class="count"><b>${h.stored.length}</b><span>stored codes</span></div>
        <div class="count"><b>${h.pending.length}</b><span>pending codes</span></div>
      </div>
      ${diff && (diff.added.length || diff.cleared.length) ? `<div class="card"><b>Since the last check:</b> ${diff.added.length ? 'new ' + esc(diff.added.join(', ')) : ''}${diff.added.length && diff.cleared.length ? ' · ' : ''}${diff.cleared.length ? 'gone ' + esc(diff.cleared.join(', ')) : ''}</div>` : ''}
      <div class="card">
        <h3>Confirmed faults (stored)</h3>
        ${h.stored.length ? h.stored.map((c) => codeCard(c, 'stored')).join('') : '<p>None stored.</p>'}
      </div>
      <div class="card">
        <h3>Possible issues (pending)</h3>
        <p class="hint">Seen once; becomes stored if it happens again.</p>
        ${h.pending.length ? h.pending.map((c) => codeCard(c, 'pending')).join('') : '<p>None pending.</p>'}
      </div>
      <div class="card">
        <h3>Permanent codes</h3>
        ${h.permanent == null ? '<p class="hint">This ECU does not support permanent codes (Mode 0A). <span class="tag unsupported_vehicle">Unsupported by vehicle</span></p>' : h.permanent.length ? h.permanent.map((c) => codeCard(c, 'permanent')).join('') : '<p>None.</p>'}
      </div>
      ${h.freeze ? `<div class="card">
        <h3>Freeze frame (${esc(h.freeze.code)})</h3>
        <p class="hint">What the engine was doing when the code was set.</p>
        <table class="raw"><tbody>${h.freeze.values.map((v) => `<tr><td>${esc(v.name)}</td><td>${esc(Math.round(v.value * 100) / 100)} ${esc(v.unit)}</td></tr>`).join('')}</tbody></table>
      </div>` : ''}
      <div class="card">
        <h3>Counters</h3>
        <table class="raw"><tbody>${Object.values(h.counters).map((v) => `<tr><td>${esc(v.name)}</td><td>${esc(v.value)} ${esc(v.unit)}</td></tr>`).join('') || '<tr><td>—</td></tr>'}</tbody></table>
      </div>
      <div class="card">
        <h3>Readiness monitors</h3>
        <p class="hint">"Not ready" is normal for a while after codes are cleared or the battery is disconnected.</p>
        <table class="raw"><tbody>${h.monitors.filter((m) => m.available).map((m) => `<tr><td>${esc(m.name)}</td><td style="color:${m.complete ? 'var(--green)' : 'var(--orange)'}">${m.complete ? 'Ready' : 'Not ready'}</td></tr>`).join('') || '<tr><td>No monitors reported</td></tr>'}</tbody></table>
      </div>
      ${h.errors.length ? `<details class="card"><summary>Read problems (${h.errors.length})</summary><div class="v">${esc(h.errors.join(' · '))}</div></details>` : ''}
      <details class="card"><summary>Raw replies</summary><div class="logbox">${esc(Object.entries(h.raw).map(([k, v]) => `${k} → ${v}`).join('\n'))}</div></details>`}
      <p class="hint">This app never clears codes. Clearing hides faults and resets readiness; let a Tata service centre do it after a repair.</p>`;
  },

  connect() {
    const sup = bluetoothSupport();
    const st = elm.state;
    const live = report?.live || {};
    return `
      <h2>Adapter test</h2>
      ${sup.ok ? '' : `<div class="card alert"><b>Bluetooth not available.</b> ${esc(sup.reason)}</div>`}
      <div class="card">
        <ol class="rules" style="margin-bottom:8px">
          <li>Ignition <b>ON</b> (engine running is best). Adapter plugged in.</li>
          <li>Car Scanner fully closed (swipe it away from recent apps).</li>
          <li>Bluetooth and Location ON. Don't pair in Android settings.</li>
        </ol>
        <div class="btns">
          ${st === 'connected'
            ? `<button class="primary" id="b-test" ${busy ? 'disabled' : ''}>${busy ? 'Testing…' : 'Run adapter test'}</button>
               <button id="b-stop">Disconnect</button>`
            : `<button class="primary" id="b-conn" ${!sup.ok || st === 'connecting' ? 'disabled' : ''}>Connect to ${esc(ADAPTER.bleName)}</button>
               <button id="b-all" ${!sup.ok || st === 'connecting' ? 'disabled' : ''}>Show all devices</button>`}
        </div>
        <p class="hint">Pick <b>IOS-Vlink</b> in the list. "Show all devices" is only for when it doesn't appear.</p>
      </div>
      ${report ? `
      <div class="card">
        <div class="verdict ${report.passed ? 'ok' : 'no'}">${report.passed ? 'Passed: live data works' : esc(report.stopReason || 'Some checks failed')}</div>
        <p class="hint">${esc(new Date(report.finishedAt || report.startedAt).toLocaleString())}</p>
        <div class="livegrid">
          ${['RPM', 'Speed', 'Coolant', 'Module voltage'].map((k) => `<div><span>${k}</span><b class="big">${esc(live[k] ?? '—')}</b></div>`).join('')}
        </div>
        <p><b>Protocol:</b> ${esc(report.protocol || 'Unknown')}<br>
        <b>Adapter:</b> ${esc(report.adapter?.version || '—')} · ${esc(report.adapter?.voltage || '—')}<br>
        <b>Supported PIDs (${report.supportedPids?.length || 0}):</b> <span class="v">${esc((report.supportedPids || []).join(' '))}</span></p>
      </div>` : ''}
      ${steps.length ? `<div class="card"><h3>Steps</h3><ul class="steps">
        ${steps.map((x) => `<li class="${x.ok ? 'ok' : 'no'}"><span class="mk">${x.ok ? '✓' : '✗'}</span>
          <div><b>${esc(x.name)}</b> ${x.cmd ? `<span class="v">${esc(x.cmd)}</span>` : ''}${x.ms != null ? ` <span class="v">${x.ms} ms</span>` : ''}
          <div class="v">${esc(x.ok ? x.value : x.error || x.value)}</div></div></li>`).join('')}
      </ul></div>` : ''}
      <div class="card">
        <h3>Log</h3>
        <div class="logbox" id="logbox">${esc(log.items.map((e) => `${new Date(e.ts).toLocaleTimeString()} [${e.kind}] ${e.text}`).join('\n'))}${log.items.length ? '\n' : ''}</div>
        <div class="btns">
          <button id="b-copy">Copy log + report</button>
          <button id="b-dl">Download</button>
        </div>
        <div class="saved" id="copied" role="status"></div>
      </div>`;
  },

  profile() {
    return `
      <h2>Vehicle profile</h2>
      <div class="card alert">
        <h3>Open fault: P1101</h3>
        <p>The MAF sensor reads about half the expected airflow (11 g/s against 22–25 g/s at 1,935 rpm).
        Likely a dirty MAF or an intake leak after it. The app only reads codes; it never clears them.</p>
      </div>
      <div class="card facts">
        ${FACTS.map((f) => `
          <div class="fact">
            <div class="k">${esc(f.key)}</div>
            <div>${esc(f.value)} ${tag(f.label)}
              ${f.affects ? `<div class="why">Affects: ${esc(f.affects)}</div>` : ''}
              <div class="why">Source: ${esc(f.source)}</div>
            </div>
          </div>`).join('')}
      </div>`;
  },

  expect() {
    const groups = ['all', 'measured', 'to_verify', 'unknown', 'calculated', 'other'];
    const names = { all: 'All', measured: 'Measured', to_verify: 'To verify', unknown: 'Unknown', calculated: 'Calculated', other: 'Not used' };
    const inGroup = (c) => capFilter === 'all' || c.label === capFilter
      || (capFilter === 'other' && !['measured', 'to_verify', 'unknown', 'calculated'].includes(c.label));
    const count = (l) => CAPABILITIES.filter((c) => c.label === l).length;
    return `
      <h2>What to expect from this car</h2>
      <div class="counts">
        <div class="count"><b>${count('measured')}</b><span>seen working</span></div>
        <div class="count"><b>${count('to_verify') + count('unknown')}</b><span>to check from the car</span></div>
        <div class="count"><b>${count('calculated')}</b><span>calculated by the app</span></div>
      </div>
      <p class="hint">"Measured" means Car Scanner showed it on 19 Dec. The app re-checks everything from the car's own PID list in Phase 4.</p>
      <div class="filters" role="group" aria-label="Filter">
        ${groups.map((g) => `<button data-f="${g}" aria-pressed="${capFilter === g}">${names[g]}</button>`).join('')}
      </div>
      <div class="card">
        ${CAPABILITIES.filter(inGroup).map((c) => `
          <div class="row">
            <div><b>${esc(c.item)}</b> ${tag(c.label)}</div>
            ${c.pid ? `<div class="pid">PID ${esc(c.pid)}</div>` : ''}
            ${c.note ? `<div class="note">${esc(c.note)}</div>` : ''}
            ${c.affects ? `<div class="note">Affects: ${esc(c.affects)}</div>` : ''}
          </div>`).join('')}
      </div>`;
  },

  safety() {
    return `
      <h2>Read-only safety guard</h2>
      <div class="card"><ul class="rules">${SAFETY_SUMMARY.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>
      <div class="card">
        <h3>Try the guard</h3>
        <p class="hint">Type a command to see whether the app would send it. Nothing is sent anywhere; the adapter isn't connected yet.</p>
        <form class="tester" id="tform">
          <input id="tcmd" aria-label="Command" placeholder="e.g. 010C or 04" autocomplete="off" spellcheck="false">
          <button class="primary" type="submit">Check</button>
        </form>
        <div class="filters" style="margin-top:10px">
          ${['010C', '0105', '03', 'ATRV', '04', 'ATSH7E2', '2E F190'].map((c) => `<button data-try="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
        <div id="tout"></div>
      </div>
      <div class="card">
        <h3>Polling limits</h3>
        <p>Fast values about once a second, others every 3 or 15 seconds. At least ${POLLING.minGapMs} ms between requests
        (${POLLING.minGapMsKline} ms if the car turns out to use K-line). Everything slows ${POLLING.engineOffFactor}× with the engine off.
        Values older than ${POLLING.staleAfterMs / 1000} s are marked Stale.</p>
      </div>`;
  },

  help() {
    const sec = (title, items) => `<div class="card"><h3>${title}</h3><ol class="rules">${items.map((x) => `<li>${x}</li>`).join('')}</ol></div>`;
    return `
      <h2>Troubleshooting</h2>
      ${sec('IOS-Vlink does not show in the list', [
        'Ignition ON. The adapter LED should light up. If it stays dark, check fuse <b>F15 (Cluster/OBD, 10 A)</b> in the driver-side lower fuse box (where the adapter plugs in). That fuse also feeds the instrument cluster, so a dark cluster points to it.',
        'Close <b>Car Scanner</b> fully (swipe it away from recent apps). The adapter talks to only one app at a time.',
        'Turn on Bluetooth <b>and</b> Location. Chrome needs both to scan.',
        'Chrome: \u22ee \u2192 Settings \u2192 Site settings \u2192 <b>Nearby devices</b> (and Bluetooth) \u2192 Allow for this site.',
        'Don\u2019t pair it in Android\u2019s Bluetooth settings. If you did, tap Forget there and try again.',
        'Still nothing: tap <b>Show all devices</b> on the Adapter test page. Unplug the adapter for 10 seconds and plug it back in.',
      ])}
      ${sec('Connects, but no data', [
        'Run the <a href="#connect">Adapter test</a>. Your car uses K-line (KWP2000 fast init). The first request after connecting can take 3\u20135 seconds.',
        '"NO DATA" or "UNABLE TO CONNECT" with the ignition ON but the engine off is normal for a few values. Start the engine.',
        'If the test keeps failing: switch the ignition off for 30 seconds, then on again. This resets the K-line session.',
        '"Diagnostic-only mode" in Settings turns live polling off on purpose.',
      ])}
      ${sec('It disconnects while driving', [
        'The app retries by itself 6 times over about a minute, then stops. Tap <b>Connect and go live</b> to start again. The trip continues if it\u2019s within 5 minutes.',
        'Keep the phone unlocked with the app on screen. Chrome pauses Bluetooth when the screen is off or the app is in the background.',
        'Android \u2192 Settings \u2192 Apps \u2192 Chrome \u2192 Battery \u2192 <b>Unrestricted</b>. Motorola phones can be strict about this.',
        'Keep "Keep screen on while connected" ticked in Settings.',
      ])}
      ${sec('GPS trips are missing', [
        'Settings \u2192 "Record trips with GPS" ticked, and Chrome\u2019s Location permission set to Allow.',
        'Distance still comes from the car\u2019s speed (OBD), so trips are kept even without GPS.',
        'The map needs internet. Offline, you get the track shape only.',
      ])}
      ${sec('Data and updates', [
        'Everything is stored only in Chrome on this phone. Clearing Chrome\u2019s site data deletes it, so make a <b>Backup file</b> in Settings now and then.',
        'If the app looks old after an update, pull down to reload, or close it and open it again.',
        'Adapter quirks: this clone reports ELM327 v2.3 and needs about 250 ms per request on K-line. The app leaves at least 60 ms between requests and never sends programming commands.',
      ])}
      <div class="card"><h3>Still stuck?</h3><p>On the <a href="#connect">Adapter test</a> page, tap <b>Copy log + report</b> and paste it in the chat.</p></div>`;
  },

  reports() {
    if (!storageOk) return '<h2>Reports</h2><div class="card alert">Storage unavailable, so there is nothing to report.</div>';
    if (!repData) { loadReportData(); return '<h2>Reports</h2><p class="hint">Loading…</p>'; }
    const r = buildReport({ kind: repKind, anchor: repAnchor, ...repData, settings });
    const t = r.totals;
    const atNow = Date.now() >= r.from && Date.now() < r.to;
    const facts = [
      ['Trips', `${t.trips} · moving ${Math.round(t.driveMin)} min · idle ${Math.round(t.idleMin)} min`],
      ['Distance', `${fmt(t.km)} km (OBD)${t.gpsKm ? ` · ${fmt(t.gpsKm)} km (GPS)` : ''}`],
      ['Fuel (est.)', `${fmt(t.fuelL, 2)} L · ${rupees(t.rupees)} · idling ${fmt(t.idleL, 2)} L`],
      ['Economy (est.)', t.kmL ? `${fmt(t.kmL)} km/L · ${rupees(t.rupeesPerKm * 100)} per 100 km` : '\u2014'],
      ['Engine on', `${fmt(t.engineH, 1)} h (app connected)`],
      ['Driving', `${plural(t.hardAccel, 'hard acceleration')} · ${plural(t.hardBrake, 'hard brake')} · ${Math.round(t.highRpmMin)} min above 3500 rpm · ${Math.round(t.overspeedMin)} min above ${settings.overspeedKmh || 100} km/h${t.maxSpeed != null ? ` · max ${Math.round(t.maxSpeed)} km/h` : ''}`],
      ['Eco score', t.eco != null ? `${t.eco} / 100` : '\u2014'],
      ['Fill-ups', r.fillups.length ? `${r.fillups.length} · ${fmt(t.fillL, 2)} L · ${rupees(t.fillRupees)}` : 'None logged'],
      ['Fault codes', r.codes.last ? `${r.codes.last.stored.join(', ') || 'none stored'}${r.codes.last.pending.length ? ` · pending ${r.codes.last.pending.join(', ')}` : ''} · light ${r.codes.last.mil ? 'ON' : 'OFF'} (${plural(r.codes.reads, 'read')})` : 'Not read in this period'],
    ];
    const maxKm = Math.max(1, ...r.days.map((d) => d.km));
    return `
      <h2>${REPORT_KINDS[repKind]} report</h2>
      <div class="seg noprint">${Object.entries(REPORT_KINDS).map(([k, v]) => `<button data-rk="${k}" aria-pressed="${k === repKind}">${v.replace('ly', '').replace('Dai', 'Day')}</button>`).join('')}</div>
      <div class="periodnav"><button id="b-rprev" class="noprint" aria-label="Previous">\u2190</button><b>${esc(r.label)}</b><button id="b-rnext" class="noprint" aria-label="Next" ${atNow ? 'disabled' : ''}>\u2192</button></div>
      <div class="counts">
        <div class="count"><b>${fmt(t.km, 0)}</b><span>km</span></div>
        <div class="count"><b>${t.kmL ? fmt(t.kmL) : '\u2014'}</b><span>km/L (est.)</span></div>
        <div class="count"><b>${rupees(t.rupees)}</b><span>fuel (est.)</span></div>
      </div>
      <div class="card facts">${facts.map(([k, v]) => `<div class="fact"><div class="k">${k}</div><div>${esc(v)}</div></div>`).join('')}</div>
      ${r.days.length ? `<div class="card"><h3>By day</h3><table class="raw days"><thead><tr><th>Day</th><th>km</th><th>L (est.)</th><th>₹ (est.)</th><th>km/L</th></tr></thead><tbody>
        ${r.days.filter((d) => repKind === 'week' || d.trips).map((d) => `<tr><td>${esc(d.label)}</td><td><span class="kmbar" style="width:${Math.round((d.km / maxKm) * 60)}px"></span>${d.trips ? fmt(d.km) : '\u2014'}</td><td>${d.trips ? fmt(d.fuelL, 2) : ''}</td><td>${d.trips ? rupees(d.rupees) : ''}</td><td>${d.kmL ? fmt(d.kmL) : ''}</td></tr>`).join('') || '<tr><td colspan="5">No driving this month.</td></tr>'}
      </tbody></table></div>` : ''}
      ${r.trips.length ? `<div class="card"><h3>Trips</h3><table class="raw"><thead><tr><th>Start</th><th>km</th><th>min</th><th>L (est.)</th><th>Eco</th></tr></thead><tbody>
        ${r.trips.map((x) => `<tr><td>${esc(new Date(x.start).toLocaleString([], repKind === 'day' ? { timeStyle: 'short' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</td><td>${fmt(x.distanceKm)}</td><td>${Math.round((x.end - x.start) / 60000)}</td><td>${fmt(x.fuelEstL, 2)}</td><td>${x.eco ?? ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="card"><p>No trips in this period.</p></div>'}
      <div class="btns noprint"><button id="b-repcsv">CSV</button><button id="b-reppdf">PDF</button></div>
      <p class="hint">Fuel, ₹ and km/L are estimates from engine torque and rpm${r.calibrated ? `, calibrated from your fill-ups (×${r.factor})` : ', not calibrated yet (log two full-tank fill-ups)'}. Diesel at ₹${esc(r.price)}/L. Only drives with the app connected are counted. Tata Nexon XZ 2018 · 1.5 diesel · generated ${esc(new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}.</p>
      <p class="hint noprint">PDF opens the print screen: choose <b>Save as PDF</b> as the printer.</p>`;
  },

  ask() {
    const ai = settings.cloudAi || {};
    return `
      <h2>Ask</h2>
      <form class="card" id="askform">
        <label for="askq">Ask about your car</label>
        <div class="tester askrow"><input id="askq" type="text" placeholder="e.g. Why is my mileage low?" autocomplete="on" autocorrect="on" autocapitalize="sentences" spellcheck="true" enterkeyhint="send">
        <button class="primary" type="submit" ${askBusy ? 'disabled' : ''}>${askBusy ? 'Checking…' : 'Ask'}</button></div>
        <div class="filters" style="margin-top:10px">${QUICK.map((q) => `<button type="button" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <p class="hint">Answers come only from data this app collected. ${ai.enabled && ai.apiKey ? 'Cloud AI is on (Settings).' : 'Rule-based, works offline. Cloud AI is optional in Settings.'} The app never clears codes or changes ECU settings.</p>
      </form>
      ${askLog.length ? askLog.map(answerHtml).join('') : '<div class="card"><p>Pick a quick question or type your own.</p></div>'}`;
  },

  prefs() {
    const s = settings;
    return `
      <h2>Settings</h2>
      <form class="card" id="sform">
        <label for="odo">Odometer (km) <span class="hint">used for the fill-up log and monthly cost</span></label>
        <input id="odo" type="number" inputmode="numeric" min="0" step="1" value="${s.odometerKm ?? ''}" placeholder="Read it off the dash">
        <label for="price">Diesel price (₹ per litre)</label>
        <input id="price" type="number" inputmode="decimal" min="1" step="0.01" value="${esc(s.dieselPricePerL)}">
        <label for="tank">Fuel tank (L) <span class="hint">44 L from your manual</span></label>
        <input id="tank" type="number" inputmode="decimal" min="1" step="1" value="${esc(s.tankLitres)}">
        <label for="punit">Pressure unit</label>
        <select id="punit">
          <option value="kPa" ${s.pressureUnit === 'kPa' ? 'selected' : ''}>kPa</option>
          <option value="bar" ${s.pressureUnit === 'bar' ? 'selected' : ''}>bar</option>
        </select>
        <label for="ovs">Overspeed warning (km/h)</label>
        <input id="ovs" type="number" inputmode="numeric" min="40" max="160" step="5" value="${esc(s.overspeedKmh || 100)}">
        <label for="ret">Keep raw sensor data for (days) <span class="hint">trips and fill-ups are kept until you delete them</span></label>
        <input id="ret" type="number" inputmode="numeric" min="7" max="3650" step="1" value="${esc(s.retentionDays)}">
        <label for="puc">PUC (emission) certificate valid until <span class="hint">reminder 30 days before</span></label>
        <input id="puc" type="date" value="${esc(s.pucValidUntil || '')}">
        <div class="check"><input id="gps" type="checkbox" ${s.gpsTrips ? 'checked' : ''}><label for="gps" style="margin:0">Record trips with GPS</label></div>
        <div class="check"><input id="wake" type="checkbox" ${s.keepScreenOn ? 'checked' : ''}><label for="wake" style="margin:0">Keep screen on while connected</label></div>
        <div class="check"><input id="diag" type="checkbox" ${s.diagnosticOnly ? 'checked' : ''}><label for="diag" style="margin:0">Diagnostic-only mode (codes and PID list, no live polling)</label></div>
        <button class="primary" type="submit">Save</button>
        <div class="saved" id="saved" role="status"></div>
      </form>
      ${dataCard()}
      ${sharePrefs()}
      ${kidsPrefs()}
      <form class="card" id="aiform">
        <h3>Cloud AI (optional)</h3>
        <p>Off by default. When on, each question in Ask also goes to Claude (Anthropic) with your own API key. The rule-based answer always shows too.</p>
        <p class="hint">What is sent: your question and the findings list (fault codes, sensor summaries, trip totals, odometer). No GPS location, no raw log. Each question costs a little on your Anthropic account. The key is saved only on this phone.</p>
        <div class="check"><input id="aion" type="checkbox" ${s.cloudAi?.enabled ? 'checked' : ''}><label for="aion" style="margin:0">Use cloud AI in Ask</label></div>
        <label for="aikey">Anthropic API key</label>
        <input id="aikey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" value="${esc(s.cloudAi?.apiKey || '')}">
        <button class="primary" type="submit">Save</button>
        <div class="saved" id="aisaved" role="status"></div>
      </form>
      <div class="card">
        <h3>Adapter</h3>
        <p>Pair with <b>${esc(ADAPTER.bleName)}</b> from inside the app (Phase 3). Don't pair it in Android's Bluetooth settings, and close Car Scanner first.</p>
        <p class="hint">Units: km, km/L, °C. Tank and price feed range and ₹ per km. Saved on this phone only.</p>
      </div>`;
  },
};

function dataCard() {
  if (!storageOk) return '<div class="card alert"><h3>Storage</h3><p>On-phone storage is not available in this browser, so nothing is saved.</p></div>';
  const d = dataInfo;
  if (!d) { refreshData(); return '<div class="card"><h3>Saved data</h3><p class="hint">Loading…</p></div>'; }
  const dur = (s) => { const m = Math.round((s.end - s.start) / 60000); return m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`; };
  return `
    <div class="card">
      <h3>Saved data (on this phone)</h3>
      <p>${d.counts.telemetry.toLocaleString()} readings · ${d.counts.sessions} sessions · ${d.counts.fillups} fill-ups · ${d.counts.logs} log lines</p>
      ${d.sessions.length ? `<table class="raw"><thead><tr><th>Session</th><th>Length</th><th>Readings</th></tr></thead><tbody>
        ${d.sessions.map((s) => `<tr><td>${esc(new Date(s.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</td><td>${dur(s)}</td><td>${s.samples}</td></tr>`).join('')}
      </tbody></table>` : '<p class="hint">No sessions yet. Go live to start one.</p>'}
      <div class="btns">
        <button id="b-csv">Readings CSV</button>
        <button id="b-backup">Backup file</button>
        <button id="b-restore">Restore backup</button>
        <button id="b-del">${delArmed ? 'Tap again to delete readings' : 'Delete readings'}</button>
      </div>
      <input type="file" id="f-restore" accept=".json,application/json" hidden>
      <div class="saved" id="datamsg" role="status"></div>
    </div>
    <form class="card" id="fform">
      <h3>Add a fill-up</h3>
      <p class="hint">Fill to the brim (auto cut-off) for the best fuel estimates. Saved on this phone.</p>
      <label for="fl">Litres</label><input id="fl" type="number" inputmode="decimal" step="0.01" min="0.1" required>
      <label for="fr">Amount (₹)</label><input id="fr" type="number" inputmode="decimal" step="0.01" min="0">
      <label for="fo">Odometer (km)</label><input id="fo" type="number" inputmode="numeric" step="1" min="0" value="${esc(settings.odometerKm ?? '')}" required>
      <div class="check"><input id="ff" type="checkbox" checked><label for="ff" style="margin:0">Full tank</label></div>
      <button class="primary" type="submit">Save fill-up</button>
      ${d.fillups.length ? `<table class="raw" style="margin-top:10px"><thead><tr><th>Date</th><th>L</th><th>₹</th><th>km</th></tr></thead><tbody>
        ${d.fillups.map((f) => `<tr><td>${esc(new Date(f.ts).toLocaleDateString())}</td><td>${esc(f.litres)}</td><td>${esc(f.rupees ?? '')}</td><td>${esc(f.odometerKm)}${f.full ? '' : ' (part)'}</td></tr>`).join('')}
      </tbody></table>` : ''}
    </form>`;
}

async function refreshData() {
  if (!storageOk) return;
  const counts = {};
  for (const s of ['telemetry', 'sessions', 'fillups', 'logs']) counts[s] = await store.count(s);
  dataInfo = { counts, sessions: await store.recent('sessions', 8), fillups: await store.recent('fillups', 8, 'ts') };
  if (location.hash === '#prefs') render();
}

async function loadTrips() {
  if (!storageOk) return;
  tripCache = await store.recent('trips', 500, 'start');
  fillCache = await store.all('fillups');
  const cal = calibrate(fillCache, tripCache);
  if (cal.factor && Math.abs(cal.factor - fuelFactor()) > 0.01) { settings.fuelFactor = Math.round(cal.factor * 1000) / 1000; saveSettings(settings); }
  const v = location.hash.slice(1);
  if (v === 'trips' || v === 'fuel') render();
}

let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (leafletP) return leafletP;
  leafletP = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; js.onload = res; js.onerror = () => rej(new Error('Map library did not load (offline?)')); document.head.appendChild(js);
  });
  return leafletP;
}
async function drawMap(t) {
  const el = document.getElementById('map');
  if (!el || !t.gps || t.gps.length < 2) return;
  try {
    await loadLeaflet();
    const map = window.L.map(el, { attributionControl: true });
    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const line = window.L.polyline(t.gps.map((p) => [p[0], p[1]]), { color: '#0067a3', weight: 5 }).addTo(map);
    window.L.circleMarker(t.gps[0], { radius: 7, color: '#00745a', fillOpacity: 1 }).addTo(map);
    window.L.circleMarker(t.gps[t.gps.length - 1], { radius: 7, color: '#a85a00', fillOpacity: 1 }).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [20, 20] });
  } catch (e) {
    // Offline fallback: draw the track as a plain outline.
    const pts = t.gps.map((p) => [p[1], -p[0]]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const w = Math.max(x1 - x0, 1e-6), h = Math.max(y1 - y0, 1e-6), sc = 300 / Math.max(w, h);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${((p[0] - x0) * sc + 10).toFixed(1)},${((p[1] - y0) * sc + 10).toFixed(1)}`).join('');
    el.innerHTML = `<svg viewBox="0 0 ${w * sc + 20} ${h * sc + 20}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"><path d="${path}" fill="none" stroke="#0067a3" stroke-width="4" stroke-linejoin="round"/></svg><p class="hint" style="position:relative;top:-40px;padding:0 10px">Map tiles need internet. Showing the track shape only.</p>`;
  }
}

function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const dataMsg = (t) => { const el = document.getElementById('datamsg'); if (el) el.textContent = t; };

function render() {
  let v = location.hash.slice(1);
  if (v === 'expect') v = 'profile';
  const tabV = v === 'reports' ? 'trips' : ['help', 'connect', 'safety'].includes(v) ? 'profile' : v;
  if (!views[v]) v = 'live';
  const kid = kidsMode();
  document.body.classList.toggle('kidsmode', kid);
  const mb = document.getElementById('modebtn');
  if (mb) mb.textContent = gateStep ? 'Cancel' : kid ? 'Grown-up mode' : 'Kids mode';
  const warn = document.getElementById('warn');
  if (warn) warn.textContent = kid ? 'Ask a grown-up before using this screen in a moving car.' : "Don't use this while driving. Set it up when parked, or let a passenger do it.";
  if (gateStep) { view.innerHTML = gateView(); document.getElementById('pin1')?.focus(); return; }
  if (kid) { factTs = Date.now(); view.innerHTML = views.kids(); updateKids(); return; }
  view.innerHTML = v === 'profile'
    ? views.profile() + `<div class="btns"><a class="btn" href="#connect">Adapter test</a><a class="btn" href="#safety">Safety guard</a><a class="btn" href="#help">Troubleshooting</a></div>` + views.expect()
    : views[v]();
  if (v === 'live') { updateLiveHeader(); updateTiles(); }
  document.querySelectorAll('.tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.v === tabV ? 'page' : 'false'));
  updateSharePill();
  
}

function showCheck(cmd) {
  const out = document.getElementById('tout');
  if (!out) return;
  const r = checkCommand(cmd);
  out.innerHTML = `<div class="result ${r.ok ? 'ok' : 'no'}"><b>${esc(cmd.toUpperCase())}</b>: ${r.ok ? 'Allowed (read-only)' : 'Blocked. ' + esc(r.reason)}</div>`;
}

function bundle() {
  return `NEXON ADAPTER TEST\n\nREPORT\n${JSON.stringify(report, null, 2)}\n\nLOG\n${log.toText()}\n`;
}

async function doConnect(all) {
  try {
    await elm.pick(all);
    await elm.connect();
  } catch (e) {
    const msg = e.name === 'NotFoundError' ? 'No adapter chosen (picker closed).' : e.message;
    log.add('error', msg);
    elm.setState('disconnected', msg);
  }
}

async function doTest() {
  busy = true; steps = []; render();
  try {
    report = await runAdapterTest(elm, (s) => { steps.push(s); render(); });
    report.adapterUuids = elm.uuids;
    saveLast(report);
    if (storageOk) store.put('pidInventory', { key: 'current', ts: Date.now(), supported: report.supportedPids, protocol: report.protocol, adapter: report.adapter, uuids: report.adapterUuids, report }).catch(() => {});
    log.add('info', report.passed ? 'Adapter test PASSED' : `Adapter test stopped: ${report.stopReason || 'some checks failed'}`);
  } catch (e) {
    log.add('error', e.message);
  }
  busy = false; render();
}

view.addEventListener('click', (e) => {
  const id = e.target.closest('button')?.id;
  if (id === 'b-conn') return doConnect(false);
  if (id === 'b-all') return doConnect(true);
  if (id === 'b-test') { poller.stop('adapter test'); wantLive = false; return doTest(); }
  if (id === 'b-live') return goLive();
  if (id === 'b-health') return doHealth();
  if (id === 'b-sharestop') { const c = shareCfg(); settings = { ...settings, share: { ...c, on: false } }; saveSettings(settings); unpublish(c.db, c.id); shareMsg = 'Sharing stopped. Viewers see "Sharing has stopped".'; updateSharePill(); render(); return; }
  if (id === 'b-sharenew') { const c = shareCfg(); unpublish(c.db, c.id); settings = { ...settings, share: { ...c, ...newShareIds() } }; saveSettings(settings); shareMsg = 'New link made. Send it again to your viewers.'; render(); shareTick(true); return; }
  if (id === 'b-sharesend') { const l = myShareLink(); if (navigator.share) navigator.share({ title: "Shree's Board live", text: 'Watch the car live', url: l }).catch(() => {}); else navigator.clipboard?.writeText(l).then(() => { shareMsg = 'Link copied.'; document.getElementById('sharemsg').textContent = shareMsg; }); return; }
  if (id === 'b-copyrules') { navigator.clipboard?.writeText(SHARE_RULES).then(() => { e.target.textContent = 'Copied'; }); return; }
  if (id === 'b-gatecancel') { gateStep = null; gateMsg = ''; render(); return; }
  const aq = e.target.closest('[data-q]');
  if (aq) return ask(aq.dataset.q);
  const tr = e.target.closest('[data-trip]');
  if (tr) { selTrip = tr.dataset.trip; render(); window.scrollTo(0, 0); return; }
  const rk = e.target.closest('[data-rk]');
  if (rk) { repKind = rk.dataset.rk; render(); return; }
  if (id === 'b-rprev' || id === 'b-rnext') { repAnchor = shift(repKind, repAnchor, id === 'b-rprev' ? -1 : 1); if (repAnchor > Date.now()) repAnchor = Date.now(); render(); return; }
  if (id === 'b-repcsv') { const r = buildReport({ kind: repKind, anchor: repAnchor, ...repData, settings }); download(`nexon-${repKind}-report-${new Date(r.from).toISOString().slice(0, 10)}.csv`, reportCsv(r), 'text/csv'); return; }
  if (id === 'b-reppdf') { const old = document.title; document.title = `Nexon ${repKind} report`; window.print(); document.title = old; return; }
  if (id === 'b-tripback') { selTrip = null; render(); return; }
  if (id === 'b-tripcsv') {
    const f = fuelFactor();
    download(`nexon-trips-${stamp()}.csv`, toCsv(tripCache.map((t) => ({ ...t, startIso: new Date(t.start).toISOString(), endIso: new Date(t.end).toISOString(), fuelEstL: ((t.fuelLRaw || 0) * f).toFixed(3), rupeesEst: Math.round((t.fuelLRaw || 0) * f * settings.dieselPricePerL) })),
      ['startIso', 'endIso', 'distanceKm', 'gpsKm', 'fuelEstL', 'rupeesEst', 'idleS', 'driveS', 'maxSpeed', 'avgSpeed', 'hardAccel', 'hardBrake', 'highRpmS', 'overspeedS', 'eco']), 'text/csv');
    return;
  }
  if (id === 'b-csv') {
    store.flush().then(() => store.telemetryRange()).then((rows) => { download(`nexon-readings-${stamp()}.csv`, telemetryCsv(rows), 'text/csv'); dataMsg(`Exported ${rows.length} readings.`); });
    return;
  }
  if (id === 'b-backup') {
    store.flush().then(() => store.backup({ settings, adapterTest: report })).then((b) => { download(`nexon-backup-${stamp()}.json`, JSON.stringify(b), 'application/json'); dataMsg('Backup saved to Downloads.'); });
    return;
  }
  if (id === 'b-restore') { document.getElementById('f-restore').click(); return; }
  if (id === 'b-del') {
    if (!delArmed) { delArmed = true; render(); setTimeout(() => { delArmed = false; if (location.hash === '#prefs') render(); }, 5000); return; }
    delArmed = false;
    store.clear('telemetry').then(() => store.clear('sessions')).then(() => { dataInfo = null; render(); });
    return;
  }
  if (id === 'b-livestop') return stopLive();
  if (id === 'b-stop') return elm.disconnect();
  if (id === 'b-copy') {
    navigator.clipboard.writeText(bundle()).then(() => (document.getElementById('copied').textContent = 'Copied. Paste it in the chat.'))
      .catch(() => (document.getElementById('copied').textContent = 'Copy blocked. Use Download instead.'));
    return;
  }
  if (id === 'b-dl') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bundle()], { type: 'text/plain' }));
    a.download = `nexon-adapter-test-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    a.click();
    return;
  }
  const f = e.target.closest('[data-f]');
  if (f) { capFilter = f.dataset.f; render(); return; }
  const t = e.target.closest('[data-try]');
  if (t) { document.getElementById('tcmd').value = t.dataset.try; showCheck(t.dataset.try); }
});

view.addEventListener('change', async (e) => {
  if (e.target.id !== 'f-restore' || !e.target.files[0]) return;
  try {
    const obj = JSON.parse(await e.target.files[0].text());
    const n = await store.restore(obj);
    if (obj.settings) { settings = { ...settings, ...obj.settings }; saveSettings(settings); }
    if (obj.adapterTest) { report = obj.adapterTest; saveLast(report); }
    dataInfo = null; render();
    setTimeout(() => dataMsg(`Restored ${n.telemetry} readings, ${n.sessions} sessions, ${n.fillups} fill-ups.`), 300);
  } catch (err) { dataMsg(`Restore failed: ${err.message}`); }
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'fform') {
    const n = (id) => { const x = parseFloat(document.getElementById(id).value); return Number.isFinite(x) ? x : null; };
    const f = { ts: Date.now(), litres: n('fl'), rupees: n('fr'), odometerKm: n('fo'), full: document.getElementById('ff').checked };
    if (!f.litres || f.odometerKm == null) return;
    if (f.odometerKm > (settings.odometerKm || 0)) { settings.odometerKm = f.odometerKm; saveSettings(settings); }
    store.put('fillups', f).then(() => { dataInfo = null; render(); });
    return;
  }
  if (e.target.id === 'askform') { const el = document.getElementById('askq'); const q = el.value; el.value = ''; ask(q); return; }
  if (e.target.id === 'aiform') {
    const key = document.getElementById('aikey').value.trim();
    settings = { ...settings, cloudAi: { enabled: document.getElementById('aion').checked && !!key, apiKey: key } };
    document.getElementById('aisaved').textContent = !saveSettings(settings) ? "Couldn't save here." : settings.cloudAi.enabled ? 'Saved. Cloud AI is on.' : key ? 'Saved. Cloud AI is off.' : 'Saved. No key, so cloud AI is off.';
    return;
  }
  if (e.target.id === 'tform') { showCheck(document.getElementById('tcmd').value); return; }
  if (e.target.id === 'gateform') {
    const p1 = document.getElementById('pin1').value.trim();
    if (gateStep === 'setpin') {
      if (!/^\d{4}$/.test(p1)) { gateMsg = 'Use exactly 4 digits.'; render(); return; }
      if (p1 !== document.getElementById('pin2').value.trim()) { gateMsg = 'The two PINs are different. Try again.'; render(); return; }
      settings = { ...settings, kids: { ...kidsCfg(), pin: p1 } }; setMode('child'); return;
    }
    const odo = parseFloat(document.getElementById('pinodo')?.value);
    if (p1 === kidsCfg().pin || (Number.isFinite(odo) && settings.odometerKm && Math.round(odo) === Math.round(settings.odometerKm))) { setMode('grownup'); return; }
    gateMsg = 'That is not the PIN.'; render(); return;
  }
  if (e.target.id === 'shareform') {
    const db = cleanDbUrl(document.getElementById('sdb').value);
    if (!db) { document.getElementById('sharemsg').textContent = 'That is not a Firebase database URL. It ends in firebaseio.com or firebasedatabase.app.'; return; }
    const c = shareCfg();
    const ids = c.id && c.key && c.db === db ? {} : newShareIds();
    settings = { ...settings, share: { ...c, ...ids, db, name: document.getElementById('sname').value.trim().slice(0, 20), on: true } };
    saveSettings(settings); shareMsg = 'Sharing is on. Sending a first update…'; render(); updateSharePill(); shareTick(true);
    return;
  }
  if (e.target.id === 'kform') {
    const g = (id) => document.getElementById(id);
    const gate = g('kgate').checked;
    const newPin = g('kpin').value.trim();
    if (newPin && !/^\d{4}$/.test(newPin)) { g('ksaved').textContent = 'The PIN must be exactly 4 digits.'; return; }
    settings = { ...settings, kids: { ...kidsCfg(), childName: g('kname').value.trim().slice(0, 20), ageGroup: g('kage').value, mascotName: g('kmascot').value.trim().slice(0, 16) || 'Nexy', sound: g('ksound').checked, gate, pin: newPin || kidsCfg().pin } };
    g('ksaved').textContent = saveSettings(settings) ? 'Saved on this phone.' : "Couldn't save here.";
    g('kpin').value = '';
    return;
  }
  if (e.target.id === 'sform') {
    const num = (id) => { const x = parseFloat(document.getElementById(id).value); return Number.isFinite(x) ? x : null; };
    settings = {
      ...settings,
      odometerKm: num('odo'),
      dieselPricePerL: num('price') ?? settings.dieselPricePerL,
      tankLitres: num('tank') ?? VEHICLE.tankLitres,
      pressureUnit: document.getElementById('punit').value,
      retentionDays: num('ret') ?? settings.retentionDays,
      overspeedKmh: num('ovs') ?? 100,
      gpsTrips: document.getElementById('gps').checked,
      keepScreenOn: document.getElementById('wake').checked,
      diagnosticOnly: document.getElementById('diag').checked,
      pucValidUntil: document.getElementById('puc').value || null,
    };
    document.getElementById('saved').textContent = saveSettings(settings)
      ? 'Saved on this phone.'
      : "Couldn't save here (storage blocked). It will work in the installed app.";
  }
});

addEventListener('hashchange', () => { if (location.hash === '#prefs') dataInfo = null; if (location.hash === '#trips' || location.hash === '#fuel') { tripCache = null; fillCache = null; } if (location.hash === '#reports') repData = null; render(); });

// Open storage, prune old data, and show the last saved values so history survives a restart.
store.open().then(async () => {
  storageOk = true;
  const pruned = await store.prune(settings.retentionDays || 365).catch(() => 0);
  if (pruned) log.add('info', `Pruned ${pruned} old rows`);
  const last = await store.lastValues([...TILES.map((t) => t.key).filter((k) => k !== 'BOOST' && k !== 'RV'), '33', 'ATRV']);
  for (const [pid, r] of Object.entries(last)) {
    if (!r.ok) continue;
    const key = pid === 'ATRV' ? 'RV' : pid;
    if (!poller.latest[key]) poller.latest[key] = { ...r, fromStorage: true };
  }
  if (Object.keys(last).length) log.add('info', `Loaded last saved values (${Object.keys(last).length} sensors)`);
  const hs = await store.recent('dtcs', 2, 'ts').catch(() => []);
  if (hs[0]) { health = hs[0]; prevHealth = hs[1] || null; }
  const g = await store.get('kv', 'gears').catch(() => null);
  if (g) { gearRatios = g.ratios || []; gears = g.centroids || null; }
  render();
}).catch((e) => { storageOk = false; log.add('warn', `Storage unavailable: ${e.message}`); });
// Offline support when hosted on its own HTTPS address (blocked inside claude.ai, which is fine).
if ('serviceWorker' in navigator) {
  // When a new release takes over, reload once so the new look and code show at once.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded && !(poller && poller.running)) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
}
render();
