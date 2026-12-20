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

export const PROFILE_VERSION = 2;

// Mode 01 PIDs this car reported as supported (adapter test, 20 Dec 2026).
export const SUPPORTED_PIDS_MEASURED = '01 02 04 05 0B 0C 0D 0F 10 1C 1F 21 23 2C 30 31 33 41 42 49 4A 4D 4E 51 5A 5D 62 69 70 71 92'.split(' ');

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
  transmission: '6-speed manual', // gear knob photo 20 Dec 2026 (owner first said 5-speed)
  gears: 6,
  drive: 'FWD',
  tankLitres: 44, // confirmed by owner 19 Dec 2026
  obdPortLocation: 'Driver-side lower dash, inside the fuse box under a removable cover',
};

// Facts with their provenance. Shown on the Profile screen.
export const FACTS = [
  { key: 'Vehicle', value: 'Tata Nexon XZ, 1st gen, 2018 (India)', label: 'measured', source: 'Owner' },
  { key: 'Engine', value: '1.5 L Revotorq diesel, 4-cyl, 1497 cc, BS4', label: 'measured', source: 'Owner' },
  { key: 'Gearbox', value: '6-speed manual, FWD', label: 'measured', source: 'Gear knob photo, 20 Dec 2026' },
  { key: 'Fuel tank', value: '44 L', label: 'measured', source: 'Owner, from manual (19 Dec 2026)' },
  { key: 'Engine ECU address', value: '$33', label: 'measured', source: 'Car Scanner, 19 Dec 2026' },
  { key: 'OBD protocol', value: 'ISO 14230-4 KWP2000 fast init (K-line), ATDPN = A5. Not CAN. About 250 ms per request, so roughly 4 readings a second in total.', label: 'measured', source: 'Adapter test, 20 Dec 2026' },
  { key: 'Odometer', value: '190,881 km on 20 Dec 2026 (update it in Settings)', label: 'measured', source: 'Owner' },
  { key: 'VIN', value: 'Not shared; read via Mode 09 only if the ECU offers it', label: 'unknown', affects: 'Nothing in the dashboard. It stays on the phone if read.', source: '—' },
  { key: 'DPF', value: 'No DPF PIDs reported (7A–7C absent). Consistent with BS4 DOC-only. No DPF feature.', label: 'unsupported_vehicle', source: 'PID bitmap, 20 Dec 2026' },
  { key: 'Adapter', value: 'Vgate iCar Pro BLE 4.0 (ELM327 clone)', label: 'measured', source: 'Owner' },
  { key: 'Adapter BLE name', value: 'IOS-Vlink (BLE). Not "Android-Vlink", which is Bluetooth Classic.', label: 'measured', source: 'Phone scan, 19 Dec 2026' },
  { key: 'Adapter GATT', value: 'Service e7810a71-73ae-499d-8c15-faa9aef0c3f2, one characteristic bef8d6c9-… for notify and write. ELM327 v2.3.', label: 'measured', source: 'Adapter test, 20 Dec 2026' },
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
  { item: 'Fuel rail pressure', pid: '23', label: 'measured', note: 'PID 23 (gauge) supported; 22 and 59 are not' },
  { item: 'Commanded EGR', pid: '2C', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Control module voltage', pid: '42', label: 'measured', note: 'Seen in Car Scanner (13.2 V)' },
  { item: 'Engine fuel rate', pid: '5E', label: 'unsupported_vehicle', note: 'Not in the bitmap. Car Scanner calculated its figure. Fuel use must be estimated.' },
  { item: 'Distance with MIL on', pid: '21', label: 'measured', note: 'Seen in Car Scanner (194 km)' },
  { item: 'Warm-ups since codes cleared', pid: '30', label: 'measured', note: 'Seen in Car Scanner' },
  { item: 'Battery voltage at adapter (ATRV)', pid: null, label: 'measured', note: 'Adapter reading, not ECU' },

  // Unknown until the bitmap is read.
  { item: 'Barometric pressure', pid: '33', label: 'measured', note: 'Supported' },
  { item: 'Ambient air temperature', pid: '46', label: 'unsupported_vehicle', note: 'Not reported. Intake air temp (0F) is shown instead.' },
  { item: 'EGR commanded/actual (extended)', pid: '69', label: 'to_verify', note: 'PID 2D absent, but 69 is supported; decoded in Phase 5' },
  { item: 'Accelerator pedal position', pid: '49/4A/5A', label: 'measured', note: 'Pedal D, E and relative pedal supported' },
  { item: 'Fuel level', pid: '2F', label: 'unsupported_vehicle', note: 'Not reported. Fuel is estimated and corrected by your fill-up log.' },
  { item: 'Engine oil temperature', pid: '5C', label: 'unsupported_vehicle' },
  { item: 'Actual engine torque', pid: '62', label: 'measured', note: 'Supported (as % of reference; reference 63 is not reported)' },
  { item: 'Fuel injection timing', pid: '5D', label: 'measured', note: 'Supported' },
  { item: 'Boost pressure control / VGT control', pid: '70/71', label: 'to_verify', note: 'Supported; multi-field PIDs decoded in Phase 5' },
  { item: 'PID 92', pid: '92', label: 'unknown', note: 'Reported as supported; meaning not confirmed from a credible source, so not shown' },
  { item: 'Exhaust gas temperature (EGT)', pid: '78/79', label: 'extra_hardware', note: 'Not reported. Would need an aftermarket EGT probe.' },
  { item: 'DPF pressure/temperature', pid: '7A/7B/7C', label: 'unsupported_vehicle', note: 'Not reported. No DPF feature.' },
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
  { item: 'Instant and average km/L', pid: null, label: 'calculated', note: 'No fuel-rate PID, and the MAF under-reads (P1101). Estimate is rough until calibrated by fill-ups.' },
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
