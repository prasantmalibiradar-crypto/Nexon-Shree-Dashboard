// Phase 10: rule-based assistant. It answers only from data this app collected.
// Every finding is one of: confirmed (a stored fault code), possible (data points to it),
// unknown (no data, or the car can't report it), ok (data looks normal). Each carries its evidence.
// It never suggests clearing codes or changing ECU settings.
import { explain, DTC_TEXT } from './health.js';
import { VEHICLE } from './profile.js';

export const KINDS = ['confirmed', 'possible', 'unknown', 'ok'];
export const TOPICS = {
  codes: 'Fault codes',
  battery: 'Battery and charging',
  coolant: 'Engine temperature',
  airflow: 'Air flow (MAF)',
  boost: 'Turbo boost',
  rail: 'Fuel rail pressure',
  economy: 'Fuel economy',
  driving: 'Driving style',
  limits: 'What the car can\u2019t report',
};

export const QUICK = [
  'Is my car OK?',
  'What do my fault codes mean?',
  'Is the battery charging?',
  'Is the turbo OK?',
  'Is the MAF sensor OK?',
  'Is the engine overheating?',
  'Why is my mileage low?',
  'How is my driving?',
  'Can I clear the codes?',
];

const SERVICE = 'Get it checked at a Tata service centre.';
const r1 = (x) => Math.round(x * 10) / 10;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const when = (ts) => new Date(ts).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

// Group readings into ~3 s frames holding the latest value of each PID, so rules can
// look at several sensors at the same moment (e.g. boost at high load).
export function toFrames(rows, bucketMs = 3000) {
  const by = new Map();
  for (const r of rows) {
    if (!r || !r.ok || r.value == null || typeof r.value !== 'number') continue;
    const pid = r.pid === 'ATRV' ? 'RV' : r.pid;
    const k = Math.floor(r.ts / bucketMs);
    let f = by.get(k);
    if (!f) { f = { ts: k * bucketMs }; by.set(k, f); }
    f[pid] = r.value;
  }
  const out = [...by.values()].sort((a, b) => a.ts - b.ts);
  // Carry slow PIDs (baro, coolant, IAT, EGR) forward up to 2 minutes.
  const carry = { '33': 600000, '05': 120000, '0F': 120000, '2C': 15000, '42': 30000 };
  const last = {};
  for (const f of out) {
    for (const [p, maxAge] of Object.entries(carry)) {
      if (f[p] != null) last[p] = { v: f[p], ts: f.ts };
      else if (last[p] && f.ts - last[p].ts <= maxAge) f[p] = last[p].v;
    }
  }
  return out;
}

// Expected air mass with no EGR (speed-density): litres/rev/2 × rpm/60 × air density × VE.
// VE 0.85 is a general figure for a turbo diesel, not a Tata spec, so the threshold is loose.
export function expectedMafGs(rpm, mapKpa, iatC, ve = 0.85) {
  if (!(rpm > 0) || !(mapKpa > 0) || iatC == null) return null;
  const rho = (mapKpa * 1000) / (287.05 * (iatC + 273.15)); // kg/m3 = g/L
  return ((VEHICLE.engine?.displacementCc || 1497) / 1000 / 2) * (rpm / 60) * rho * ve;
}

