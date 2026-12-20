// Health: trouble codes, freeze frame, readiness. READ ONLY: there is no clear-codes function anywhere.
import { decodeReading, decodeMonitorStatus, decodeBitmap, PIDS } from './pids.js';

const LETTER = ['P', 'C', 'B', 'U'];
export function decodeDtc(a, b) {
  return LETTER[a >> 6] + ((a >> 4) & 3) + (a & 15).toString(16).toUpperCase() + b.toString(16).toUpperCase().padStart(2, '0');
}

// Parse a Mode 03/07/0A reply. K-line: every frame is "<43> d1a d1b d2a d2b d3a d3b" (padded with 0000).
// CAN: "<43> <count> d1a d1b ...". `can` picks the format. Returns unique codes.
export function parseDtcReply(mode, text, can = false) {
  const resp = (parseInt(mode, 16) + 0x40).toString(16).toUpperCase();
  const t = String(text).toUpperCase();
  if (/NO DATA/.test(t)) return { ok: true, codes: [] };
  if (/ERROR|UNABLE|STOPPED|\?/.test(t)) return { ok: false, codes: [], error: t.trim() };
  const tokens = t.split(/[\s>]+/).filter(Boolean).map((x) => x.replace(/[^0-9A-F]/g, ''));
  const codes = [];
  for (const tok of tokens) {
    if (!tok.startsWith(resp)) continue;
    let hex = tok.slice(2);
    if (can) hex = hex.slice(2);
    for (let i = 0; i + 3 < hex.length; i += 4) {
      const a = parseInt(hex.slice(i, i + 2), 16), b = parseInt(hex.slice(i + 2, i + 4), 16);
      if (a === 0 && b === 0) continue;
      const c = decodeDtc(a, b);
      if (!codes.includes(c)) codes.push(c);
    }
  }
  return { ok: true, codes };
}

