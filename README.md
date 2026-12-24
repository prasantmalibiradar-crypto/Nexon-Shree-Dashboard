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

## Kids mode (Nexy the Car Buddy)

A **Kids mode / Grown-up mode** button sits at the top right. Kids mode is a second view of the **same live readings**. It does not keep its own data and never makes up a value. Grown-up mode is the full app, unchanged.

- **Cards:** Zoom meter (speed), Engine heartbeat (RPM), Engine temperature (coolant), Energy power (PID 42 voltage, or the adapter's own reading if 42 is missing), Work meter and Go pedal (load and pedal), Fuel drank this trip, Trip adventure, Driving stars, Car worries and Fun facts.
- **Each card shows:**
  - the real number and unit;
  - a badge: *Measured*, *Estimate* or *Not on this car*;
  - a status written as a word, with a shape beside it (circle good, triangle take care, diamond grown-up check), so colour is never the only signal;
  - a **Why?** button;
  - **Last updated** time. After 10 s without a fresh reading the card fades and says *Old reading*.
- **Estimates:** fuel used, trip distance and stars are all estimates. The car does not report its fuel level, so there is no tank picture.
- **Car worries:** only a *pending* code or the warning light makes Nexy worried. Old stored codes (such as P1101) stay in Grown-up mode > Health. The child sees only "Nexy wants a grown-up to check something".
- **Nexy's moods:** offline (adapter not connected), worried, warm (coolant at or above the hot limit), sleepy (low voltage), waking up, excited (4+ stars after 1 km) and happy.
- **Parent PIN:** on by default. Entering Kids mode the first time asks for a 4-digit PIN, and leaving Kids mode needs it. If the PIN is forgotten, the odometer value saved in Settings also works. You can turn the PIN off in Settings > Kids mode.
- **Kids settings** (saved on the phone only):
  - child's name
  - age group (9 to 12 also shows the real sensor names)
  - mascot name
  - a soft chime when a star is earned, played only when the car is stopped (off by default)
- **Motion:** Nexy bobs slowly. Motion stops when the phone asks for reduced motion and when the app is in the background.

### Kids limits (js/config.js, `KID_LIMITS`)

These numbers are for this car (2018 Nexon 1.5 diesel with this adapter). They are not universal.

| Limit | Value | Source |
|---|---|---|
| Coolant cold / warm / hot | 60 / 100 / 108 °C | Assumed from common diesel ranges. Tata's own limit is unknown. This car read 84 °C warm. |
| RPM calm / busy | 2200 / 3500 | Idle measured at 799 rpm. 3500 is the app's high-rpm rule. |
| Voltage, engine running | 13.2 to 14.8 V | 14.2 V measured at idle on 20 Dec |
| Voltage, engine off | below 12.2 V is sleepy | Assumed from a healthy 12 V lead-acid battery |
| Speed | under 30 km/h is slow; the Settings overspeed value (100) is too fast | Owner setting |
| Work words | light < 35 %, heavy ≥ 70 % | Display choice |
| Old reading | after 10 s | Display choice |

To change a limit, edit `KID_LIMITS`. Don't put numbers in the mascot code. The unit tests (`tests/kids.test.mjs`) check that a different limit changes the mood.

### Adding a Kids card

1. In `js/kids.js`, `buildKids()`, push a card: `{ id, title, icon, value, unit, badge: 'measured'|'estimate'|'na'|'none', level: 'ok'|'attn'|'warn'|'info'|'none', status, bar, why, ts, state }`. Read the value with `get('<PID>')`, and use `naCard()` when `sup('<PID>')` is false.
2. Add an icon to `ICONS` if needed, and a technical name to `TECH` in `js/app.js` (shown for ages 9 to 12).
3. Add a test in `tests/kids.test.mjs`.

The screen picks up the new card on its own.

## Live share link

Settings > **Live share link** lets family watch the car live from any city on `watch.html`, with no app or login. While you're connected, your phone sends a small summary to **your own** Firebase Realtime Database (free plan): every 5 seconds while connected, and every 30 seconds when not.

- **What's sent:** speed, RPM, coolant, voltage, load, this trip's distance, time and fuel (estimates), the last GPS point, and whether there is a new pending code or the warning light is on. Only readings under 30 seconds old are sent.
- **Privacy:** the summary is encrypted in the browser (AES-GCM, 256-bit). The key lives only in the link's `#fragment`, which browsers never send to a server, so Firebase stores only ciphertext. Anyone who has the link can watch, so keep it private. **New link** makes the old one stop working.
- **Database rules:** Settings shows them, and `js/share.js` holds them in `RULES`. Only `/live/<24-character id>` can be read or written, and nothing can be listed.
- **Limits:**
  - Sharing works only while the app is open and connected. Android pauses it in the background.
  - Anyone holding the link could also overwrite the summary, but without the key they can't make it readable.
- **Driver notice:** tell anyone driving that sharing is on.

## Kannada version (ಕನ್ನಡ)

A separate Kannada page lives at `kn/` (…/Nexon-Shree-Dashboard/kn/). It is the same app with the same data on the phone; only the words change. Names stay in English (Shree's Board, Nexon, Tata, Nexy, Car Scanner, Google Maps, PID and fault codes, units). The header has a ಕನ್ನಡ / English button to switch.

- `js/i18n.js` translates whatever the app shows, so app code stays English-only. Numbers are matched as `#` and put back; a translation can reorder them with `{1}`, `{2}`.
- `js/i18n-kn.js` is the dictionary. Add a line `["English with # for numbers", "Kannada"]` for any text that still shows in English.
- `kn/index.html` and `kn/watch.html` are generated: after changing `index.html` or `watch.html`, run `node tools/make-lang-pages.mjs`. `tests/i18n.test.mjs` fails if they are out of date.
- Ask understands questions typed in Kannada (keywords in `js/assistant.js`), with the same read-only and safety answers.
- A live share link made from the Kannada page opens the Kannada watch page.

## Car-style dashboard (Live screen)

The top of the Live screen looks like the car's own instrument panel: a rev counter and a speedometer with needles, an engine-temperature gauge and a battery gauge inside the dials, the estimated gear, this trip, instant km/L and the saved odometer. Code: `js/cluster.js` (tested in `tests/cluster.test.mjs`).

- Needles move only for real readings. With no reading they rest at zero; old readings are grey.
- Warning lamps light only from data the car sends: check-engine (from the last code read), pending code, battery/charging, engine hot, engine cold, over speed (Settings). Fuel level, doors, seat belts, ABS and airbag lamps are not shown, because the car does not send them over OBD.
- Dial ranges (0–5000 rpm, 0–180 km/h) are display ranges, not Tata figures. The red zones use `KID_LIMITS` in `js/config.js`.
