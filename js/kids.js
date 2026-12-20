// Kids mode: turns the SAME live readings the grown-up screen uses into simple cards and
// a mood for Nexy the Car Buddy. Pure functions, no DOM, so they are unit-tested.
// Rules: never invent a value; show the real number and unit; label estimates; say
// "Not on this car" for readings the car does not report; never give repair advice.
import { KID_LIMITS } from './config.js';

export const MOODS = {
  offline: { face: 'offline', line: (n) => `${n} is offline. Ask a grown-up to connect me.` },
  waiting: { face: 'happy', line: (n) => `Hi! ${n} is waking up the sensors…` },
  happy: { face: 'happy', line: () => 'Vroom! I feel great today!' },
  excited: { face: 'excited', line: () => 'Smooth driving! You earned stars!' },
  warm: { face: 'warm', line: () => 'Phew! I am a little hot. Let us take it easy.' },
  sleepy: { face: 'sleepy', line: () => 'My battery feels tired.' },
  worried: { face: 'worried', line: () => 'A grown-up should check something for me.' },
};

// Status levels. Each has a word AND a shape, so colour is never the only signal.
export const LEVELS = {
  ok: { shape: 'circle', word: 'Good' },
  attn: { shape: 'triangle', word: 'Take care' },
  warn: { shape: 'diamond', word: 'Grown-up check' },
  info: { shape: 'square', word: '' },
  none: { shape: 'dash', word: 'No reading' },
};

export const FUN_FACTS = [
  'A diesel engine has no spark plugs. It squeezes air so hard that it gets hot enough to light the fuel.',
  'At idle, this engine turns about 800 times every minute.',
  'An engine works best once it is warm, a bit like you after stretching.',
  'The turbo is a tiny fan spun by the exhaust. It pushes extra air into the engine.',
  'Gentle starts and stops use less fuel than quick ones.',
  'The car has a small computer that watches its sensors all the time.',
  'Your Nexon has 6 gears. The car shifts down a gear to climb a hill more easily.',
  'Tyres with the right air pressure help the car use less fuel.',
];

const round = (v, d = 0) => (v == null || !isFinite(v) ? null : Number(v.toFixed(d)));

// Fresh / old / missing for one reading.
export function readingState(rec, now, staleMs = KID_LIMITS.staleAfterMs) {
  if (!rec || !rec.ok || rec.value == null) return { v: null, ts: null, state: 'none' };
  return { v: rec.value, ts: rec.ts, state: now - rec.ts > staleMs ? 'stale' : 'live' };
}

export function connInfo(conn) {
  if (conn === 'connected') return { label: 'Connected', kind: 'ok' };
  if (conn === 'connecting' || conn === 'reconnecting') return { label: 'Connecting…', kind: 'attn' };
  if (conn === 'error') return { label: 'Need help', kind: 'warn' };
  return { label: 'Offline', kind: 'none' };
}

function level(v, lowAttn, highAttn, highWarn) {
  if (v == null) return 'none';
  if (highWarn != null && v >= highWarn) return 'warn';
  if ((highAttn != null && v >= highAttn) || (lowAttn != null && v < lowAttn)) return 'attn';
  return 'ok';
}

