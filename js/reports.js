// Phase 11: daily, weekly and monthly reports from saved trips, sessions, fill-ups and code reads.
// Pure functions so they can be tested in node. Weeks start on Monday. Local time.
import { toCsv } from './db.js';

export const KINDS = { day: 'Daily', week: 'Weekly', month: 'Monthly' };
const DAY = 86400000;

export function periodRange(kind, anchor = Date.now()) {
  const d = new Date(anchor);
  let from, to;
  if (kind === 'day') { from = new Date(d.getFullYear(), d.getMonth(), d.getDate()); to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); }
  else if (kind === 'week') { const off = (d.getDay() + 6) % 7; from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - off); to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7); }
  else { from = new Date(d.getFullYear(), d.getMonth(), 1); to = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
  const f = (x, o) => x.toLocaleDateString('en-IN', o);
  const label = kind === 'day' ? f(from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    : kind === 'week' ? `${f(from, { day: 'numeric', month: 'short' })} \u2013 ${f(new Date(to - 1), { day: 'numeric', month: 'short', year: 'numeric' })}`
    : f(from, { month: 'long', year: 'numeric' });
  return { kind, from: +from, to: +to, label };
}

export function shift(kind, anchor, n) {
  const d = new Date(anchor);
  if (kind === 'day') d.setDate(d.getDate() + n);
  else if (kind === 'week') d.setDate(d.getDate() + 7 * n);
  else { d.setDate(1); d.setMonth(d.getMonth() + n); }
  return +d;
}

const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);

export function buildReport({ kind = 'week', anchor = Date.now(), trips = [], sessions = [], fillups = [], healths = [], settings = {} } = {}) {
  const p = periodRange(kind, anchor);
  const inP = (ts) => ts >= p.from && ts < p.to;
  const factor = settings.fuelFactor || 1, price = settings.dieselPricePerL || 0;
  const T = trips.filter((t) => inP(t.start) && (t.distanceKm >= 0.1 || t.idleS >= 60)).sort((a, b) => a.start - b.start);
  const S = sessions.filter((s) => inP(s.start));
  const Fu = fillups.filter((f) => inP(f.ts)).sort((a, b) => a.ts - b.ts);
  const H = healths.filter((h) => inP(h.ts)).sort((a, b) => a.ts - b.ts);
  const fuel = (t) => (t.fuelLRaw || 0) * factor;
  const km = sum(T, (t) => t.distanceKm), L = sum(T, fuel);
  const tot = {
    trips: T.length, km, fuelL: L, rupees: L * price, kmL: L > 0.05 ? km / L : null,
    rupeesPerKm: km > 0.5 && L > 0 ? (L * price) / km : null,
    driveMin: sum(T, (t) => t.driveS) / 60, idleMin: sum(T, (t) => t.idleS) / 60,
    idleL: sum(T, (t) => (t.idleFuelLRaw ?? t.idleFuelL ?? 0) * (t.idleFuelLRaw != null ? factor : 1)),
    engineH: sum(S, (s) => (s.end - s.start)) / 3600000,
    maxSpeed: T.length ? Math.max(...T.map((t) => t.maxSpeed || 0)) : null,
    hardAccel: sum(T, (t) => t.hardAccel), hardBrake: sum(T, (t) => t.hardBrake),
    highRpmMin: sum(T, (t) => t.highRpmS) / 60, overspeedMin: sum(T, (t) => t.overspeedS) / 60,
    eco: km > 0.5 ? Math.round(sum(T, (t) => (t.eco ?? 0) * t.distanceKm) / km) : null,
    fillL: sum(Fu, (f) => f.litres), fillRupees: sum(Fu, (f) => f.rupees),
    gpsKm: sum(T, (t) => t.gpsKm),
  };
  // Per-day rows for week and month reports.
  const days = [];
  if (kind !== 'day') {
    for (let t = p.from; t < p.to; t = shift('day', t, 1)) {
      const e = shift('day', t, 1);
      const dt = T.filter((x) => x.start >= t && x.start < e);
      const dk = sum(dt, (x) => x.distanceKm), dl = sum(dt, fuel);
      days.push({ ts: t, label: new Date(t).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }), trips: dt.length, km: dk, fuelL: dl, rupees: dl * price, kmL: dl > 0.05 ? dk / dl : null });
    }
  }
  // Codes: what the reads in this period showed, and what changed.
  const last = H[H.length - 1] || null;
  const seen = [...new Set(H.flatMap((h) => [...(h.stored || []), ...(h.pending || [])]))];
  const codes = { reads: H.length, last: last ? { ts: last.ts, mil: last.mil, stored: last.stored || [], pending: last.pending || [] } : null, seen };
  return { ...p, totals: tot, days, trips: T.map((t) => ({ ...t, fuelEstL: fuel(t), rupeesEst: fuel(t) * price })), fillups: Fu, codes, calibrated: factor !== 1, factor, price };
}

const n = (x, d = 1) => (x == null || !Number.isFinite(x) ? '' : (Math.round(x * 10 ** d) / 10 ** d).toFixed(d));

const ymd = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const local = (ts) => `${ymd(ts)} ${new Date(ts).toTimeString().slice(0, 5)}`;

export function reportCsv(r) {
  const t = r.totals;
  const head = [
    ['Report', `${KINDS[r.kind]} ${r.label}`],
    ['Car', 'Tata Nexon XZ 2018 1.5 diesel'],
    ['Trips', t.trips], ['Distance km (OBD)', n(t.km)], ['Fuel L (estimated)', n(t.fuelL, 2)], ['Fuel cost Rs (estimated)', n(t.rupees, 0)],
    ['km/L (estimated)', n(t.kmL)], ['Rs per km (estimated)', n(t.rupeesPerKm, 2)], ['Engine hours', n(t.engineH, 2)],
    ['Moving min', n(t.driveMin, 0)], ['Idle min', n(t.idleMin, 0)], ['Max speed km/h', n(t.maxSpeed, 0)],
    ['Hard accelerations', t.hardAccel], ['Hard brakes', t.hardBrake], ['Eco score', t.eco ?? ''],
    ['Fill-ups L', n(t.fillL, 2)], ['Fill-ups Rs', n(t.fillRupees, 0)],
    ['Fuel calibration', r.calibrated ? `calibrated x${r.factor}` : 'not calibrated'],
    ['Codes at last read', r.codes.last ? `${r.codes.last.stored.join(' ') || 'none'} (MIL ${r.codes.last.mil ? 'ON' : 'OFF'})` : 'no read in period'],
  ].map(([k, v]) => `"${k}","${String(v).replace(/"/g, '""')}"`).join('\n');
  const trips = toCsv(r.trips.map((x) => ({ ...x, start: local(x.start), end: local(x.end), fuelEstL: n(x.fuelEstL, 3), rupeesEst: n(x.rupeesEst, 0) })),
    ['start', 'end', 'distanceKm', 'gpsKm', 'fuelEstL', 'rupeesEst', 'idleS', 'driveS', 'maxSpeed', 'avgSpeed', 'hardAccel', 'hardBrake', 'highRpmS', 'overspeedS', 'eco']);
  const days = r.days.length ? '\n\nDay,Trips,km,Fuel L (est),Rs (est),km/L (est)\n' + r.days.map((d) => [ymd(d.ts), d.trips, n(d.km), n(d.fuelL, 2), n(d.rupees, 0), n(d.kmL)].join(',')).join('\n') : '';
  return `${head}${days}\n\nTrips\n${trips}\n`;
}
