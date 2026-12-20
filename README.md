# Nexon-Shree-Dashboard

A **read-only** OBD2 dashboard for a 2018 Tata Nexon XZ 1.5 Revotorq diesel (BS4), running as a Progressive Web App in Chrome on Android. It talks to a Vgate iCar Pro BLE adapter (`IOS-Vlink`) over Web Bluetooth. No server: all readings, trips and settings stay on the phone.

## Status

| Phase | State |
|---|---|
| 1 Profile | Done: vehicle profile, capability labels, safe defaults, read-only guard, PID decoders |
| 2 Setup | Done: GitHub Pages hosting, install to home screen, offline cache |
| 3 Adapter test | Passed in the car, 20 Dec 2026 (K-line KWP2000 fast init) |
| 4–5 Protocol, live data | Passed in the car (2.6 requests/s, 0 errors) |
| 6 Storage | Done: IndexedDB, sessions, CSV, backup/restore |
| 7–8 Dashboard, trips, fuel | Done in simulation; waiting for a real drive |
| 9 Health | Passed in the car (MIL off, stored P1101) |
| 10 Assistant | Done: rule-based Ask tab (`js/assistant.js`), optional cloud AI with your own key |
| 11 Reports | Done: daily, weekly, monthly reports (`js/reports.js`), CSV, PDF via Save as PDF |
| 12 Reliability | Done: troubleshooting guide, diagnostic-only mode, reconnect test, PUC reminder, this README |

## Install and use

1. Open https://prasantmalibiradar-crypto.github.io/Nexon-Shree-Dashboard/ in Chrome on Android, then ⋮ → Install app.
2. Ignition ON, Car Scanner closed, Bluetooth and Location on. Live → **Connect and go live** → pick **IOS-Vlink**.
3. Tabs: Live, Trips (with Reports), Fuel, Health, Ask, Car (adapter test, safety guard, troubleshooting), Settings.

## Safety

- Only OBD services 01, 02, 03, 06, 07, 09 and 0A, plus adapter-only AT commands, are allowed (`js/safety.js`). Everything else is refused before it reaches Bluetooth. No Mode 22 PIDs (no documented read-only list for this ECU).
- No clearing codes, no writes, no security access, no other modules (ABS, airbags, EPS, immobiliser).
- Don't use the app while driving.

## Labels

Every value is marked **Measured**, **Calculated (estimate)**, **Manufacturer-specific**, **Unsupported**, **Needs extra hardware** or **Unknown**. See `js/profile.js`.

## What the car reports (measured 20 Dec 2026)

Protocol: ISO 14230-4 KWP2000 fast init (K-line), about 250 ms per request. Full list in `docs/pid-report-2026-12-20.md`.

| Group | Items |
|---|---|
| **Measured** (Mode 01) | RPM, speed, coolant, intake air temp, MAF, MAP, baro, fuel rail pressure, commanded EGR, engine load, pedal position, actual torque, ECU voltage, run time, distance with MIL on / since clear, warm-ups since clear, monitor status |
| **Measured** (other) | Stored and pending codes (03, 07), freeze frame (02), adapter voltage (ATRV), GPS position (phone) |
| **Calculated (estimate)** | Fuel rate, litres, ₹ and km/L (torque × rpm power model, calibrated from full-tank fill-ups), boost (MAP − baro), gear (learned from speed/rpm), eco score, expected MAF (speed-density) |
| **Unsupported by this ECU** | Fuel rate (5E), fuel level (2F), ambient temp (46), oil temp (5C), EGR error (2D), exhaust temp (78/79), DPF (7A–7C), reference torque (63), permanent codes (Mode 0A) |
| **Unknown** | Whether this BS4 car has a DPF; official boost and rail-pressure specs; battery capacity |

## Reliability

- Requests are serialized with a 60 ms gap, 2 s timeout and 2 retries; a PID that fails 3 times backs off to 60 s.
- If the adapter drops, the app reconnects on its own (after 1, 2, 4, 8, 15, 30 s), and a session that resumes within 5 minutes continues the same trip.
- Readings are buffered and written to IndexedDB every 5 s; raw data is pruned after the retention period (default 365 days). Backup/restore in Settings.
- **Diagnostic-only mode** (Settings): connects and lets you read codes, but never polls live data.
- PUC (emission certificate) reminder 30 days before it expires.
- Troubleshooting guide in the app: Car → Troubleshooting (fuse F15 Cluster/OBD 10 A, permissions, battery settings, adapter quirks).

## Limits (PWA)

- It can't log with the screen off: Chrome pauses the page. The app keeps the screen on while connected.
- Web Bluetooth needs Chrome on Android, Bluetooth and Location on, and Car Scanner fully closed.
- Fuel figures are estimates until two full-tank fill-ups (with trips between) are logged.

## Sample logs

`docs/sample-logs/`: `readings-idle-sample.csv` (the readings CSV format, using the idle values measured on 20 Dec 2026) and `weekly-report-sample.csv` (the report export, from sample trips). The real adapter and PID report is `docs/pid-report-2026-12-20.md`.

## Assistant

Answers only from collected data, in four groups: **Confirmed faults** (stored codes), **Possible issues** (data points to it), **Unknown** (no data, or the car can't report it) and **Looks normal or measured**. Each point lists its evidence. Rules: charging voltage, resting voltage, coolant warm-up and overheating, MAF against a speed-density estimate (only above 1300 rpm with EGR closed), boost at high load, idle rail pressure, estimated economy and driving score. It never suggests clearing codes or changing ECU settings, and points safety items to a Tata service centre. Cloud AI (Claude, `claude-opus-5-5`) is off by default; when on, it gets the same findings list, never GPS.

## Tests

```
for t in tests/*.mjs; do node $t; done   # db.test.mjs needs fake-indexeddb
```