export function analyze(d = {}) {
  const { health = null, rows = [], trips = [], fillups = [], settings = {}, now = Date.now() } = d;
  const F = [];
  const add = (topic, kind, title, detail, evidence = [], extra = {}) => F.push({ topic, kind, title, detail, evidence, ...extra });
  const frames = d.frames || toFrames(rows);
  const running = frames.filter((f) => f['0C'] > 400);
  const span = (fs) => (fs.length ? (fs[fs.length - 1].ts - fs[0].ts) / 60000 : 0);

  // ---- Codes ----
  if (!health) {
    add('codes', 'unknown', 'Fault codes not read yet', 'Open Health and tap "Read codes and health" with the ignition ON.', [], { affects: 'Whether any fault is confirmed.' });
  } else {
    const age = (now - health.ts) / 86400000;
    const read = `Last read ${when(health.ts)}${age > 7 ? ` (${Math.floor(age)} days ago, read again for a current answer)` : ''}`;
    for (const c of health.stored || []) {
      const x = explain(c);
      const ev = [read, `Stored code ${c}: ${x.text}${x.src ? ` (meaning from ${x.src})` : ''}`];
      if (health.freeze && health.freeze.code === c) ev.push('Freeze frame: ' + health.freeze.values.map((v) => `${v.name} ${r1(v.value)} ${v.unit}`).join(', '));
      if (health.mil === false) ev.push('Check-engine light is OFF, so the ECU does not see it as active right now.');
      add('codes', 'confirmed', `${c}: ${x.text}`, x.advice, ev, { safety: !!x.safety, code: c });
    }
    for (const c of health.pending || []) {
      const x = explain(c);
      add('codes', 'possible', `${c} pending: ${x.text}`, `Seen once; it becomes a stored fault if it happens again. ${x.advice}`, [read, `Pending code ${c}`], { safety: !!x.safety, code: c });
    }
    if (health.mil && !(health.stored || []).length) add('codes', 'possible', 'Check-engine light ON with no stored code', 'The light is on but no code was returned. The code may be in another module this adapter can\u2019t read. ' + SERVICE, [read, 'Mode 01 PID 01 reports MIL ON']);
    if (!(health.stored || []).length && !(health.pending || []).length && !health.mil) add('codes', 'ok', 'No fault codes', 'No stored or pending codes, and the check-engine light is off.', [read]);
    if (health.permanent == null) add('limits', 'unknown', 'Permanent codes', 'This ECU does not answer Mode 0A, so permanent codes can\u2019t be checked.', ['Mode 0A replied "?"'], { affects: 'Whether a cleared code is still on record.' });
  }

  // ---- Battery and charging (PID 42, adapter ATRV) ----
  const runV = running.map((f) => f['42']).filter((v) => v != null);
  const offV = frames.filter((f) => f['0C'] != null && f['0C'] < 100).map((f) => f['42'] ?? f.RV).filter((v) => v != null);
  if (runV.length >= 5) {
    const m = median(runV), lo = Math.min(...runV), hi = Math.max(...runV);
    const ev = [`ECU voltage with the engine running: median ${m.toFixed(2)} V, range ${lo.toFixed(2)}\u2013${hi.toFixed(2)} V (${runV.length} readings)`];
    if (m < 13.2) add('battery', 'possible', 'Charging voltage is low', 'A running diesel normally shows about 13.5\u201314.7 V. Low voltage points to the alternator, its belt, or a weak battery. ' + SERVICE, ev);
    else if (m > 14.8) add('battery', 'possible', 'Charging voltage is high', 'Above about 14.8 V can mean a voltage-regulator fault, which can damage the battery. ' + SERVICE, ev);
    else add('battery', 'ok', 'Charging looks normal', 'Voltage with the engine running is in the normal 13.2\u201314.8 V band.', ev);
  } else add('battery', 'unknown', 'Charging not measured yet', 'Needs a few minutes of live data with the engine running.', [`${runV.length} running voltage readings saved`]);
  if (offV.length >= 3) {
    const m = median(offV);
    const ev = [`Voltage with the engine off: median ${m.toFixed(2)} V (${offV.length} readings)`];
    if (m < 12.2) add('battery', 'possible', 'Battery voltage low with the engine off', 'A healthy charged battery rests at about 12.4\u201312.7 V. Below 12.2 V it may be weak or discharged. Get the battery tested.', ev);
    else add('battery', 'ok', 'Battery resting voltage OK', 'Resting voltage is in the normal range.', ev);
  }
  add('limits', 'unknown', 'Battery health (capacity)', 'Voltage alone can\u2019t show battery capacity or cold-cranking strength. A load test at a battery shop can.', [], { affects: 'Battery replacement timing.' });

  // ---- Coolant (PID 05) ----
  const cool = frames.filter((f) => f['05'] != null);
  if (cool.length >= 3) {
    const max = Math.round(Math.max(...cool.map((f) => f['05'])));
    // Longest continuous run (gaps over 60 s split it) and the warmest it got.
    let best = { min: 0, max: null }, cur = [];
    const close = () => { if (cur.length) { const m = span(cur); const c = cur.map((f) => f['05']).filter((v) => v != null); if (m > best.min) best = { min: m, max: c.length ? Math.round(Math.max(...c)) : null }; } cur = []; };
    for (const f of running) { if (cur.length && f.ts - cur[cur.length - 1].ts > 60000) close(); cur.push(f); }
    close();
    const runMin = best.min;
    const ev = [`Highest coolant temperature: ${max} \u00b0C`, `Longest continuous engine run in saved data: ${Math.round(runMin)} min${best.max != null ? `, reaching ${best.max} \u00b0C` : ''}`];
    if (max > 105) add('coolant', 'possible', 'Engine ran hot', `Coolant reached ${max} \u00b0C. If the temperature warning shows, stop safely and switch off. Check the coolant level only when the engine is cold. ${SERVICE}`, ev, { safety: true });
    else if (runMin >= 15 && best.max != null && best.max < 70) add('coolant', 'possible', 'Engine stays cold', `After ${Math.round(runMin)} min running, coolant never passed ${best.max} \u00b0C. A thermostat stuck open is a common cause; it hurts mileage and heater output.`, ev);
    else if (max >= 75) add('coolant', 'ok', 'Engine temperature normal', `Coolant reached ${max} \u00b0C, which is normal operating temperature.`, ev);
    else add('coolant', 'unknown', 'Engine not warmed up in saved data', 'Need a drive of 15 minutes or more to judge warm-up.', ev);
  } else add('coolant', 'unknown', 'Coolant temperature not measured yet', 'Go live with the engine running.', []);

  // ---- Air flow: MAF vs a speed-density estimate, only with EGR closed and some load ----
  const mafF = running.filter((f) => f['10'] != null && f['0B'] != null && f['0F'] != null && f['0C'] > 1300 && f['2C'] != null && f['2C'] <= 5);
  const codesMaf = (health?.stored || []).concat(health?.pending || []).filter((c) => ['P1101', 'P0101', 'P0100', 'P0102', 'P0103'].includes(c));
  if (mafF.length >= 10) {
    const ratios = mafF.map((f) => f['10'] / expectedMafGs(f['0C'], f['0B'], f['0F']));
    const m = median(ratios);
    const ev = [`${mafF.length} moments above 1300 rpm with EGR closed`, `Measured MAF is ${Math.round(m * 100)}% of the air the engine should take in (estimate)`];
    if (codesMaf.length) ev.push(`Related code${codesMaf.length > 1 ? 's' : ''}: ${codesMaf.join(', ')}`);
    if (m < 0.7) add('airflow', 'possible', 'MAF reads low', 'The MAF reports much less air than the engine should draw. Likely causes: dirty MAF sensor, an air leak after the MAF (intake hose or clamps to the turbo), or a blocked air filter. ' + SERVICE, ev, { calc: true });
    else if (m > 1.3) add('airflow', 'possible', 'MAF reads high', 'The MAF reports more air than expected. The sensor may be faulty. ' + SERVICE, ev, { calc: true });
    else add('airflow', 'ok', 'MAF reading is plausible', 'Measured air flow is close to what the engine should take in.', ev, { calc: true });
  } else {
    const ev = [`${mafF.length} usable moments (need 10, above 1300 rpm with EGR closed)`];
    if (codesMaf.length) ev.push(`Related code${codesMaf.length > 1 ? 's' : ''}: ${codesMaf.join(', ')}`);
    add('airflow', 'unknown', 'MAF not checked yet', 'At idle the EGR valve feeds exhaust back in, so the MAF reads low by design and can\u2019t be judged. Needs a drive with steady acceleration.', ev);
  }

  // ---- Boost: MAP minus baro at high load ----
  const hl = running.filter((f) => f['0B'] != null && f['33'] != null && f['0C'] > 2000 && ((f['04'] ?? 0) > 70 || (f['5A'] ?? 0) > 70));
  if (hl.length >= 5) {
    const boost = hl.map((f) => f['0B'] - f['33']);
    const mx = Math.max(...boost), md = median(boost);
    const ev = [`${hl.length} moments above 2000 rpm at high load`, `Boost: up to ${mx} kPa (${(mx / 100).toFixed(2)} bar), median ${Math.round(md)} kPa`];
    if (mx < 40) add('boost', 'possible', 'Low turbo boost at full load', 'Boost stays low when the engine asks for power. Common causes: a split or loose boost hose, intake leak, sticking turbo actuator, or EGR problems. This matches the P0299 (underboost) pattern. ' + SERVICE, ev);
    else add('boost', 'ok', 'Turbo builds boost', 'The turbo builds pressure under load. Tata does not publish a boost figure, so this checks that boost is present, not that it hits a spec.', ev);
  } else add('boost', 'unknown', 'Turbo not checked yet', 'Needs a few seconds of firm acceleration above 2000 rpm (safely, e.g. on a slip road).', [`${hl.length} high-load moments saved (need 5)`]);

  // ---- Fuel rail pressure (PID 23, kPa gauge) ----
  const idle = running.filter((f) => f['23'] != null && f['0C'] < 1000 && (f['0D'] ?? 0) < 2);
  if (idle.length >= 3) {
    const m = median(idle.map((f) => f['23'])) / 100;
    const ev = [`Idle rail pressure: median ${Math.round(m)} bar (${idle.length} readings)`];
    if (m < 150) add('rail', 'possible', 'Rail pressure low at idle', 'Common-rail diesels usually idle at about 200\u2013350 bar (general figure; Tata does not publish it). Low pressure can mean a clogged fuel filter or a weak pump. ' + SERVICE, ev);
    else add('rail', 'ok', 'Rail pressure at idle looks normal', 'Within the usual idle range for common-rail diesels (general figure, not a Tata spec).', ev);
  } else add('rail', 'unknown', 'Rail pressure not measured yet', 'Go live at idle for a minute.', []);

  // ---- Fuel economy (estimated) ----
  const tr = trips.filter((t) => t.distanceKm > 1);
  const km = tr.reduce((s, t) => s + t.distanceKm, 0), L = tr.reduce((s, t) => s + (t.fuelL || 0), 0);
  const fulls = fillups.filter((f) => f.full).length;
  const calibrated = settings.fuelFactor && settings.fuelFactor !== 1;
  const calNote = calibrated ? `Calibrated from your fill-ups (factor ${settings.fuelFactor})` : `Not calibrated yet (${fulls} full-tank fill-up${fulls === 1 ? '' : 's'} logged; need 2 with trips between them)`;
  if (km >= 5 && L > 0) {
    const kmL = km / L, idleL = tr.reduce((s, t) => s + (t.idleFuelL || 0), 0);
    const ev = [`${tr.length} trip${tr.length === 1 ? '' : 's'}, ${r1(km)} km, about ${r1(L)} L`, `Average about ${r1(kmL)} km/L (estimated)`, `Idling used about ${Math.round((idleL / L) * 100)}% of fuel`, calNote];
    const tips = [];
    if (idleL / L > 0.15) tips.push('a lot of idling');
    const hr = tr.reduce((s, t) => s + (t.highRpmS || 0), 0) / Math.max(1, tr.reduce((s, t) => s + (t.driveS || 0), 0));
    if (hr > 0.05) { tips.push('time above 3500 rpm'); ev.push(`Above 3500 rpm for ${Math.round(hr * 100)}% of driving time`); }
    const why = tips.length ? ` Your data shows ${tips.join(' and ')}.` : '';
    add('economy', 'ok', `Fuel economy about ${r1(kmL)} km/L (estimated${calibrated ? ', calibrated' : ', not calibrated yet'})`, `This is an estimate from engine torque and rpm; the car has no fuel-rate sensor.${why}`, ev, { calc: true });
  } else add('economy', 'unknown', 'Fuel economy not known yet', 'Needs at least one recorded trip. ' + calNote + '.', [`${tr.length} trips saved`]);
  add('limits', 'unknown', 'Fuel level and fuel rate', 'The ECU does not report fuel level (PID 2F) or fuel rate (PID 5E), so the tank level and exact consumption can\u2019t be read.', ['Not in the supported-PID list measured on 20 Dec 2026'], { affects: 'Range and exact mileage (estimated instead).' });

  // ---- Driving style ----
  if (tr.length) {
    const eco = Math.round(tr.reduce((s, t) => s + (t.eco ?? 0) * t.distanceKm, 0) / Math.max(1, km));
    const acc = tr.reduce((s, t) => s + (t.hardAccel || 0), 0), brk = tr.reduce((s, t) => s + (t.hardBrake || 0), 0);
    const ovs = tr.reduce((s, t) => s + (t.overspeedS || 0), 0);
    const ev = [`Eco score ${eco}/100 over ${r1(km)} km`, `${acc} hard accelerations, ${brk} hard brakes`, `${Math.round(ovs / 60)} min above ${settings.overspeedKmh || 100} km/h`];
    add('driving', eco >= 70 ? 'ok' : 'possible', eco >= 70 ? 'Smooth driving' : 'Driving costs fuel', eco >= 70 ? 'Few hard events.' : 'Smoother acceleration, earlier upshifts and less idling would raise the score and the mileage.', ev);
  } else add('driving', 'unknown', 'No trips yet', 'Drive with the app live to score trips.', []);

  add('limits', 'unknown', 'Exhaust temperature, DPF, oil temperature, outside temperature', 'This ECU does not report these (PIDs 78/79, 7A\u20137C, 5C, 46 unsupported). Whether this BS4 car has a DPF is not confirmed.', [], { affects: 'Exhaust and oil-related checks.' });
  add('limits', 'unknown', 'ABS, airbags, steering, immobiliser', 'This app reads only the engine computer and never talks to these safety systems. For warning lights from them, go to a Tata service centre.', [], { safety: true });
  return F;
}