// supported: list of PIDs the car reports (null = unknown, treat as supported).
export function buildKids(inp) {
  const L = inp.limits || KID_LIMITS;
  const now = inp.now ?? Date.now();
  const name = inp.mascotName || 'Nexy';
  const sup = (p) => !inp.supported || inp.supported.includes(p);
  const get = (p) => readingState(inp.latest?.[p], now, L.staleAfterMs);
  const online = inp.conn === 'connected';
  const cards = [];
  const naCard = (id, title, icon) => ({ id, title, icon, value: null, unit: '', badge: 'na', level: 'none', status: 'Not on this car', bar: null, why: 'This car does not report this reading, so we do not guess it.', ts: null, state: 'none' });

  // Zoom meter (speed, measured).
  const sp = get('0D');
  const fast = inp.overspeedKmh || 100;
  cards.push(!sup('0D') ? naCard('speed', 'Zoom meter', 'rocket') : {
    id: 'speed', title: 'Zoom meter', icon: 'rocket', value: round(sp.v), unit: 'km/h', badge: 'measured',
    level: sp.v == null ? 'none' : sp.v > fast ? 'warn' : 'ok',
    status: sp.v == null ? 'No reading' : sp.v < 1 ? 'Stopped' : sp.v < L.speed.slow ? 'Slow and steady' : sp.v > fast ? 'Too fast. Grown-up check' : 'Cruising',
    bar: sp.v == null ? null : Math.min(100, (sp.v / 160) * 100),
    why: sp.v == null ? 'No speed reading yet.' : `The wheels tell the car it is going ${round(sp.v)} km/h.${sp.v > fast ? ` That is above the ${fast} km/h limit set in Settings.` : ''}`,
    ts: sp.ts, state: sp.state,
  });

  // Engine heartbeat (rpm, measured).
  const rpm = get('0C');
  const rl = level(rpm.v, null, L.rpm.calm, L.rpm.busy);
  cards.push(!sup('0C') ? naCard('rpm', 'Engine heartbeat', 'heart') : {
    id: 'rpm', title: 'Engine heartbeat', icon: 'heart', value: round(rpm.v), unit: 'RPM', badge: 'measured', level: rl,
    status: rpm.v == null ? 'No reading' : rpm.v < 1 ? 'Resting' : { ok: 'Calm', attn: 'Working hard', warn: 'Very busy' }[rl],
    bar: rpm.v == null ? null : Math.min(100, (rpm.v / 5000) * 100),
    why: rpm.v == null ? 'No engine speed reading yet.' : rpm.v < 1 ? 'The engine is not turning right now.' : `The engine spins ${round(rpm.v)} times a minute. ${rl === 'ok' ? 'That is gentle exercise.' : rl === 'attn' ? 'That is hard exercise.' : 'That is very fast for this engine.'}`,
    ts: rpm.ts, state: rpm.state,
  });

  // Engine temperature (coolant, measured).
  const ct = get('05');
  const cl = ct.v == null ? 'none' : ct.v >= L.coolant.hot ? 'warn' : ct.v >= L.coolant.warm ? 'attn' : ct.v < L.coolant.cold ? 'info' : 'ok';
  cards.push(!sup('05') ? naCard('temp', 'Engine temperature', 'thermo') : {
    id: 'temp', title: 'Engine temperature', icon: 'thermo', value: round(ct.v), unit: '°C', badge: 'measured', level: cl,
    status: ct.v == null ? 'No reading' : ct.v < L.coolant.cold ? 'Cold' : ct.v < L.coolant.warm ? 'Cozy' : ct.v < L.coolant.hot ? 'Warm' : 'Hot. Grown-up check',
    bar: ct.v == null ? null : Math.max(0, Math.min(100, (ct.v / 120) * 100)),
    why: ct.v == null ? 'No temperature reading yet.' : ct.v < L.coolant.cold ? 'The engine is still warming up, like you on a cold morning.' : ct.v < L.coolant.warm ? 'The engine is at a comfortable working temperature.' : 'The engine is warmer than usual for this car.',
    ts: ct.ts, state: ct.state,
  });

  // Energy power (voltage, measured: PID 42, else the adapter's own reading).
  const v42 = get('42'), vrv = get('RV');
  const volt = v42.v != null ? v42 : vrv;
  const running = rpm.v != null && rpm.v > L.engineOnRpm;
  const vl = volt.v == null ? 'none' : running ? level(volt.v, L.voltRunning.low, L.voltRunning.high) : level(volt.v, L.voltEngineOff.low);
  cards.push({
    id: 'volt', title: 'Energy power', icon: 'battery', value: round(volt.v, 1), unit: 'V', badge: volt.v == null ? 'none' : 'measured', level: vl,
    status: volt.v == null ? 'No reading' : vl === 'ok' ? 'Strong' : volt.v < (running ? L.voltRunning.low : L.voltEngineOff.low) ? 'Sleepy' : 'Too much',
    bar: volt.v == null ? null : Math.max(0, Math.min(100, ((volt.v - 11) / 4) * 100)),
    why: volt.v == null ? 'No battery reading yet.' : running ? `With the engine on, the car makes its own power: ${round(volt.v, 1)} V.` : `With the engine off, the battery alone gives ${round(volt.v, 1)} V.`,
    ts: volt.ts, state: volt.state, sleepy: vl !== 'ok' && vl !== 'none' && volt.v < (running ? L.voltRunning.low : L.voltEngineOff.low),
  });

  // Work meter (load) and Go pedal (pedal), measured.
  const ld = get('04'), pd = get(sup('5A') ? '5A' : '49');
  const workWord = (v) => (v == null ? 'No reading' : v < L.work.light ? 'Light work' : v < L.work.heavy ? 'Medium work' : 'Heavy work');
  cards.push({
    id: 'work', title: 'Work meter', icon: 'muscle', value: round(ld.v), unit: '%', badge: ld.v == null ? 'none' : 'measured',
    level: ld.v == null ? 'none' : ld.v >= L.work.heavy ? 'attn' : 'ok', status: workWord(ld.v), bar: ld.v == null ? null : Math.min(100, ld.v),
    why: ld.v == null ? 'No reading yet.' : `The engine is using ${round(ld.v)}% of its strength right now.`,
    ts: ld.ts, state: ld.state,
    extra: { title: 'Go pedal', value: round(pd.v), unit: '%', bar: pd.v == null ? null : Math.min(100, pd.v), state: pd.state },
  });

  // Fuel drank this trip (estimate: the car has no fuel-level or fuel-rate reading).
  const t = inp.trip;
  cards.push({
    id: 'fuel', title: 'Fuel drank this trip', icon: 'drop', value: t ? round(t.fuelL, 2) : null, unit: 'L', badge: t ? 'estimate' : 'none',
    level: t ? 'info' : 'none', status: t ? (t.kmL ? `About ${round(t.kmL, 1)} km per litre` : 'Just started') : 'No trip yet',
    bar: null, why: 'Worked out from how hard the engine works. The car does not tell us its fuel level, so this is an estimate.',
    ts: t ? t.end : null, state: t ? 'live' : 'none',
  });

  // Trip adventure (all calculated from speed over time).
  const mins = t ? Math.max(0, (t.end - t.start) / 60000) : null;
  const stars = t && t.distanceKm >= 0.2 ? Math.max(0, Math.min(5, Math.round(t.eco / 20))) : null;
  cards.push({
    id: 'trip', title: 'Trip adventure', icon: 'map', value: t ? round(t.distanceKm, 1) : null, unit: 'km', badge: t ? 'estimate' : 'none',
    level: t ? 'info' : 'none', status: t ? `${Math.round(mins)} min · average ${round(t.avgSpeed) ?? 0} km/h` : 'No trip yet',
    bar: null, why: 'Distance is added up from the speed reading every second, so it is an estimate.', ts: t ? t.end : null, state: t ? 'live' : 'none',
    stars,
  });

  // Driving stars and badges (calculated). Never shaming.
  const badges = t && t.distanceKm >= 0.2 ? [
    { id: 'start', label: 'Smooth starts', won: t.hardAccel === 0 },
    { id: 'stop', label: 'Gentle stops', won: t.hardBrake === 0 },
    { id: 'steady', label: 'Steady speed', won: t.overspeedS === 0 },
  ] : [];
  cards.push({
    id: 'stars', title: 'Driving stars', icon: 'star', value: stars, unit: stars == null ? '' : 'of 5', badge: stars == null ? 'none' : 'estimate',
    level: stars == null ? 'none' : 'info', status: stars == null ? 'Drive a little to earn stars' : stars >= 4 ? 'Super smooth!' : 'Try again next trip',
    bar: null, why: 'Stars go up for gentle starts, gentle stops and steady speed. This is not a safety rating.',
    ts: t ? t.end : null, state: t ? 'live' : 'none', badges,
  });

  // Car worries: only a PENDING code or the warning light counts. Old stored codes do not.
  const h = inp.health;
  const worry = !!(h && ((h.pending && h.pending.length) || h.mil === true));
  cards.push({
    id: 'worry', title: 'Car worries', icon: 'chat', value: null, unit: '', badge: h ? 'measured' : 'none',
    level: !h ? 'none' : worry ? 'warn' : 'ok',
    status: !h ? 'Not checked yet' : worry ? `${name} wants a grown-up to check something` : 'Nothing new to check',
    bar: null, why: !h ? 'A grown-up can check with Read codes in Grown-up mode.' : worry ? 'The car noticed something new. It does not mean the car is broken.' : 'The car has no new messages.',
    ts: h ? h.ts : null, state: h ? 'live' : 'none',
  });

  // Mood (first match wins). Offline beats everything; worry beats comfort.
  const anyLive = ['0D', '0C', '05', '42', 'RV'].some((p) => get(p).state === 'live');
  let mood = 'happy';
  if (!online) mood = 'offline';
  else if (worry) mood = 'worried';
  else if (cl === 'warn') mood = 'warm';
  else if (cards.find((c) => c.id === 'volt').sleepy) mood = 'sleepy';
  else if (!anyLive) mood = 'waiting';
  else if (stars != null && stars >= L.excitedStars && t.distanceKm >= 1) mood = 'excited';
  return { mood, face: MOODS[mood].face, line: MOODS[mood].line(name), conn: connInfo(inp.conn), cards };
}

