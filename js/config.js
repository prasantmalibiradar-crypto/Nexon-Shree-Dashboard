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