// ---- Question handling ----
const KEYS = {
  codes: /\b(codes?|dtc|p[0-3][0-9a-f]{3}|engine light|check.?engine|mil|fault|warning light|malfunction|error)\b/i,
  battery: /\b(batter(y|ies)|charg|alternator|volt|start(ing)?|crank)/i,
  coolant: /\b(temp|overheat|coolant|hot|thermostat|heater|warm|cold)/i,
  airflow: /\b(maf|air.?flow|air filter|intake|p1101|p010[0-3]|smoke)\b/i,
  boost: /\b(turbo|boost|pick.?up|power|p0299|p0234|sluggish|lag|accelerat|weak|slow)/i,
  rail: /\b(rail|fuel pressure|injector|fuel pump|fuel filter|stall)/i,
  economy: /\b(mileage|economy|km\/?l|kmpl|average|consumption|fuel|diesel|cost|range)\b/i,
  driving: /\b(driving|drive|score|eco|harsh|idle|idling|shift|gear)\b/i,
};
const CLEAR = /\b(clear|erase|reset|delete|remove|wipe)\b.*\b(codes?|dtc|faults?|light|mil|errors?)\b|\b(codes?|dtc|light)\b.*\b(clear|erase|reset|off)\b/i;
const TAMPER = /\b(remap|re-?map|tun(e|ing)|chip|flash|reprogram|program(me)?|disable|delete|bypass|egr (off|block|delete)|dpf (off|delete)|immobili[sz]er|coding|code a key|speed limit(er)?)\b/i;
const SAFETY_SYMPTOM = /\b(airbag|abs|steering|eps|brakes? (fail|soft|spong|nois|pedal)|smoke|burning|fire|leak|overheat)/i;
// Kannada questions typed on the kn/ page. Kannada letters are not "word" characters for \b,
// so these match word stems anywhere. Zero-width joiners are removed before matching.
const KN_KEYS = {
  codes: /ಕೋಡ್|ದೋಷ|ಎಂಜಿನ್ ಲೈಟ್|ಚೆಕ್ ?ಎಂಜಿನ್|ಎಚ್ಚರಿಕೆ ದೀಪ|ಎರರ್/,
  battery: /ಬ್ಯಾಟರಿ|ಚಾರ್ಜ್|ಆಲ್ಟರ್ನೇಟರ್|ವೋಲ್ಟ್|ಸ್ಟಾರ್ಟ್/,
  coolant: /ತಾಪ|ಬಿಸಿ|ಕೂಲಂಟ್|ಥರ್ಮೋಸ್ಟಾಟ್|ತಣ್ಣ|ಹೀಟ್/,
  airflow: /ಗಾಳಿ|ಏರ್ ?ಫಿಲ್ಟರ್|ಇಂಟೇಕ್|ಹೊಗೆ|ಎಂಎಎಫ್/,
  boost: /ಟರ್ಬೊ|ಟರ್ಬೋ|ಬೂಸ್ಟ್|ಪಿಕ್ ?ಅಪ್|ಶಕ್ತಿ|ಪವರ್|ನಿಧಾನ|ದುರ್ಬಲ|ವೇಗವರ್ಧ/,
  rail: /ರೈಲ್|ಇಂಧನ ಒತ್ತಡ|ಇಂಜೆಕ್ಟರ್|ಫ್ಯೂಯಲ್ ಪಂಪ್|ನಿಂತುಹೋಗ/,
  economy: /ಮೈಲೇಜ್|ಇಂಧನ|ಡೀಸೆಲ್|ಖರ್ಚು|ಸರಾಸರಿ|ರೇಂಜ್|ಬಳಕೆ/,
  driving: /ಚಾಲನೆ|ಓಡಿಸ|ಡ್ರೈವ್|ಅಂಕ|ಐಡಲ್|ಗೇರ್/,
};
const KN_OVERALL = /ಸರಿಯಾಗಿದೆ|ಆರೋಗ್ಯ|ಸಮಸ್ಯೆ|ಪರಿಶೀಲ|ಸ್ಥಿತಿ|ಹೇಗಿದೆ|ಚೆನ್ನಾಗಿ/;
const KN_CLEAR = /(ಅಳಿಸ|ತೆಗೆ|ರೀಸೆಟ್|ಕ್ಲಿಯರ್).*(ಕೋಡ್|ದೋಷ|ಲೈಟ್)|(ಕೋಡ್|ದೋಷ|ಲೈಟ್).*(ಅಳಿಸ|ತೆಗೆ|ರೀಸೆಟ್|ಕ್ಲಿಯರ್|ಆಫ್ ಮಾಡ)/;
const KN_TAMPER = /ರೀಮ್ಯಾಪ್|ಟ್ಯೂನ್|ಚಿಪ್|ಫ್ಲ್ಯಾಶ್|ಪ್ರೋಗ್ರಾಮ್|ನಿಷ್ಕ್ರಿಯ|ಬೈಪಾಸ್|ಇಮೊಬಿಲೈಸರ್|ವೇಗ ಮಿತಿ/;
const KN_SAFETY = /ಏರ್ ?ಬ್ಯಾಗ್|ಸ್ಟೀರಿಂಗ್|ಬ್ರೇಕ್ .*(ವಿಫಲ|ಮೆತ್ತ|ಶಬ್ದ|ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ)|ಹೊಗೆ|ಸುಡು|ಬೆಂಕಿ|ಸೋರಿಕೆ|ಅತಿ ?ಬಿಸಿ|ಅತಿಯಾಗಿ ಬಿಸಿ/;
const kn = (q) => String(q).replace(/[\u200c\u200d]/g, '');

