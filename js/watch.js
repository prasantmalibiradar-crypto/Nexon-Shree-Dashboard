// Viewer for the live share link. No login, no app. Reads the owner's Firebase node over
// the REST streaming API and decrypts it with the key from the link's #fragment.
import { open } from './share.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qs = new URLSearchParams(location.search);
const db = (qs.get('db') || '').toLowerCase();
const [id, key] = location.hash.slice(1).split('.');
const OK_DB = /^[a-z0-9-]+(\.[a-z0-9-]+)?\.(firebaseio\.com|firebasedatabase\.app)$/;
let snap = null, ended = false, mapAt = null;

function ago(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function card(id, title, value, unit, word, lvl) {
  return `<section class="kcard lvl-${lvl}" id="w-${id}"><div class="khead"><h3>${esc(title)}</h3></div>
    <p class="kval"><b class="kn">${value == null ? '—' : esc(value)}</b> <span class="ku">${value == null ? '' : esc(unit)}</span></p>
    <p class="kstatus">${esc(word)}</p></section>`;
}

function render() {
  if (!OK_DB.test(db) || !id || !key) { $('wtitle').textContent = 'This link is not complete'; $('wline').textContent = 'Ask for the share link again.'; return; }
  if (ended || !snap) {
    $('wtitle').textContent = ended ? 'Sharing has stopped' : 'Waiting for the car…';
    $('wline').textContent = ended ? 'The driver turned sharing off.' : 'Nothing shared yet. The driver needs to be connected and sharing.';
    $('wstate').textContent = ended ? 'Not sharing' : 'Waiting'; $('wstate').className = 'kpill lvl-none';
    $('wcards').innerHTML = '';
    return;
  }
  const s = snap;
  const fresh = Date.now() - s.ts < 30000;
  $('wtitle').textContent = s.name ? `${s.name}'s car` : 'The car';
  $('wline').textContent = fresh ? (s.conn === 'connected' ? (s.speed > 0 ? `Driving at ${s.speed} km/h` : 'Stopped') : 'The phone is not connected to the car right now') : `Last update ${ago(s.ts)}`;
  $('wstate').textContent = fresh ? 'Live' : 'Offline'; $('wstate').className = 'kpill ' + (fresh ? 'lvl-ok' : 'lvl-none');
  const temp = s.coolant == null ? 'none' : s.coolant >= 108 ? 'warn' : s.coolant >= 100 ? 'attn' : 'ok';
  let html =
    card('speed', 'Speed', s.speed, 'km/h', s.speed == null ? 'No reading' : s.speed < 1 ? 'Stopped' : 'Moving', s.speed == null ? 'none' : 'info') +
    card('rpm', 'Engine speed', s.rpm, 'RPM', s.rpm == null ? 'No reading' : s.rpm < 1 ? 'Engine off' : 'Engine running', s.rpm == null ? 'none' : 'info') +
    card('temp', 'Engine temperature', s.coolant, '°C', s.coolant == null ? 'No reading' : temp === 'ok' ? 'Normal' : temp === 'attn' ? 'Warm' : 'Hot', temp) +
    card('volt', 'Battery', s.volt, 'V', s.volt == null ? 'No reading' : 'Measured', s.volt == null ? 'none' : 'info') +
    card('trip', 'This trip (estimate)', s.trip ? s.trip.km : null, 'km', s.trip ? `${s.trip.min} min · about ${s.trip.fuelL} L diesel` : 'No trip yet', s.trip ? 'info' : 'none') +
    card('worry', 'Car messages', null, '', s.worry ? 'The car reported something new. The driver will check it.' : 'Nothing new', s.worry ? 'attn' : 'ok');
  html += `<section class="kcard" id="w-map"><div class="khead"><h3>Where the car is</h3></div><div class="kmap" id="wmap"></div><p class="kupd hint" id="wpos"></p></section>`;
  if ($('wcards').dataset.h !== html) {
    const keepMap = $('wmap')?.innerHTML;
    $('wcards').innerHTML = html; $('wcards').dataset.h = html;
    if (keepMap) $('wmap').innerHTML = keepMap;
  }
  if (s.pos) {
    const moved = !mapAt || Math.hypot((s.pos.lat - mapAt[0]) * 111000, (s.pos.lng - mapAt[1]) * 111000) > 50;
    if (moved || !$('wmap').querySelector('iframe')) {
      mapAt = [s.pos.lat, s.pos.lng];
      $('wmap').innerHTML = `<iframe title="Google map of the car" loading="lazy" src="https://maps.google.com/maps?q=${s.pos.lat},${s.pos.lng}&z=15&output=embed"></iframe>`;
    }
    $('wpos').textContent = `GPS position from ${ago(s.pos.ts)}`;
  } else { $('wmap').innerHTML = '<p class="hint">No GPS position shared yet.</p>'; $('wpos').textContent = ''; mapAt = null; }
}

async function onData(d) {
  if (d == null) { ended = true; snap = null; render(); return; }
  if (d.v) {
    try { snap = await open(d.v, key); ended = false; } catch { $('wtitle').textContent = 'Cannot read this share'; $('wline').textContent = 'The link may be old. Ask for a new one.'; return; }
  }
  render();
}

if (OK_DB.test(db) && id && key) {
  const es = new EventSource(`https://${db}/live/${encodeURIComponent(id)}.json`);
  es.addEventListener('put', (e) => {
    const m = JSON.parse(e.data);
    if (m.path === '/') onData(m.data);
    else if (m.path === '/v') onData({ v: m.data });
  });
  es.addEventListener('patch', (e) => { const m = JSON.parse(e.data); if (m.path === '/' && m.data?.v) onData(m.data); });
  es.addEventListener('cancel', () => { ended = true; render(); });
  es.onerror = () => { if (!snap) { $('wline').textContent = 'Trying to reach the server…'; } };
}
render();
setInterval(render, 1000);
