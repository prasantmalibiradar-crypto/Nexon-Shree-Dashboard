// Vehicle profile for Prasant's Nexon.
// Every fact carries a source so the app never presents a guess as a measurement.
//
// Labels used across the app:
//   measured     - read from this car (by Car Scanner so far, by this app from Phase 3)
//   calculated   - derived by this app from measured values (always shown as an estimate)
//   manufacturer - Tata/Bosch specific; only used with a credible source
//   unsupported_vehicle - the ECU does not report it
//   unsupported_scanner - the adapter cannot do it
//   extra_hardware      - would need a sensor the car does not have
//   unknown      - not verified yet; `affects` says what depends on it
//   to_verify    - expected, but must be confirmed from the car before use

export const LABELS = {
  measured: { text: 'Measured', short: 'MEAS' },
  calculated: { text: 'Calculated (estimate)', short: 'CALC' },
  manufacturer: { text: 'Manufacturer-specific', short: 'MFR' },
  unsupported_vehicle: { text: 'Unsupported by vehicle', short: 'N/A CAR' },
  unsupported_scanner: { text: 'Unsupported by scanner', short: 'N/A ADPT' },
  extra_hardware: { text: 'Needs extra hardware', short: 'HW' },
  unknown: { text: 'Unknown', short: '?' },
  to_verify: { text: 'Expected, to verify', short: 'VERIFY' },
};

export const PROFILE_VERSION = 1;

export const VEHICLE = {
  make: 'Tata',
  model: 'Nexon',
  trim: 'XZ',
  generation: '1st generation',
  year: 2018,
  market: 'India',
  emissions: 'BS4',
  engine: {
    name: '1.5 L Revotorq turbo-diesel',
    displacementCc: 1497,
    cylinders: 4,
    fuel: 'Diesel',
  },
  transmission: '5-speed manual',
  drive: 'FWD',
  tankLitres: 44, // confirmed by owner 19 Dec 2026
  obdPortLocation: 'Driver-side lower dash, inside the fuse box under a removable cover',
};

// Facts with their provenance. Shown on the Profile screen.
export const FACTS = [
  { key: 'Vehicle', value: 'Tata Nexon XZ, 1st gen, 2018 (India)', label: 'measured', source: 'Owner' },
  { key: 'Engine', value: '1.5 L Revotorq diesel, 4-cyl, 1497 cc, BS4', label: 'measured', source: 'Owner' },
  { key: 'Gearbox', value: '5-speed manual, FWD', label: 'measured', source: 'Owner' },
  { key: 'Fuel tank', value: '44 L', label: 'measured', source: 'Owner, from manual (19 Dec 2026)' },
  { key: 'Engine ECU address', value: '$33', label: 'measured', source: 'Car Scanner, 19 Dec 2026' },
  {
    key: 'OBD protocol',
    value: 'Unknown. Expected ISO 15765-4 CAN 11-bit 500k, but an ECU shown as $33 can also mean ISO 14230 KWP2000 (K-line).',
    label: 'unknown',
    affects: 'How fast the app may poll (K-line is several times slower) and the request header used.',
    source: 'Checked in Phase 4 with ATDPN',
  },
  { key: 'Odometer', value: '190,881 km on 20 Dec 2026 (update it in Settings)', label: 'measured', source: 'Owner' },
  { key: 'VIN', value: 'Not shared; read via Mode 09 only if the ECU offers it', label: 'unknown', affects: 'Nothing in the dashboard. It stays on the phone if read.', source: '—' },
  { key: 'DPF', value: 'Believed absent on BS4 (DOC only)', label: 'to_verify', affects: 'No DPF feature is built until PIDs 7A–7C are confirmed absent or present.', source: 'Phase 4 bitmap' },
  { key: 'Adapter', value: 'Vgate iCar Pro BLE 4.0 (ELM327 clone)', label: 'measured', source: 'Owner' },
  { key: 'Adapter BLE name', value: 'IOS-Vlink (BLE). Not "Android-Vlink", which is Bluetooth Classic.', label: 'measured', source: 'Phone scan, 19 Dec 2026' },
  { key: 'Adapter GATT UUIDs', value: 'Unknown. Candidates listed in config; the right one is picked in Phase 3.', label: 'unknown', affects: 'Whether the PWA can talk to the adapter at all.', source: 'Phase 3' },
  { key: 'Open fault at setup', value: 'P1101 active (MAF reading ~11 g/s vs ~22–25 g/s expected). Stored: P0101, P1258, P0380.', label: 'measured', source: 'Car Scanner, 19 Dec 2026' },
];