export function topicsFor(q) {
  const t = Object.entries(KEYS).filter(([k, re]) => re.test(q) || KN_KEYS[k].test(kn(q))).map(([k]) => k);
  if ((/\b(ok|okay|healthy|health|fine|problem|issue|check|status|summary|overall)\b/i.test(q) || KN_OVERALL.test(kn(q))) && !t.length) return Object.keys(TOPICS);
  if (t.includes('economy')) for (const k of ['driving', 'airflow', 'coolant']) if (!t.includes(k)) t.push(k);
  return t;
}

export function answer(q, findings) {
  const text = String(q || '').trim();
  const res = { q: text, notes: [], groups: { confirmed: [], possible: [], unknown: [], ok: [] }, matched: true };
  const isClear = CLEAR.test(text) || KN_CLEAR.test(kn(text));
  if (isClear) {
    res.notes.push('This app never clears codes. Clearing only hides a fault, resets the readiness monitors, and loses the freeze frame a mechanic needs. Fix the cause first; a Tata service centre clears codes after the repair.');
  }
  if ((TAMPER.test(text) || KN_TAMPER.test(kn(text))) && !isClear) {
    res.notes.push('This app is read-only. It does not change ECU settings, remap, disable EGR/DPF, or touch the immobiliser, ABS, airbags or steering. Ask a Tata service centre for anything that changes the car\u2019s software.');
  }
  if (SAFETY_SYMPTOM.test(text) || KN_SAFETY.test(kn(text))) res.notes.push('That sounds safety-related. Please get it checked at a Tata service centre before driving far.');
  const codes = [...new Set((text.match(/\b[pPcCbBuU][0-3][0-9a-fA-F]{3}\b/g) || []).map((c) => c.toUpperCase()))];
  for (const c of codes) {
    const inData = findings.some((f) => f.code === c);
    if (!inData) {
      const x = explain(c);
      res.notes.push(`${c} is not in your last code read. ${DTC_TEXT[c] ? `It means: ${x.text}.` : 'It is not in this app\u2019s code list, so the app won\u2019t guess its meaning.'}`);
    }
  }
  let topics = topicsFor(text);
  if (codes.length && !topics.includes('codes')) topics.unshift('codes');
  if (!topics.length) {
    if (res.notes.length) { topics = ['codes']; }
    else { res.matched = false; topics = Object.keys(TOPICS); }
  }
  if (topics.length < Object.keys(TOPICS).length && !topics.includes('limits')) topics.push('limits');
  res.topics = topics;
  for (const f of findings) {
    if (!topics.includes(f.topic)) continue;
    if (f.topic === 'limits' && topics.length < Object.keys(TOPICS).length && !related(f, topics)) continue;
    res.groups[f.kind].push(f);
  }
  if (findings.some((f) => f.safety && f.kind !== 'unknown' && f.kind !== 'ok' && topics.includes(f.topic))) res.notes.push('At least one finding is safety-related. Please get it checked at a Tata service centre.');
  return res;
}
function related(f, topics) {
  if (/Fuel level/.test(f.title)) return topics.includes('economy');
  if (/Battery health/.test(f.title)) return topics.includes('battery');
  if (/Permanent/.test(f.title)) return topics.includes('codes');
  if (/Exhaust/.test(f.title)) return topics.includes('boost') || topics.includes('coolant');
  if (/ABS/.test(f.title)) return topics.includes('codes');
  return false;
}

