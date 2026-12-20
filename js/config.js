// Safe default configuration. Settings the owner edits are saved on the phone.
// Phase 6 moves this to IndexedDB with schema versions; the key below stays readable.

export const SETTINGS_KEY = 'nexon.settings.v1';

export const DEFAULT_SETTINGS = {
  schema: 1,
  odometerKm: 190881,        // owner, 20 Dec 2026
  dieselPricePerL: 100,      // ₹
  tankLitres: 44,            // confirmed from manual
  units: { distance: 'km', economy: 'km/L', temp: '°C', pressure: 'kPa' },
  pressureUnit: 'kPa',       // 'kPa' or 'bar'
  retentionDays: 365,        // raw telemetry; trips and fill-ups kept until deleted
  gpsTrips: true,
  keepScreenOn: true,        // a PWA cannot log with the screen off
  diagnosticOnly: false,     // true = connect, read codes and bitmap only, no live polling
  overspeedKmh: 100,
  fuelFactor: 1,             // learned from full-tank fill-ups
  cloudAi: { enabled: false, apiKey: '' },
  pucValidUntil: '2026-01-27', // from the PUC certificate photo (20 Dec 2026); edit in Settings
  share: { db: '', on: false, id: '', key: '', name: '' }, // live share link (Firebase, owner's own)
  kids: { mode: 'grownup', childName: '', ageGroup: '6-8', mascotName: 'Nexy', sound: false, gate: true, pin: '' },
};

// Kids mode limits for THIS car (2018 Nexon 1.5 Revotorq diesel, Vgate adapter).
// They decide Nexy's mood and each card's colour. They are not universal: another car,
// engine or adapter needs its own numbers. Sources are noted; 'assumed' means a
// common diesel range, not a Tata figure. Change them here, never in the mascot code.
export const KID_LIMITS = {
  // Coolant °C. Owner saw 84 °C warm (freeze frame). Diesel thermostats open ~80–90 °C.
  coolant: { cold: 60, warm: 100, hot: 108 },          // assumed: Tata's own limit unknown
  // Engine speed rpm. Idle ~800 (measured 20 Dec). 3500 = the app's high-rpm rule.
  rpm: { calm: 2200, busy: 3500 },
  // Voltage V, from PID 42 (ECU) or the adapter's ATRV if 42 is missing.
  voltRunning: { low: 13.2, high: 14.8 },              // measured 14.2 V at idle (20 Dec)
  voltEngineOff: { low: 12.2 },                        // assumed: healthy 12 V lead-acid at rest
  engineOnRpm: 400,                                    // above this the engine counts as running
  // Speed km/h. 'fast' uses Settings > Overspeed warning (default 100).
  speed: { slow: 30 },
  // Engine load / pedal %, for the work words.
  work: { light: 35, heavy: 70 },
  // Stars from the trip eco score (0–100): stars = round(score / 20).
  excitedStars: 4,                                     // Nexy cheers from 4 stars and 1 km
  // A card goes "old" (faded, with its time) after this long without a fresh reading.
  staleAfterMs: 10000,
};

// Adapter. The BLE name was seen on the phone; the GATT UUIDs are candidates only.
// Phase 3 discovers which service the adapter really exposes.
export const ADAPTER = {
  bleName: 'IOS-Vlink',
  bleNamePrefixes: ['IOS-Vlink', 'Vlink', 'vLink', 'OBD'],
  candidateServices: [
    // Commonly reported for Vgate BLE adapters; to verify on this unit.
    { service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', notifyWrite: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' },
    // Common for other ELM327 BLE clones.
    { service: '0000fff0-0000-1000-8000-00805f9b34fb', notify: '0000fff1-0000-1000-8000-00805f9b34fb', write: '0000fff2-0000-1000-8000-00805f9b34fb' },
    { service: '0000ffe0-0000-1000-8000-00805f9b34fb', notifyWrite: '0000ffe1-0000-1000-8000-00805f9b34fb' },
    { service: '000018f0-0000-1000-8000-00805f9b34fb', notify: '00002af0-0000-1000-8000-00805f9b34fb', write: '00002af1-0000-1000-8000-00805f9b34fb' },
  ],
  initSequence: ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0', 'ATDPN', 'ATRV'],
};

// Polling limits. Deliberately slow so the ECU is never flooded.
export const POLLING = {
  commandTimeoutMs: 2000,
  retries: 2,
  minGapMs: 60,                  // gap after each reply (K-line P3 minimum is 55 ms)
  minGapMsKline: 300,            // K-line is slower; used if ATDPN reports protocol 3/4/5
  intervalsMs: { fast: 1000, medium: 3000, slow: 15000, once: Infinity },
  engineOffFactor: 5,            // everything 5x slower when RPM = 0
  staleAfterMs: 5000,            // a value older than this is shown as Stale
  reconnectBackoffMs: [1000, 2000, 4000, 8000, 15000, 30000],
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const s = { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(raw) };
    if (s.odometerKm == null) s.odometerKm = DEFAULT_SETTINGS.odometerKm;
    return s;
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}