// What we expect to be able to show, before the app has read anything itself.
// `pid` is a Mode 01 PID (hex) where one applies.
export const CAPABILITIES = [
  // Seen as supported in Car Scanner on 19 Dec 2026. Still re-checked from the bitmap in Phase 4.
  { item: 'Engine RPM', pid: '0C', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Vehicle speed', pid: '0D', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Coolant temperature', pid: '05', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Intake air temperature', pid: '0F', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Calculated engine load', pid: '04', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Manifold pressure (MAP / boost)', pid: '0B', label: 'measured', note: 'Seen in Car Scanner. Boost = MAP − baro.' },
  { item: 'Mass air flow (MAF)', pid: '10', label: 'measured', note: 'Seen in Car Scanner. Currently under-reading (P1101).' },
  { item: 'Fuel rail pressure', pid: '23/59', label: 'measured', note: 'Seen in Car Scanner; exact PID confirmed in Phase 4' },
  { item: 'Commanded EGR', pid: '2C', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Control module voltage', pid: '42', label: 'measured', note: 'Seen in Car Scanner (13.2 V)' },
  { item: 'Engine fuel rate', pid: '5E', label: 'to_verify', note: 'Car Scanner showed fuel rate; it may have calculated it. Bitmap decides.' },
  { item: 'Distance with MIL on', pid: '21', label: 'measured', note: 'Seen in Car Scanner (194 km)' },
  { item: 'Warm-ups since codes cleared', pid: '30', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Battery voltage at adapter (ATRV)', pid: null, label: 'measured', note: 'Adapter reading, not ECU' },

  // Unknown until the bitmap is read.
  { item: 'Barometric pressure', pid: '33', label: 'unknown', note: 'Freeze frame showed baro 93 kPa, so likely supported', affects: 'Boost calculation' },
  { item: 'Ambient air temperature', pid: '46', label: 'unknown', affects: 'Ambient display only' },
  { item: 'EGR error', pid: '2D', label: 'unknown', affects: 'EGR health hint' },
  { item: 'Accelerator pedal position', pid: '49/4A/11', label: 'unknown', note: 'Freeze frame had pedal, so one of these exists', affects: 'Hard-acceleration detection, eco score' },
  { item: 'Fuel level', pid: '2F', label: 'unknown', note: 'Often missing on Indian cars', affects: 'If missing, fuel is estimated from fuel rate/MAF and corrected by the fill-up log' },
  { item: 'Engine oil temperature', pid: '5C', label: 'unknown', affects: 'Oil temp gauge' },
  { item: 'Actual/reference torque', pid: '62/63', label: 'unknown', affects: 'Torque display' },
  { item: 'Exhaust gas temperature (EGT)', pid: '78/79', label: 'unknown', note: 'Probably not reported on BS4', affects: 'If missing it needs an aftermarket EGT probe' },
  { item: 'DPF pressure/temperature', pid: '7A/7B/7C', label: 'to_verify', note: 'Believed absent (DOC only). No DPF feature until confirmed.' },
  { item: 'VIN / CalID / CVN', pid: 'Mode 09', label: 'unknown', affects: 'Profile only' },

  // Health
  { item: 'Stored DTCs', pid: 'Mode 03', label: 'measured', note: 'Read in Car Scanner' },
  { item: 'Pending DTCs', pid: 'Mode 07', label: 'to_verify' },
  { item: 'Permanent DTCs', pid: 'Mode 0A', label: 'unknown', note: 'Older ECUs often answer NO DATA', affects: 'Permanent-code list' },
  { item: 'Freeze frame', pid: 'Mode 02', label: 'measured', note: 'Read in Car Scanner (P1101 frame)' },
  { item: 'Readiness monitors', pid: '01', label: 'to_verify' },
  { item: 'On-board test results', pid: 'Mode 06', label: 'measured', note: 'Works; MIDs $31 and $85 are manufacturer-specific and shown raw only' },

  // Calculated by the app.
  { item: 'Boost (gauge)', pid: null, label: 'calculated', note: 'MAP − baro' },
  { item: 'Instant and average km/L', pid: null, label: 'calculated', note: 'From fuel rate (5E) or MAF with a diesel air-fuel model; shown as estimated' },
  { item: 'Fuel used, ₹ per km/trip/month, range', pid: null, label: 'calculated', note: 'Corrected by the fill-up log' },
  { item: 'Estimated gear', pid: null, label: 'calculated', note: 'From RPM/speed ratio; learned from your driving' },
  { item: 'Eco score, hard accel/brake, idle time', pid: null, label: 'calculated' },

  // Dropped.
  { item: 'Ignition timing, spark misfire, lambda, petrol fuel trims', pid: '0E/14+/06–09', label: 'unsupported_vehicle', note: 'Petrol-only items; not used on a diesel' },
  { item: 'Tata Mode 22 PIDs', pid: 'Mode 22', label: 'manufacturer', note: 'None used: no credible public source found. The app will not guess.' },
];

export function labelInfo(label) {
  return LABELS[label] || LABELS.unknown;
}