// ---- Optional cloud AI (the user's own Anthropic API key) ----
export const CLOUD = {
  url: 'https://api.anthropic.com/v1/messages',
  model: 'claude-opus-5-5',
  version: '2026-10-21',
};
export const CLOUD_SYSTEM = [
  'You are the assistant inside a read-only OBD2 app for one car: a 2018 Tata Nexon XZ, 1.5 L Revotorq diesel (BS4), 6-speed manual, India.',
  'Answer ONLY from the JSON data in the user message. If the data does not answer the question, say it is unknown and what data would answer it.',
  'Structure every answer under these headings: Confirmed faults, Possible issues, Unknown, Looks normal. Quote the evidence (numbers, codes, dates) for each point.',
  'A fault is "confirmed" only if it is a stored code in the data. Do not invent diagnoses, specs or code meanings that are not in the data; say "unknown" instead.',
  'Never suggest clearing codes, remapping, disabling EGR/DPF, or changing any ECU, ABS, airbag, steering or immobiliser setting. The app cannot do these and must not recommend them.',
  'For anything safety-related (brakes, steering, airbags, overheating, fuel leaks, power loss) recommend a Tata service centre.',
  'Use km, km/L, \u00b0C, kPa or bar and \u20b9. Keep it short and plain: under 200 words.',
].join('\n');