// ---------- Nexy, as inline SVG (no downloads). Faces change with mood. ----------
export function mascotSvg(face, label = 'Nexy the car') {
  const eyes = {
    happy: '<circle cx="78" cy="78" r="11" fill="#1d2b4f"/><circle cx="142" cy="78" r="11" fill="#1d2b4f"/><circle cx="82" cy="74" r="4" fill="#fff"/><circle cx="146" cy="74" r="4" fill="#fff"/>',
    excited: '<path d="M66 80 q12 -16 24 0" stroke="#1d2b4f" stroke-width="7" fill="none" stroke-linecap="round"/><path d="M130 80 q12 -16 24 0" stroke="#1d2b4f" stroke-width="7" fill="none" stroke-linecap="round"/>',
    warm: '<circle cx="78" cy="80" r="10" fill="#1d2b4f"/><circle cx="142" cy="80" r="10" fill="#1d2b4f"/><path d="M168 52 q6 10 0 16 q-6 -6 0 -16z" fill="#4aa3df"/>',
    sleepy: '<path d="M66 80 h24" stroke="#1d2b4f" stroke-width="7" stroke-linecap="round"/><path d="M130 80 h24" stroke="#1d2b4f" stroke-width="7" stroke-linecap="round"/><text x="168" y="50" font-size="22" font-family="sans-serif" fill="#1d2b4f">z</text>',
    worried: '<circle cx="78" cy="82" r="10" fill="#1d2b4f"/><circle cx="142" cy="82" r="10" fill="#1d2b4f"/><path d="M64 62 l26 8" stroke="#1d2b4f" stroke-width="6" stroke-linecap="round"/><path d="M156 62 l-26 8" stroke="#1d2b4f" stroke-width="6" stroke-linecap="round"/>',
    offline: '<path d="M70 72 l16 16 M86 72 l-16 16" stroke="#7a8599" stroke-width="6" stroke-linecap="round"/><path d="M134 72 l16 16 M150 72 l-16 16" stroke="#7a8599" stroke-width="6" stroke-linecap="round"/>',
  }[face] || '';
  const mouth = {
    happy: '<path d="M90 104 q20 18 40 0" stroke="#1d2b4f" stroke-width="6" fill="none" stroke-linecap="round"/>',
    excited: '<path d="M86 100 q24 30 48 0 z" fill="#1d2b4f"/>',
    warm: '<ellipse cx="110" cy="108" rx="10" ry="7" fill="#1d2b4f"/>',
    sleepy: '<path d="M98 108 h24" stroke="#1d2b4f" stroke-width="6" stroke-linecap="round"/>',
    worried: '<path d="M92 112 q18 -14 36 0" stroke="#1d2b4f" stroke-width="6" fill="none" stroke-linecap="round"/>',
    offline: '<path d="M98 108 h24" stroke="#7a8599" stroke-width="6" stroke-linecap="round"/>',
  }[face] || '';
  const body = face === 'offline' ? '#c9d1dc' : face === 'warm' ? '#ff9a6b' : '#3fa9f5';
  const roof = face === 'offline' ? '#dfe5ec' : face === 'warm' ? '#ffc2a3' : '#8fd0ff';
  return `<svg class="nexy f-${face}" viewBox="0 0 220 170" role="img" aria-label="${label}">
  <ellipse cx="110" cy="160" rx="86" ry="7" fill="#1d2b4f" opacity=".12"/>
  <g class="nexy-body">
    <path d="M44 60 q8 -34 40 -38 h52 q32 4 40 38 z" fill="${roof}"/>
    <rect x="18" y="56" width="184" height="82" rx="30" fill="${body}"/>
    <circle cx="36" cy="104" r="9" fill="#ffd84d"/><circle cx="184" cy="104" r="9" fill="#ffd84d"/>
    <rect x="52" y="56" width="116" height="66" rx="22" fill="#fff"/>
    ${eyes}${mouth}
    <circle cx="62" cy="104" r="7" fill="#ff8fa3" opacity=".6"/><circle cx="158" cy="104" r="7" fill="#ff8fa3" opacity=".6"/>
  </g>
  <circle cx="62" cy="140" r="18" fill="#1d2b4f"/><circle cx="62" cy="140" r="7" fill="#c9d1dc"/>
  <circle cx="158" cy="140" r="18" fill="#1d2b4f"/><circle cx="158" cy="140" r="7" fill="#c9d1dc"/>
</svg>`;
}

