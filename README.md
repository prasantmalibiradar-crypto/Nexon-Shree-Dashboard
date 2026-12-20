# Nexon-Shree-Dashboard

A **read-only** OBD2 dashboard for a 2018 Tata Nexon XZ 1.5 Revotorq diesel (BS4), running as a Progressive Web App in Chrome on Android. It talks to a Vgate iCar Pro BLE adapter (`IOS-Vlink`) over Web Bluetooth. No server: all readings, trips and settings stay on the phone.

## Status

| Phase | State |
|---|---|
| 1 Profile | Done: vehicle profile, capability labels, safe defaults, read-only guard, PID decoders |
| 2 Setup | In progress: GitHub Pages hosting, install to home screen, offline cache |
| 3 Adapter test | Next: needs the phone in the car |
| 4–12 | Not started |

## Safety

- Only OBD services 01, 02, 03, 06, 07, 09 and 0A, plus adapter-only AT commands, are allowed (`js/safety.js`). Everything else is refused before it reaches Bluetooth.
- No clearing codes, no writes, no security access, no other modules (ABS, airbags, EPS, immobiliser).
- Don't use the app while driving.

## Labels

Every value is marked **Measured**, **Calculated (estimate)**, **Manufacturer-specific**, **Unsupported**, **Needs extra hardware** or **Unknown**. See `js/profile.js`.

## Limits (PWA)

- It can't log with the screen off: Chrome pauses the page. The app keeps the screen on while connected.
- Web Bluetooth needs Chrome on Android, Bluetooth and Location on, and Car Scanner fully closed.

## Tests

```
node tests/test.mjs
```