export function cloudRequest(question, findings, context = {}) {
  const data = { car: { model: 'Tata Nexon XZ 2018 1.5 diesel BS4', odometerKm: context.odometerKm ?? null }, findings: findings.map(({ topic, kind, title, detail, evidence, safety, calc }) => ({ topic, kind, title, detail, evidence, safety: !!safety, estimated: !!calc })) };
  return {
    model: CLOUD.model,
    max_tokens: 4000,
    output_config: { effort: 'low' },
    fallbacks: 'default',
    system: CLOUD_SYSTEM,
    messages: [{ role: 'user', content: `Car data (JSON):\n${JSON.stringify(data)}\n\nQuestion: ${question}` }],
  };
}

export async function askCloud(apiKey, question, findings, context = {}, fetchFn = globalThis.fetch, timeoutMs = 60000) {
  if (!apiKey) throw new Error('No API key set');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchFn(CLOUD.url, {
      method: 'POST',
      signal: ctl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': CLOUD.version,
        'anthropic-beta': 'server-side-fallback-2026-07-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(cloudRequest(question, findings, context)),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error?.message ? `${r.status}: ${j.error.message}` : `HTTP ${r.status}`);
    if (j.stop_reason === 'refusal') throw new Error('The cloud AI declined this question');
    const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!text) throw new Error('Empty answer');
    return { text, model: j.model, usage: j.usage };
  } catch (e) {
    throw e.name === 'AbortError' ? new Error('Timed out') : e;
  } finally { clearTimeout(t); }
}
