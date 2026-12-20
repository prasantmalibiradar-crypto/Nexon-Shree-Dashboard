// Trip, fuel and driving analytics. Everything here is CALCULATED, never measured.
//
// Fuel model. This ECU reports no fuel-rate PID (5E) and its MAF under-reads (P1101), so fuel is
// estimated from engine power: P = torque x rpm, fuel = P / (efficiency x diesel energy).
//   torque  = PID 62 (% of reference) x 260 Nm. 260 Nm is Tata's published peak torque for the
//             1.5 Revotorq; the ECU does not report the reference (PID 63). Manufacturer spec.
//   efficiency 0.38 (assumed), diesel 42.8 MJ/kg, 0.835 kg/L (typical values).
// The result is multiplied by a calibration factor learned from full-tank fill-ups.

export const FUEL_MODEL = { refTorqueNm: 260, efficiency: 0.38, lhvKJperKg: 42800, densityKgPerL: 0.835, idleLphFallback: 0.6 };
// maxGapS: longest gap for fuel/idle/events. maxDistGapS: distance still counts across a longer
// gap (slow K-line polling can space speed readings out), using the average of the two speeds.
export const DRIVING = { hardAccelMs2: 2.5, hardBrakeMs2: -3.0, highRpm: 3500, maxGapS: 5, maxDistGapS: 15 };

// Litres per hour from rpm and torque %. Negative torque (engine braking, fuel cut) = 0.
export function fuelRateLph(rpm, torquePct, factor = 1) {
  if (rpm == null || rpm < 300) return 0;
  if (torquePct == null) return FUEL_MODEL.idleLphFallback * factor;
  const nm = Math.max(0, torquePct) / 100 * FUEL_MODEL.refTorqueNm;
  const kw = (nm * rpm * 2 * Math.PI) / 60 / 1000;
  const kgPerH = (kw / (FUEL_MODEL.efficiency * FUEL_MODEL.lhvKJperKg)) * 3600;
  return (kgPerH / FUEL_MODEL.densityKgPerL) * factor;
}

export class TripTracker {
  constructor({ factor = 1, overspeedKmh = 100, start = Date.now(), id } = {}) {
    this.factor = factor; this.overspeedKmh = overspeedKmh;
    this.t = {
      id: id || 'T' + start, start, end: start, distanceKm: 0, fuelL: 0, fuelLRaw: 0,
      idleS: 0, idleFuelL: 0, idleFuelLRaw: 0, driveS: 0, maxSpeed: 0, hardAccel: 0, hardBrake: 0,
      highRpmS: 0, overspeedS: 0, gps: [], gpsKm: 0, ratios: [],
    };
    this.last = null; this.rpm = null; this.torque = null; this.pedal = null;
    this.rpmTs = 0; this.torqueTs = 0; this.inAccel = false; this.inBrake = false;
    this.instKmL = null;
  }

  // Feed every decoded reading (pid, value, ts).
  feed(pid, value, ts) {
    if (value == null) return;
    if (pid === '0C') { this.rpm = value; this.rpmTs = ts; }
    else if (pid === '62') { this.torque = value; this.torqueTs = ts; }
    else if (pid === '5A') this.pedal = value;
    else if (pid === '0D') this.onSpeed(value, ts);
  }

  onSpeed(v, ts) {
    const t = this.t;
    t.end = ts;
    const rpm = ts - this.rpmTs < 5000 ? this.rpm : null;
    const torque = ts - this.torqueTs < 8000 ? this.torque : null;
    if (this.last) {
      const dt = (ts - this.last.ts) / 1000;
      if (dt > 0 && dt <= DRIVING.maxDistGapS) t.distanceKm += (((v + this.last.v) / 2) * dt) / 3600;
      if (dt > 0 && dt <= DRIVING.maxGapS) {
        const raw = fuelRateLph(rpm, torque, 1);
        t.fuelLRaw += (raw * dt) / 3600;
        t.fuelL += (raw * this.factor * dt) / 3600;
        if (v < 1 && rpm > 300) { t.idleS += dt; t.idleFuelL += (raw * this.factor * dt) / 3600; t.idleFuelLRaw += (raw * dt) / 3600; }
        if (v >= 1) t.driveS += dt;
        if (rpm > DRIVING.highRpm) t.highRpmS += dt;
        if (v > this.overspeedKmh) t.overspeedS += dt;
        const a = (v - this.last.v) / 3.6 / dt;
        if (dt <= 3) {
          if (a > DRIVING.hardAccelMs2 && !this.inAccel) { t.hardAccel++; this.inAccel = true; } else if (a < 1) this.inAccel = false;
          if (a < DRIVING.hardBrakeMs2 && !this.inBrake) { t.hardBrake++; this.inBrake = true; } else if (a > -1) this.inBrake = false;
        }
        const lph = raw * this.factor;
        this.instKmL = v > 5 && lph > 0.05 ? v / lph : v > 5 ? Infinity : null;
      }
    }
    if (v > t.maxSpeed) t.maxSpeed = v;
    if (rpm > 900 && v > 8 && t.ratios.length < 4000) t.ratios.push(Math.round((v / rpm) * 1000 * 100) / 100);
    this.last = { v, ts };
  }

