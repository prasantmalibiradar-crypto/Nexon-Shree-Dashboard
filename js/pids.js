// SAE J1979 Mode 01 PIDs relevant to a diesel. Formulas follow J1979 / ISO 15031-5.
// `bytes` = data bytes expected after "41 <pid>". Petrol-only PIDs are left out on purpose.
// `group` drives polling speed: fast (~1 s), medium (~3 s), slow (~15 s), once (on connect).

export const PIDS = {
  '01': { name: 'Monitor status since DTCs cleared', bytes: 4, unit: '', group: 'once', decode: decodeMonitorStatus },
  '04': { name: 'Calculated engine load', bytes: 1, unit: '%', group: 'fast', decode: ([a]) => (a * 100) / 255 },
  '05': { name: 'Coolant temperature', bytes: 1, unit: '°C', group: 'medium', decode: ([a]) => a - 40 },
  '0B': { name: 'Intake manifold pressure (MAP)', bytes: 1, unit: 'kPa', group: 'fast', decode: ([a]) => a },
  '0C': { name: 'Engine RPM', bytes: 2, unit: 'rpm', group: 'fast', decode: ([a, b]) => (256 * a + b) / 4 },
  '0D': { name: 'Vehicle speed', bytes: 1, unit: 'km/h', group: 'fast', decode: ([a]) => a },
  '0F': { name: 'Intake air temperature', bytes: 1, unit: '°C', group: 'medium', decode: ([a]) => a - 40 },
  '10': { name: 'Mass air flow (MAF)', bytes: 2, unit: 'g/s', group: 'fast', decode: ([a, b]) => (256 * a + b) / 100 },
  '11': { name: 'Throttle / pedal position', bytes: 1, unit: '%', group: 'fast', decode: ([a]) => (a * 100) / 255 },
  '1C': { name: 'OBD standard', bytes: 1, unit: '', group: 'once', decode: ([a]) => a },
  '1F': { name: 'Run time since engine start', bytes: 2, unit: 's', group: 'slow', decode: ([a, b]) => 256 * a + b },
  '21': { name: 'Distance with MIL on', bytes: 2, unit: 'km', group: 'slow', decode: ([a, b]) => 256 * a + b },
  '22': { name: 'Fuel rail pressure (rel. manifold)', bytes: 2, unit: 'kPa', group: 'medium', decode: ([a, b]) => (256 * a + b) * 0.079 },
  '23': { name: 'Fuel rail pressure (gauge)', bytes: 2, unit: 'kPa', group: 'medium', decode: ([a, b]) => (256 * a + b) * 10 },
  '2C': { name: 'Commanded EGR', bytes: 1, unit: '%', group: 'medium', decode: ([a]) => (a * 100) / 255 },
  '2D': { name: 'EGR error', bytes: 1, unit: '%', group: 'medium', decode: ([a]) => (a * 100) / 128 - 100 },
  '2F': { name: 'Fuel tank level', bytes: 1, unit: '%', group: 'slow', decode: ([a]) => (a * 100) / 255 },
  '30': { name: 'Warm-ups since codes cleared', bytes: 1, unit: '', group: 'slow', decode: ([a]) => a },
  '31': { name: 'Distance since codes cleared', bytes: 2, unit: 'km', group: 'slow', decode: ([a, b]) => 256 * a + b },
  '33': { name: 'Barometric pressure', bytes: 1, unit: 'kPa', group: 'slow', decode: ([a]) => a },
  '42': { name: 'Control module voltage', bytes: 2, unit: 'V', group: 'medium', decode: ([a, b]) => (256 * a + b) / 1000 },
  '43': { name: 'Absolute load', bytes: 2, unit: '%', group: 'medium', decode: ([a, b]) => ((256 * a + b) * 100) / 255 },
  '46': { name: 'Ambient air temperature', bytes: 1, unit: '°C', group: 'slow', decode: ([a]) => a - 40 },
  '49': { name: 'Accelerator pedal position D', bytes: 1, unit: '%', group: 'fast', decode: ([a]) => (a * 100) / 255 },
  '4A': { name: 'Accelerator pedal position E', bytes: 1, unit: '%', group: 'fast', decode: ([a]) => (a * 100) / 255 },
  '4D': { name: 'Time run with MIL on', bytes: 2, unit: 'min', group: 'slow', decode: ([a, b]) => 256 * a + b },
  '4E': { name: 'Time since codes cleared', bytes: 2, unit: 'min', group: 'slow', decode: ([a, b]) => 256 * a + b },
  '51': { name: 'Fuel type', bytes: 1, unit: '', group: 'once', decode: ([a]) => a },
  '59': { name: 'Fuel rail pressure (absolute)', bytes: 2, unit: 'kPa', group: 'medium', decode: ([a, b]) => (256 * a + b) * 10 },
  '5A': { name: 'Relative accelerator pedal position', bytes: 1, unit: '%', group: 'fast', decode: ([a]) => (a * 100) / 255 },
  '5D': { name: 'Fuel injection timing', bytes: 2, unit: '°', group: 'medium', decode: ([a, b]) => (256 * a + b) / 128 - 210 },
  '5C': { name: 'Engine oil temperature', bytes: 1, unit: '°C', group: 'slow', decode: ([a]) => a - 40 },
  '5E': { name: 'Engine fuel rate', bytes: 2, unit: 'L/h', group: 'fast', decode: ([a, b]) => (256 * a + b) / 20 },
  '61': { name: 'Driver demand torque', bytes: 1, unit: '%', group: 'medium', decode: ([a]) => a - 125 },
  '62': { name: 'Actual engine torque', bytes: 1, unit: '%', group: 'medium', decode: ([a]) => a - 125 },
  '63': { name: 'Reference engine torque', bytes: 2, unit: 'Nm', group: 'once', decode: ([a, b]) => 256 * a + b },
};

