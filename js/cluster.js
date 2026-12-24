// Car-style instrument cluster for the Live screen: round rev counter and speedometer with
// needles, small temperature and battery gauges, and warning lamps.
// Pure functions only (no DOM reads), so tests can run them in node.
//
// Honesty rules, same as the rest of the app:
// - A needle moves only for a real, fresh reading. No reading = needle parked at zero, dim.
// - A lamp lights only from data the car sends (or the last code read). Fuel level, doors,
//   seat belts, ABS and airbag lamps are NOT available over OBD on this car, so none are drawn.
// - Dial scales are a display range, not a Tata specification.
import { KID_LIMITS } from './config.js';

export const DIALS = {
  rpm: { min: 0, max: 5000, major: 1000, minor: 500, label: 'RPM', unit: '×1000 rpm', scale: 1000, warnFrom: KID_LIMITS.rpm.busy },
  speed: { min: 0, max: 180, major: 20, minor: 10, label: 'km/h', unit: 'km/h', scale: 1 },
  temp: { min: 40, max: 120, hotFrom: KID_LIMITS.coolant.hot, coldBelow: KID_LIMITS.coolant.cold },
  // Red on the battery gauge: below the engine-off low (a resting battery reads about 12.4–12.7 V)
  // and above the charging high. Between 12.2 and 13.2 V is normal with the engine off only.
  volt: { min: 10, max: 16, lowBelow: KID_LIMITS.voltEngineOff.low, highAbove: KID_LIMITS.voltRunning.high },
};

// Big dials sweep 240° (from -210° to +30°, measured clockwise from 3 o'clock, like most cars).
export const SWEEP = { a0: -210, a1: 30 };
// Small gauges sit in the gap at the bottom of each big dial, low on the left, high on the right.
export const SMALL = { a0: 140, a1: 40 };

export function angleFor(v, min, max, a0 = SWEEP.a0, a1 = SWEEP.a1) {
  if (v == null || !Number.isFinite(v)) return a0;
  const f = Math.max(0, Math.min(1, (v - min) / (max - min)));
  return a0 + (a1 - a0) * f;
}

