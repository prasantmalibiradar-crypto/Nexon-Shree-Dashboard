import { FACTS, CAPABILITIES, VEHICLE, labelInfo } from './profile.js';
import { checkCommand, SAFETY_SUMMARY } from './safety.js';
import { loadSettings, saveSettings, POLLING, ADAPTER } from './config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const tag = (label) => `<span class="tag ${esc(label)}">${esc(labelInfo(label).text)}</span>`;
const view = document.getElementById('view');
let settings = loadSettings();
let capFilter = 'all';

const views = {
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
        <label for="ret">Keep raw sensor data for (days) <span class="hint">trips and fill-ups are kept until you delete them</span></label>
        <input id="ret" type="number" inputmode="numeric" min="7" max="3650" step="1" value="${esc(s.retentionDays)}">
        <div class="check"><input id="gps" type="checkbox" ${s.gpsTrips ? 'checked' : ''}><label for="gps" style="margin:0">Record trips with GPS</label></div>
        <div class="check"><input id="wake" type="checkbox" ${s.keepScreenOn ? 'checked' : ''}><label for="wake" style="margin:0">Keep screen on while connected</label></div>
        <div class="check"><input id="diag" type="checkbox" ${s.diagnosticOnly ? 'checked' : ''}><label for="diag" style="margin:0">Diagnostic-only mode (codes and PID list, no live polling)</label></div>
        <button class="primary" type="submit">Save</button>
        <div class="saved" id="saved" role="status"></div>
      </form>
      <div class="card">
        <h3>Adapter</h3>
        <p>Pair with <b>${esc(ADAPTER.bleName)}</b> from inside the app (Phase 3). Don't pair it in Android's Bluetooth settings, and close Car Scanner first.</p>
        <p class="hint">Units: km, km/L, °C. Tank and price feed range and ₹ per km. Saved on this phone only.</p>
      </div>`;
  },
};

function render() {
  let v = location.hash.slice(1);
  if (!views[v]) v = 'profile';
  view.innerHTML = views[v]();
  document.querySelectorAll('.tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.v === v ? 'page' : 'false'));
  window.scrollTo(0, 0);
}

function showCheck(cmd) {
  const out = document.getElementById('tout');
  if (!out) return;
  const r = checkCommand(cmd);
  out.innerHTML = `<div class="result ${r.ok ? 'ok' : 'no'}"><b>${esc(cmd.toUpperCase())}</b>: ${r.ok ? 'Allowed (read-only)' : 'Blocked. ' + esc(r.reason)}</div>`;
}

view.addEventListener('click', (e) => {
  const f = e.target.closest('[data-f]');
  if (f) { capFilter = f.dataset.f; render(); return; }
  const t = e.target.closest('[data-try]');
  if (t) { document.getElementById('tcmd').value = t.dataset.try; showCheck(t.dataset.try); }
});

view.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'tform') { showCheck(document.getElementById('tcmd').value); return; }
  if (e.target.id === 'sform') {
    const num = (id) => { const x = parseFloat(document.getElementById(id).value); return Number.isFinite(x) ? x : null; };
    settings = {
      ...settings,
      odometerKm: num('odo'),
      dieselPricePerL: num('price') ?? settings.dieselPricePerL,
      tankLitres: num('tank') ?? VEHICLE.tankLitres,
      pressureUnit: document.getElementById('punit').value,
      retentionDays: num('ret') ?? settings.retentionDays,
      gpsTrips: document.getElementById('gps').checked,
      keepScreenOn: document.getElementById('wake').checked,
      diagnosticOnly: document.getElementById('diag').checked,
    };
    document.getElementById('saved').textContent = saveSettings(settings)
      ? 'Saved on this phone.'
      : "Couldn't save here (storage blocked). It will work in the installed app.";
  }
});

addEventListener('hashchange', render);
// Offline support when hosted on its own HTTPS address (blocked inside claude.ai, which is fine).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