// Plain-English meanings. Generic P0 codes follow SAE J2012 wording. P1 codes are Tata/Bosch specific:
// the text shown is what Car Scanner's database reported for this car, and is marked as such.
export const DTC_TEXT = {
  P1101: { text: 'MAF sensor reading out of self-test range (manufacturer code)', src: 'Car Scanner', sev: 'medium', advice: 'Air-flow reading is lower than the ECU expects. Check the air filter and the intake hose between the MAF and the turbo for leaks or loose clamps, then have the MAF sensor checked or cleaned at a Tata service centre.' },
  P1258: { text: 'Accelerator pedal sensor 1/2 correlation (manufacturer code)', src: 'Car Scanner', sev: 'high', safety: true, advice: 'The two pedal sensors disagreed. This can cause sudden power loss or limp mode. Get it inspected at a Tata service centre.' },
  P0101: { text: 'Mass air flow (MAF) circuit range/performance', sev: 'medium', advice: 'Same family as P1101: dirty MAF, air leak after the MAF, or a clogged air filter.' },
  P0100: { text: 'Mass air flow circuit malfunction', sev: 'medium', advice: 'Check the MAF connector and wiring.' },
  P0102: { text: 'Mass air flow circuit low input', sev: 'medium', advice: 'Check the MAF connector, wiring and the sensor.' },
  P0103: { text: 'Mass air flow circuit high input', sev: 'medium', advice: 'Check the MAF connector, wiring and the sensor.' },
  P0380: { text: 'Glow plug/heater circuit A malfunction', sev: 'low', advice: 'Cold starts may be harder, especially in winter. A glow plug or its relay/wiring may be faulty.' },
  P0381: { text: 'Glow plug/heater indicator circuit', sev: 'low', advice: 'Glow plug warning lamp circuit fault.' },
  P0670: { text: 'Glow plug module control circuit', sev: 'low', advice: 'Glow plug controller or wiring fault; cold starts may suffer.' },
  P0299: { text: 'Turbocharger/supercharger underboost', sev: 'high', advice: 'Boost lower than requested; power drops and the ECU may limit power. Common causes: boost hose leak, intake leak, sticking turbo actuator, or EGR problems. Get it checked soon.' },
  P0234: { text: 'Turbocharger overboost condition', sev: 'high', advice: 'Boost higher than allowed; the ECU will limit power. Get it checked at a service centre.' },
  P0045: { text: 'Turbo boost control solenoid circuit open', sev: 'high', advice: 'Turbo control fault; expect low power.' },
  P0087: { text: 'Fuel rail/system pressure too low', sev: 'high', safety: true, advice: 'Can cause stalling or power loss. Check the fuel filter first; get it inspected promptly.' },
  P0088: { text: 'Fuel rail/system pressure too high', sev: 'high', safety: true, advice: 'Get it inspected promptly.' },
  P0093: { text: 'Fuel system leak detected, large leak', sev: 'high', safety: true, advice: 'Stop driving and check for diesel leaks; fire risk. Contact a Tata service centre.' },
  P0190: { text: 'Fuel rail pressure sensor circuit', sev: 'high', advice: 'Rail pressure sensor or wiring fault.' },
  P0191: { text: 'Fuel rail pressure sensor range/performance', sev: 'high', advice: 'Rail pressure sensor reading implausible.' },
  P0400: { text: 'EGR flow malfunction', sev: 'medium', advice: 'EGR valve may be sticking or clogged with soot.' },
  P0401: { text: 'EGR flow insufficient', sev: 'medium', advice: 'EGR passages or valve may be clogged.' },
  P0402: { text: 'EGR flow excessive', sev: 'medium', advice: 'EGR valve may be stuck open; rough idle and smoke possible.' },
  P0403: { text: 'EGR control circuit', sev: 'medium', advice: 'EGR valve wiring or valve fault.' },
  P0404: { text: 'EGR control circuit range/performance', sev: 'medium', advice: 'EGR valve not reaching commanded position.' },
  P0405: { text: 'EGR sensor A circuit low', sev: 'medium', advice: 'EGR position sensor fault.' },
  P0406: { text: 'EGR sensor A circuit high', sev: 'medium', advice: 'EGR position sensor fault.' },
  P0110: { text: 'Intake air temperature circuit', sev: 'low', advice: 'IAT sensor (often inside the MAF) or wiring.' },
  P0115: { text: 'Engine coolant temperature circuit', sev: 'medium', advice: 'Coolant sensor fault; the fan may run constantly.' },
  P0116: { text: 'Engine coolant temperature range/performance', sev: 'medium', advice: 'Coolant sensor or thermostat.' },
  P0117: { text: 'Engine coolant temperature circuit low', sev: 'medium', advice: 'Coolant sensor or wiring.' },
  P0118: { text: 'Engine coolant temperature circuit high', sev: 'medium', advice: 'Coolant sensor or wiring.' },
  P0128: { text: 'Coolant below thermostat regulating temperature', sev: 'low', advice: 'Thermostat may be stuck open.' },
  P0217: { text: 'Engine overheat condition', sev: 'high', safety: true, advice: 'Stop safely and switch off. Do not open the coolant cap when hot. Contact a Tata service centre.' },
  P0105: { text: 'Manifold pressure (MAP) circuit', sev: 'medium', advice: 'MAP/boost sensor or wiring.' },
  P0106: { text: 'Manifold pressure (MAP) range/performance', sev: 'medium', advice: 'MAP/boost sensor or a boost leak.' },
  P0120: { text: 'Pedal/throttle position sensor A circuit', sev: 'high', safety: true, advice: 'Pedal sensor fault; possible limp mode. Get it inspected.' },
  P0220: { text: 'Pedal/throttle position sensor B circuit', sev: 'high', safety: true, advice: 'Pedal sensor fault; possible limp mode. Get it inspected.' },
  P2135: { text: 'Throttle/pedal sensor A/B voltage correlation', sev: 'high', safety: true, advice: 'Pedal sensors disagree; possible limp mode. Get it inspected.' },
  P2138: { text: 'Pedal position sensor D/E voltage correlation', sev: 'high', safety: true, advice: 'Pedal sensors disagree; possible limp mode. Get it inspected.' },
  P0335: { text: 'Crankshaft position sensor A circuit', sev: 'high', safety: true, advice: 'Engine may stall or not start. Get it inspected.' },
  P0340: { text: 'Camshaft position sensor A circuit', sev: 'high', advice: 'Hard starting or stalling possible.' },
  P0201: { text: 'Injector circuit, cylinder 1', sev: 'high', advice: 'Misfire/rough running likely.' },
  P0202: { text: 'Injector circuit, cylinder 2', sev: 'high', advice: 'Misfire/rough running likely.' },
  P0203: { text: 'Injector circuit, cylinder 3', sev: 'high', advice: 'Misfire/rough running likely.' },
  P0204: { text: 'Injector circuit, cylinder 4', sev: 'high', advice: 'Misfire/rough running likely.' },
  P0500: { text: 'Vehicle speed sensor', sev: 'medium', advice: 'Speedometer/ABS speed signal fault.' },
  P0560: { text: 'System voltage', sev: 'medium', advice: 'Battery or charging fault.' },
  P0562: { text: 'System voltage low', sev: 'medium', advice: 'Check battery and alternator.' },
  P0563: { text: 'System voltage high', sev: 'medium', advice: 'Charging system over-voltage.' },
  P0601: { text: 'ECU internal memory checksum error', sev: 'high', advice: 'ECU fault. Tata service centre.' },
  P0606: { text: 'ECU processor fault', sev: 'high', advice: 'ECU fault. Tata service centre.' },
  P0704: { text: 'Clutch switch input circuit', sev: 'low', advice: 'Clutch pedal switch; can affect cruise control and idle.' },
  P0016: { text: 'Crankshaft/camshaft position correlation', sev: 'high', advice: 'Timing belt/chain or sensor issue; get it inspected.' },
};

