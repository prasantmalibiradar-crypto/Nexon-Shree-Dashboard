// Read-only command guard.
// EVERY string sent to the adapter must pass checkCommand(). Anything not on the
// allow-list is refused before it reaches Bluetooth. There is no override switch.

// AT commands that only configure or query the adapter itself, never the car.
const AT_ALLOWED = [
  /^Z$/,          // reset adapter
  /^WS$/,         // warm start
  /^D$/,          // defaults
  /^I$/,          // adapter id
  /^@1$/,         // device description
  /^RV$/,         // battery voltage at adapter
  /^E[01]$/,      // echo
  /^L[01]$/,      // linefeeds
  /^S[01]$/,      // spaces
  /^H[01]$/,      // headers on/off
  /^AL$/,         // allow long messages
  /^CAF[01]$/,    // CAN auto formatting
  /^AT[012]$/,    // adaptive timing
  /^ST[0-9A-F]{2}$/, // timeout
  /^SP[0-9A-C]$/, // set protocol (adapter side only)
  /^TP[0-9A-C]$/, // try protocol
  /^DPN?$/,       // describe protocol
];

// Headers the app may set: only the OBD functional request and the engine ECU.
// Setting any other header would let a request reach ABS, airbags, EPS, etc.
const ALLOWED_HEADERS = new Set(['7DF', '7E0', '686AF1', 'C133F1', '6833F1']);

// AT commands that are refused on purpose, with the reason shown in the log.
const AT_REFUSED = [
  [/^MA$|^M[RT]/, 'Monitor-all floods the bus'],
  [/^PP/, 'Writes adapter EEPROM'],
  [/^@3/, 'Writes adapter identifier'],
  [/^WM/, 'Sends wake-up messages onto the bus'],
  [/^BRD|^BRT/, 'Changes baud rate'],
  [/^CRA|^CF|^CM/, 'Changes CAN receive filters'],
];

// OBD service (mode) rules. Payload is hex bytes after the mode byte.
const MODES = {
  '01': { name: 'Current data', payload: /^([0-9A-F]{2}){1,6}$/ },
  '02': { name: 'Freeze frame', payload: /^([0-9A-F]{2}[0-9A-F]{2}){1,3}$/ },
  '03': { name: 'Stored DTCs', payload: /^$/ },
  '06': { name: 'On-board test results', payload: /^([0-9A-F]{2})$/ },
  '07': { name: 'Pending DTCs', payload: /^$/ },
  '09': { name: 'Vehicle info', payload: /^[0-9A-F]{2}$/ },
  '0A': { name: 'Permanent DTCs', payload: /^$/ },
};

// Mode 22 DIDs that are documented as read-only by a credible source.
// Empty on purpose: no credible Tata/Bosch list has been found.
export const MODE22_DOCUMENTED = new Set([]);

const REFUSED_MODES = {
  '04': 'Clears DTCs and resets monitors',
  '08': 'Controls on-board systems',
  '10': 'Diagnostic session control',
  '11': 'ECU reset',
  '14': 'Clears diagnostic information',
  '27': 'Security access',
  '2E': 'Writes data',
  '2F': 'Controls inputs/outputs',
  '31': 'Runs routines',
  '34': 'Download (flashing)',
  '35': 'Upload',
  '36': 'Transfer data',
  '3B': 'Writes local data',
  '3D': 'Writes memory',
  '85': 'Changes DTC settings',
};

function normalise(cmd) {
  return String(cmd).toUpperCase().replace(/\s+/g, '').replace(/\r$/, '');
}

// Returns { ok: true, kind, mode? } or { ok: false, reason }.
export function checkCommand(raw) {
  const cmd = normalise(raw);
  if (!cmd) return { ok: false, reason: 'Empty command' };

  if (cmd.startsWith('AT')) {
    const body = cmd.slice(2);
    if (body.startsWith('SH')) {
      const h = body.slice(2);
      return ALLOWED_HEADERS.has(h)
        ? { ok: true, kind: 'at' }
        : { ok: false, reason: `Header ${h} is not the OBD functional or engine ECU address` };
    }
    for (const [re, why] of AT_REFUSED) if (re.test(body)) return { ok: false, reason: `AT${body} refused: ${why}` };
    if (AT_ALLOWED.some((re) => re.test(body))) return { ok: true, kind: 'at' };
    return { ok: false, reason: `AT${body} is not on the read-only allow-list` };
  }

  if (!/^[0-9A-F]+$/.test(cmd)) return { ok: false, reason: 'Not a hex OBD request' };

  // ELM327 accepts an optional single trailing digit = expected response count (e.g. "010C1").
  let body = cmd;
  if (body.length % 2 === 1) body = body.slice(0, -1);

  const mode = body.slice(0, 2);
  const payload = body.slice(2);

  if (REFUSED_MODES[mode]) return { ok: false, reason: `Mode ${mode} refused: ${REFUSED_MODES[mode]}` };

  if (mode === '22') {
    if (payload.length === 4 && MODE22_DOCUMENTED.has(payload)) return { ok: true, kind: 'obd', mode };
    return { ok: false, reason: `Mode 22 DID ${payload || '(none)'} is not documented as read-only` };
  }

  const rule = MODES[mode];
  if (!rule) return { ok: false, reason: `Mode ${mode} is not on the read-only allow-list` };
  if (!rule.payload.test(payload)) return { ok: false, reason: `Bad request format for mode ${mode} (${rule.name})` };
  return { ok: true, kind: 'obd', mode };
}

export function assertSafe(raw) {
  const r = checkCommand(raw);
  if (!r.ok) {
    const err = new Error(`Blocked by read-only guard: ${r.reason}`);
    err.code = 'BLOCKED';
    throw err;
  }
  return r;
}

export const SAFETY_SUMMARY = [
  'Read-only: only Mode 01, 02, 03, 06, 07, 09 and 0A requests are allowed.',
  'Mode 22 is blocked unless a DID is documented as read-only by a credible source (none are, so far).',
  'Only adapter-side AT commands are allowed. Headers are limited to the OBD broadcast and the engine ECU.',
  'Clearing codes (Mode 04), resets, security access, writes and routines are refused in code.',
  'Nothing is sent to ABS, airbags, EPS, the immobiliser or engine control.',
  'Any write feature needs Prasant\u2019s explicit approval before it is even designed.',
];
