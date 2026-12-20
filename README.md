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
| 12 | Not started |

## Safety

- Only OBD services 01, 02, 03, 06, 07, 09 and 0A, plus adapter-only AT commands, are allowed (`js/safety.js`). Everything else is refused before it reaches Bluetooth.
- No clearing codes, no writes, no security access, no other modules (ABS, airbags, EPS, immobiliser).
- Don't use the app while driving.

## Labels

Every value is marked **Measured**, **Calculated (estimate)**, **Manufacturer-specific**, **Unsupported**, **Needs extra hardware** or **Unknown**. See `js/profile.js`.

## Limits (PWA)

- It can't log with the screen off: Chrome pauses the page. The app keeps the screen on while connected.
- Web Bluetooth needs Chrome on Android, Bluetooth and Location on, and Car Scanner fully closed.

## Assistant

Answers only from collected data, in four groups: **Confirmed faults** (stored codes), **Possible issues** (data points to it), **Unknown** (no data, or the car can't report it) and **Looks normal or measured**. Each point lists its evidence. Rules: charging voltage, resting voltage, coolant warm-up and overheating, MAF against a speed-density estimate (only above 1300 rpm with EGR closed), boost at high load, idle rail pressure, estimated economy and driving score. It never suggests clearing codes or changing ECU settings, and points safety items to a Tata service centre. Cloud AI (Claude, `claude-opus-5-5`) is off by default; when on, it gets the same findings list, never GPS.

## Tests

```
node tests/test.mjs
```