const AREA = { '0': 'fuel and air metering / emissions', '1': 'fuel and air metering', '2': 'fuel injector circuit', '3': 'ignition / glow plug / misfire', '4': 'auxiliary emissions (EGR, exhaust)', '5': 'vehicle speed, idle control', '6': 'computer and output circuits', '7': 'transmission', '8': 'transmission', '9': 'transmission', A: 'hybrid', B: 'hybrid', C: 'hybrid' };
export function explain(code) {
  const k = DTC_TEXT[code];
  if (k) return { code, ...k, known: true };
  const generic = code[1] === '0' || code[1] === '2';
  return {
    code, known: false, sev: 'unknown',
    text: `${generic ? 'Generic' : 'Manufacturer-specific'} ${code[0] === 'P' ? 'powertrain' : code[0] === 'B' ? 'body' : code[0] === 'C' ? 'chassis' : 'network'} code, area: ${AREA[code[2]] || 'unknown'}`,
    advice: 'Exact meaning not in this app\u2019s list. Look it up, or ask a Tata service centre. The app does not guess.',
  };
}

const FF_PIDS = ['04', '05', '0B', '0C', '0D', '0F', '10', '23', '2C', '33', '42', '5A', '62', '49'];

export async function readHealth(elm, { can = false } = {}) {
  const h = { ts: Date.now(), stored: [], pending: [], permanent: null, mil: null, dtcCount: null, monitors: [], monitorsThisCycle: [], freeze: null, counters: {}, raw: {}, errors: [] };
  const q = async (cmd, timeout = 4000) => {
    try { const r = await elm.send(cmd, timeout); h.raw[cmd] = r.text; return r.text; } catch (e) { h.errors.push(`${cmd}: ${e.message}`); return null; }
  };
  const ms = await q('0101');
  const m = ms && decodeReading('01', ms.replace(/4101/, '4101'));
  if (m?.ok) { h.mil = m.value.milOn; h.dtcCount = m.value.dtcCount; h.monitors = m.value.monitors; }
  const mc = await q('0141');
  const mm = mc && decodeReading('01', mc.replace(/4141/, '4101'));
  if (mm?.ok) h.monitorsThisCycle = mm.value.monitors;
  for (const [mode, key] of [['03', 'stored'], ['07', 'pending'], ['0A', 'permanent']]) {
    const t = await q(mode, 6000);
    if (t == null) continue;
    const p = parseDtcReply(mode, t, can);
    if (p.ok) h[key] = p.codes; else if (key !== 'permanent') h.errors.push(`${mode}: ${p.error}`);
  }
  for (const pid of ['21', '31', '30', '4D', '4E']) {
    const t = await q('01' + pid);
    const r = t && decodeReading(pid, t);
    if (r?.ok) h.counters[pid] = { name: r.name, value: r.value, unit: r.unit };
  }
  // Freeze frame 0: which code caused it, then the values stored with it.
  const ffc = await q('020200');
  const flat = (ffc || '').replace(/\s/g, '').toUpperCase();
  const at = flat.indexOf('420200');
  if (at >= 0) {
    const a = parseInt(flat.slice(at + 6, at + 8), 16), b = parseInt(flat.slice(at + 8, at + 10), 16);
    if (a || b) {
      h.freeze = { code: decodeDtc(a, b), values: [] };
      const bm = await q('020000');
      const bflat = (bm || '').replace(/\s/g, '').toUpperCase();
      const bi = bflat.indexOf('420000');
      let sup = FF_PIDS;
      if (bi >= 0) {
        const bytes = (bflat.slice(bi + 6, bi + 14).match(/../g) || []).map((x) => parseInt(x, 16));
        const s = decodeBitmap('00', bytes);
        if (s.length) sup = FF_PIDS.filter((p) => s.includes(p) || parseInt(p, 16) > 0x20);
      }
      for (const pid of sup) {
        const t = await q('02' + pid + '00');
        if (!t) continue;
        const f = t.replace(/\s/g, '').toUpperCase();
        const i = f.indexOf('42' + pid + '00');
        if (i < 0) continue;
        const r = decodeReading(pid, '41' + pid + f.slice(i + 6));
        if (r.ok) h.freeze.values.push({ pid, name: r.name, value: r.value, unit: r.unit });
      }
    }
  }
  return h;
}

export function diffCodes(prev, cur) {
  if (!prev) return { added: [], cleared: [] };
  const p = new Set(prev.stored || []), c = new Set(cur.stored || []);
  return { added: [...c].filter((x) => !p.has(x)), cleared: [...p].filter((x) => !c.has(x)) };
}
