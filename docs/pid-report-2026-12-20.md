# PID report: Nexon XZ 1.5 diesel, 20 Dec 2026

Source: in-app adapter test, engine idling, 3:55 PM IST.

| Item | Result |
|---|---|
| Adapter | Vgate iCar Pro BLE "IOS-Vlink", ELM327 v2.3 |
| BLE | Service `e7810a71-73ae-499d-8c15-faa9aef0c3f2`, characteristic `bef8d6c9-9c21-4c9e-b632-bd58c1009f9f` (notify + write) |
| Protocol | **ATDPN A5: ISO 14230-4 KWP2000 fast init (K-line)**. First connect took 4.7 s (search). |
| Request time | ~250 ms per PID (K-line) |
| Battery (ATRV) | 13.0 V |

## Bitmaps

| Request | Reply | Supported |
|---|---|---|
| 0100 | 4100 D83B0013 | 01 02 04 05 0B 0C 0D 0F 10 1C 1F (20) |
| 0120 | 4120 A011A001 | 21 23 2C 30 31 33 (40) |
| 0140 | 4140 C0CC8049 | 41 42 49 4A 4D 4E 51 5A 5D (60) |
| 0160 | 4160 40818001 | 62 69 70 71 (80) |
| 0180 | 4180 00004000 | 92 |

## First live values

| PID | Raw | Value |
|---|---|---|
| 0C RPM | 410C0C60 | 792 rpm |
| 0D Speed | 410D00 | 0 km/h |
| 05 Coolant | 410555 | 45 °C |
| 42 Module voltage | 414237A2 | 14.24 V |

## Not reported by this ECU
Fuel rate (5E), fuel level (2F), ambient temp (46), oil temp (5C), EGR error (2D), EGT (78/79), DPF (7A–7C), reference torque (63).