  addGps(lat, lng, acc, ts, speed) {
    const g = this.t.gps;
    const p = g[g.length - 1];
    if (p) {
      const d = haversineKm(p[0], p[1], lat, lng);
      if (d < 0.02 && ts - p[2] < 10000) return;
      if (acc < 50) this.t.gpsKm += d;
    }
    g.push([Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6, ts, speed ?? null]);
  }

  summary() { return { ...this.t, ...scoreTrip(this.t) }; }
}

export function scoreTrip(t) {
  const mins = Math.max(1, (t.end - t.start) / 60000);
  const per10km = Math.max(1, t.distanceKm / 10);
  let score = 100;
  score -= Math.min(25, (t.hardAccel / per10km) * 5);
  score -= Math.min(25, (t.hardBrake / per10km) * 5);
  score -= Math.min(20, (t.highRpmS / 60 / mins) * 100);
  score -= Math.min(15, (t.overspeedS / 60 / mins) * 50);
  score -= Math.min(15, (t.idleS / 60 / mins) * 30);
  const kmL = t.fuelL > 0.01 ? t.distanceKm / t.fuelL : null;
  return { eco: Math.max(0, Math.round(score)), kmL, avgSpeed: t.driveS > 0 ? t.distanceKm / (t.driveS / 3600) : 0 };
}

// Gear learning: 1-D k-means on km/h per 1000 rpm. Returns sorted centroids (gear 1 = lowest).
export function learnGears(ratios, k = 6) {
  if (!ratios || ratios.length < 300) return null;
  const xs = [...ratios].sort((a, b) => a - b);
  let c = Array.from({ length: k }, (_, i) => xs[Math.floor(((i + 0.5) / k) * xs.length)]);
  for (let it = 0; it < 30; it++) {
    const sum = new Array(k).fill(0), n = new Array(k).fill(0);
    for (const x of xs) { const j = nearest(c, x); sum[j] += x; n[j]++; }
    c = c.map((v, j) => (n[j] ? sum[j] / n[j] : v));
  }
  return c.sort((a, b) => a - b).map((v) => Math.round(v * 100) / 100);
}
const nearest = (c, x) => c.reduce((b, v, j) => (Math.abs(v - x) < Math.abs(c[b] - x) ? j : b), 0);

export function gearFor(centroids, speed, rpm) {
  if (!centroids || !(speed > 8) || !(rpm > 900)) return null;
  const r = (speed / rpm) * 1000;
  const j = nearest(centroids, r);
  // Reject if far from any learned gear (clutch in, coasting).
  return Math.abs(centroids[j] - r) / centroids[j] < 0.12 ? j + 1 : null;
}

// Calibration from two consecutive full-tank fills and the trips logged between them.
// factor = (actual litres per km) / (raw estimated litres per km).
export function calibrate(fillups, trips) {
  const full = fillups.filter((f) => f.full && f.litres > 0 && f.odometerKm != null).sort((a, b) => a.ts - b.ts);
  const pairs = [];
  for (let i = 1; i < full.length; i++) {
    const a = full[i - 1], b = full[i];
    const km = b.odometerKm - a.odometerKm;
    if (km <= 20) continue;
    const ts = trips.filter((t) => t.start >= a.ts && t.start < b.ts);
    const tripKm = ts.reduce((s, t) => s + t.distanceKm, 0);
    const rawL = ts.reduce((s, t) => s + (t.fuelLRaw || 0), 0);
    const actualKmL = km / b.litres;
    const pair = { from: a.ts, to: b.ts, km, litres: b.litres, actualKmL, coverage: tripKm / km };
    if (tripKm / km >= 0.3 && rawL > 0) pair.factor = (b.litres / km) / (rawL / tripKm);
    pairs.push(pair);
  }
  const usable = pairs.filter((p) => p.factor && p.factor > 0.3 && p.factor < 4);
  const factor = usable.length ? usable.slice(-3).reduce((s, p) => s + p.factor, 0) / usable.slice(-3).length : null;
  return { pairs, factor };
}

export function haversineKm(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