// Small icons for the cards (decorative: the card title says the same in words).
export const ICONS = {
  rocket: '<path d="M12 2c4 3 6 7 5 12l-2 3H9l-2-3C6 9 8 5 12 2z" fill="#3fa9f5"/><circle cx="12" cy="10" r="2.2" fill="#fff"/><path d="M9 17l-2 4 3-1M15 17l2 4-3-1" fill="#ff9a6b"/>',
  heart: '<path d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6-8 11-8 11z" fill="#ff6b6b"/><path d="M5 12h4l1.5-3 2 6 1.5-3H19" stroke="#fff" stroke-width="1.6" fill="none"/>',
  thermo: '<rect x="10" y="3" width="4" height="12" rx="2" fill="#ffb84d"/><circle cx="12" cy="17" r="4" fill="#ff6b6b"/>',
  battery: '<rect x="3" y="7" width="16" height="10" rx="2" fill="#4cc38a"/><rect x="19" y="10" width="2" height="4" fill="#4cc38a"/><path d="M11 8l-2 5h3l-1 3 3-5h-3l1-3z" fill="#fff"/>',
  muscle: '<rect x="3" y="11" width="18" height="3" rx="1.5" fill="#1d2b4f"/><rect x="4" y="7" width="3" height="11" rx="1" fill="#ffb84d"/><rect x="17" y="7" width="3" height="11" rx="1" fill="#ffb84d"/>',
  drop: '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z" fill="#3fa9f5"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" fill="#9fe0b8"/><path d="M9 4v14M15 6v14" stroke="#4cc38a" stroke-width="1.5"/>',
  star: '<path d="M12 2l3 6.5 7 .8-5.2 4.8 1.5 7L12 17.6 5.7 21l1.5-7L2 9.3l7-.8z" fill="#ffd84d"/>',
  chat: '<path d="M4 4h16v11H9l-5 4z" fill="#ffb84d"/><circle cx="9" cy="10" r="1.3" fill="#1d2b4f"/><circle cx="15" cy="10" r="1.3" fill="#1d2b4f"/>',
};

// The shape that goes with each level (for colour-blind readers; aria-hidden, the word is shown).
export function shapeSvg(lvl) {
  const s = LEVELS[lvl]?.shape || 'dash';
  const g = {
    circle: '<circle cx="8" cy="8" r="6"/>',
    triangle: '<path d="M8 2l6.5 12h-13z"/>',
    diamond: '<path d="M8 1l7 7-7 7-7-7z"/>',
    square: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/>',
    dash: '<rect x="2" y="7" width="12" height="2.5" rx="1"/>',
  }[s];
  return `<svg class="shape" viewBox="0 0 16 16" aria-hidden="true">${g}</svg>`;
}