const pt = (cx, cy, r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
const f1 = (n) => Math.round(n * 10) / 10;

function arc(cx, cy, r, a0, a1) {
  const [x0, y0] = pt(cx, cy, r, a0), [x1, y1] = pt(cx, cy, r, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${f1(x0)} ${f1(y0)} A${r} ${r} 0 ${large} ${sweep} ${f1(x1)} ${f1(y1)}`;
}

// One big round dial as SVG. id: 'rpm' or 'speed'. The small gauge (temp or volt) sits inside.
export function dialSvg(id, small) {
  const d = DIALS[id], cx = 100, cy = 100, R = 88;
  let ticks = '', nums = '';
  for (let v = d.min; v <= d.max + 1e-9; v += d.minor) {
    const a = angleFor(v, d.min, d.max);
    const major = Math.abs(v / d.major - Math.round(v / d.major)) < 1e-9;
    const [x0, y0] = pt(cx, cy, R - (major ? 12 : 7), a), [x1, y1] = pt(cx, cy, R, a);
    const warn = d.warnFrom != null && v >= d.warnFrom;
    ticks += `<line x1="${f1(x0)}" y1="${f1(y0)}" x2="${f1(x1)}" y2="${f1(y1)}" class="${major ? 'tk mj' : 'tk'}${warn ? ' wr' : ''}"/>`;
    if (major) { const [tx, ty] = pt(cx, cy, R - 24, a); nums += `<text x="${f1(tx)}" y="${f1(ty)}" class="num${warn ? ' wr' : ''}">${v / d.scale}</text>`; }
  }
  const warnArc = d.warnFrom != null ? `<path d="${arc(cx, cy, R - 3, angleFor(d.warnFrom, d.min, d.max), SWEEP.a1)}" class="warnarc"/>` : '';
  const s = DIALS[small], sr = 70, A = (v) => angleFor(v, s.min, s.max, SMALL.a0, SMALL.a1);
  const sMark = small === 'temp'
    ? `<path d="${arc(cx, cy, sr, A(s.hotFrom), SMALL.a0)}" class="sarc"/><path d="${arc(cx, cy, sr, SMALL.a1, A(s.hotFrom))}" class="sarc hot"/>`
    : `<path d="${arc(cx, cy, sr, A(s.lowBelow), SMALL.a0)}" class="sarc hot"/><path d="${arc(cx, cy, sr, A(s.highAbove), A(s.lowBelow))}" class="sarc"/><path d="${arc(cx, cy, sr, SMALL.a1, A(s.highAbove))}" class="sarc hot"/>`;
  const [lx, ly] = pt(cx, cy, sr + 9, SMALL.a0), [rx, ry] = pt(cx, cy, sr + 9, SMALL.a1);
  const ends = small === 'temp' ? ['C', 'H'] : [String(s.min), String(s.max)];
  return `<svg viewBox="0 0 200 200" class="dial" role="img" aria-labelledby="dl-${id}">
    <title id="dl-${id}">${id === 'rpm' ? 'Engine speed' : 'Vehicle speed'}</title>
    <circle cx="${cx}" cy="${cy}" r="97" class="bezel"/><circle cx="${cx}" cy="${cy}" r="92" class="face"/>
    ${warnArc}${ticks}${nums}
    <text x="${cx}" y="62" class="unit">${d.unit}</text>
    ${sMark}
    <text x="${f1(lx)}" y="${f1(ly)}" class="send">${ends[0]}</text><text x="${f1(rx)}" y="${f1(ry)}" class="send">${ends[1]}</text>
    <text x="${cx}" y="187" class="slabel">${small === 'temp' ? 'Engine temperature' : 'Battery'}</text>
    <g class="sneedle" data-small="${small}" style="transform-origin:${cx}px ${cy}px;transform:rotate(${SMALL.a0}deg)"><path d="M${cx + sr - 8} ${cy} L${cx + sr + 3} ${cy - 4} L${cx + sr + 3} ${cy + 4} Z"/></g>
    <g class="needle" data-dial="${id}" style="transform-origin:${cx}px ${cy}px;transform:rotate(${SWEEP.a0}deg)"><path d="M${cx - 10} ${cy - 2.5} L${cx + R - 10} ${cy - 0.8} L${cx + R - 10} ${cy + 0.8} L${cx - 10} ${cy + 2.5} Z"/></g>
    <circle cx="${cx}" cy="${cy}" r="9" class="hub"/>
    <text x="${cx}" y="${cy + 40}" class="dig" data-dig="${id}">—</text>
  </svg>`;
}

// Warning lamps. Each: { id, label, on, state: 'on' | 'off' | 'unknown', why }.
// in = { rpm, speed, coolant, volt, voltSrc, mil, milTs, pending, overspeedKmh }
// Values are null when there is no fresh reading.
export function lamps(i) {
  const L = KID_LIMITS;
  const running = i.rpm != null && i.rpm > L.engineOnRpm;
  const out = [];
  out.push(i.mil == null
    ? { id: 'mil', label: 'Check engine', state: 'unknown', why: 'Fault codes not read yet' }
    : { id: 'mil', label: 'Check engine', state: i.mil ? 'on' : 'off', why: i.mil ? 'The ECU reports the check-engine light ON' : 'Check-engine light OFF at the last code read' });
  if (i.pending > 0) out.push({ id: 'pending', label: 'Pending code', state: 'on', why: 'Seen once; becomes stored if it happens again.' });
  if (i.volt == null) out.push({ id: 'batt', label: 'Battery', state: 'unknown', why: 'No battery reading yet.' });
  else {
    const low = running ? i.volt < L.voltRunning.low : i.volt < L.voltEngineOff.low;
    const high = running && i.volt > L.voltRunning.high;
    out.push({ id: 'batt', label: 'Battery', state: low || high ? 'on' : 'off', why: low ? (running ? 'Charging voltage is low' : 'Battery voltage low with the engine off') : high ? 'Charging voltage is high' : running ? 'Charging looks normal' : 'Resting voltage is in the normal range.' });
  }
  if (i.coolant == null) out.push({ id: 'temp', label: 'Engine temperature', state: 'unknown', why: 'No temperature reading yet.' });
  else if (i.coolant >= L.coolant.hot) out.push({ id: 'temp', label: 'Engine temperature', state: 'on', why: 'The engine is warmer than usual for this car.' });
  else out.push({ id: 'temp', label: 'Engine temperature', state: 'off', why: 'Engine temperature normal' });
  if (i.coolant != null && i.coolant < L.coolant.cold) out.push({ id: 'cold', label: 'Engine cold', state: 'on', why: 'The engine is still warming up, like you on a cold morning.' });
  if (i.speed != null && i.overspeedKmh && i.speed > i.overspeedKmh) out.push({ id: 'over', label: 'Over speed', state: 'on', why: `Above ${i.overspeedKmh} km/h (Settings)` });
  return out;
}

// Small lamp icons (simple line drawings, not copies of any maker's symbols).
export const LAMP_ICON = {
  mil: '<svg viewBox="0 0 32 24"><path d="M5 9h3l2-3h9v3h3l2-2h3v10h-3l-2-2h-3v4H10l-3-3H5z"/></svg>',
  pending: '<svg viewBox="0 0 32 24"><circle cx="16" cy="12" r="9"/><path d="M16 7v6M16 16v1"/></svg>',
  batt: '<svg viewBox="0 0 32 24"><rect x="4" y="7" width="24" height="13" rx="2"/><path d="M9 7V4h4v3M19 7V4h4v3M9 13h4M19 13h4M21 11v4"/></svg>',
  temp: '<svg viewBox="0 0 32 24"><path d="M16 3v12M16 15a3 3 0 1 0 .01 0M19 6h4M19 10h4M6 21c2-2 4 0 6 0s4-2 6 0 4 0 6 0"/></svg>',
  cold: '<svg viewBox="0 0 32 24"><path d="M16 3v12M16 15a3 3 0 1 0 .01 0M19 6h4M19 10h4"/></svg>',
  over: '<svg viewBox="0 0 32 24"><path d="M4 18a12 12 0 0 1 24 0M16 18l6-8"/></svg>',
};