// The bitmap PIDs: 00, 20, 40, 60, 80, A0, C0.
export const BITMAP_PIDS = ['00', '20', '40', '60', '80', 'A0', 'C0'];

// Decode a 4-byte "supported PIDs" bitmap response for base PID (e.g. '00').
// Returns the list of supported PIDs as 2-char hex strings.
export function decodeBitmap(base, bytes) {
  const start = parseInt(base, 16);
  const out = [];
  for (let i = 0; i < 32; i++) {
    const byte = bytes[i >> 3];
    if (byte & (0x80 >> (i & 7))) out.push((start + i + 1).toString(16).toUpperCase().padStart(2, '0'));
  }
  return out;
}

// Monitor status (PID 01) for a compression-ignition engine.
export function decodeMonitorStatus([a, b, c, d]) {
  const milOn = Boolean(a & 0x80);
  const dtcCount = a & 0x7f;
  const diesel = Boolean(b & 0x08);
  const cont = [
    ['Misfire', 0], ['Fuel system', 1], ['Components', 2],
  ].map(([name, bit]) => ({ name, available: Boolean(b & (1 << bit)), complete: !(b & (1 << (bit + 4))) }));
  const names = diesel
    ? ['NMHC catalyst', 'NOx/SCR', null, 'Boost pressure', null, 'Exhaust gas sensor', 'PM filter', 'EGR/VVT']
    : ['Catalyst', 'Heated catalyst', 'Evap system', 'Secondary air', 'A/C refrigerant', 'O2 sensor', 'O2 heater', 'EGR'];
  const noncont = [];
  names.forEach((name, bit) => {
    if (!name) return;
    noncont.push({ name, available: Boolean(c & (1 << bit)), complete: !(d & (1 << bit)) });
  });
  return { milOn, dtcCount, ignition: diesel ? 'compression' : 'spark', monitors: [...cont, ...noncont] };
}

// Parse an ELM327 response for a Mode 01 request. Handles headers off, spaces on/off,
// "SEARCHING...", multiple ECUs answering, and error words.
// Returns { ok, pid, bytes, error }.
export function parseMode01(pid, text) {
  const t = String(text).toUpperCase().replace(/SEARCHING\.\.\./g, '').replace(/>/g, '');
  for (const word of ['NO DATA', 'UNABLE TO CONNECT', 'CAN ERROR', 'BUS INIT', 'BUS ERROR', 'STOPPED', '?', 'BUFFER FULL', 'DATA ERROR']) {
    if (t.includes(word)) return { ok: false, pid, error: word.trim() };
  }
  const lines = t.split(/[\r\n]+/).map((l) => l.replace(/\s+/g, '')).filter(Boolean);
  const marker = '41' + pid.toUpperCase();
  for (const line of lines) {
    const i = line.indexOf(marker);
    if (i === -1) continue;
    const hex = line.slice(i + marker.length);
    const bytes = [];
    for (let j = 0; j + 1 < hex.length; j += 2) bytes.push(parseInt(hex.slice(j, j + 2), 16));
    return { ok: true, pid, bytes };
  }
  return { ok: false, pid, error: 'UNPARSEABLE' };
}

// Decode one Mode 01 reply into a full telemetry record (Step 3: PID, raw, value, unit, time, type, confidence).
export function decodeReading(pid, rawText, now = Date.now()) {
  const def = PIDS[pid];
  const parsed = parseMode01(pid, rawText);
  const base = { pid, raw: String(rawText).trim(), ts: now, type: 'measured' };
  if (!def) return { ...base, ok: false, error: 'PID not in table', confidence: 'none' };
  if (!parsed.ok) return { ...base, ok: false, error: parsed.error, confidence: 'none' };
  if (parsed.bytes.length < def.bytes) return { ...base, ok: false, error: 'SHORT_REPLY', confidence: 'none' };
  const value = def.decode(parsed.bytes.slice(0, def.bytes));
  return { ...base, ok: true, name: def.name, value, unit: def.unit, confidence: 'high' };
}
