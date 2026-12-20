// Phase 3 adapter test (+ first protocol and live check). Read-only commands only.
import { decodeBitmap, decodeReading, BITMAP_PIDS } from './pids.js';

export const PROTOCOLS = {
  '1': 'SAE J1850 PWM', '2': 'SAE J1850 VPW', '3': 'ISO 9141-2 (K-line)',
  '4': 'ISO 14230-4 KWP2000, 5-baud init (K-line)', '5': 'ISO 14230-4 KWP2000, fast init (K-line)',
  '6': 'ISO 15765-4 CAN 11-bit 500 kbps', '7': 'ISO 15765-4 CAN 29-bit 500 kbps',
  '8': 'ISO 15765-4 CAN 11-bit 250 kbps', '9': 'ISO 15765-4 CAN 29-bit 250 kbps', 'A': 'SAE J1939 CAN',
};

const hexBytes = (s) => (s.replace(/[^0-9A-F]/gi, '').match(/../g) || []).map((h) => parseInt(h, 16));

// Runs the steps in order; calls onStep(result) after each. Stops early if the adapter itself fails.
export async function runAdapterTest(elm, onStep) {
  const report = { startedAt: new Date().toISOString(), steps: [], protocol: null, supportedPids: [], live: {}, adapter: {} };
  const step = async (name, cmd, check, timeout) => {
    let r, ok = false, value = '', error = '';
    try {
      r = await elm.send(cmd, timeout);
      const c = check(r.text);
      ok = c.ok; value = c.value ?? r.text; error = c.ok ? '' : (c.error || 'unexpected reply');
    } catch (e) { error = e.message; }
    const s = { name, cmd, ok, value, error, raw: r?.text ?? '', ms: r?.ms ?? null, ts: Date.now() };
    report.steps.push(s); onStep(s);
    return s;
  };
  const okReply = (t) => ({ ok: /OK/.test(t), value: t });

  // 1. Adapter
  const z = await step('Adapter reset', 'ATZ', (t) => ({ ok: /ELM|V\d/i.test(t), value: t }), 5000);
  if (!z.ok) return finish(report, 'The adapter did not answer ATZ. Live data cannot work until it does.');
  for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1']) await step(`Setup ${c}`, c, okReply);
  const i = await step('Adapter version', 'ATI', (t) => ({ ok: t.length > 0, value: t }));
  report.adapter.version = i.value;
  const d = await step('Adapter description', 'AT@1', (t) => ({ ok: true, value: t }));
  report.adapter.description = d.value;
  const v = await step('Battery voltage (ATRV)', 'ATRV', (t) => {
    const m = t.match(/(\d+(\.\d+)?)\s*V/i);
    return m ? { ok: true, value: `${m[1]} V` } : { ok: false, error: 'no voltage in reply' };
  });
  report.adapter.voltage = v.value;

  // 2. Protocol
  await step('Auto protocol', 'ATSP0', okReply);
  const b0 = await step('Talk to ECU (PIDs 01–20)', '0100', (t) => {
    if (/UNABLE TO CONNECT|NO DATA|ERROR|STOPPED/i.test(t)) return { ok: false, error: t };
    return { ok: /41\s*00/i.test(t.replace(/\s/g, '')) || /4100/.test(t.replace(/\s/g, '')), value: t };
  }, 15000);
  if (!b0.ok) return finish(report, 'The adapter works but the car\u2019s ECU did not answer. Is the ignition ON?');
  const dpn = await step('Protocol number', 'ATDPN', (t) => {
    const n = t.replace(/^A/i, '').trim().slice(0, 1).toUpperCase();
    return PROTOCOLS[n] ? { ok: true, value: `${t} = ${PROTOCOLS[n]}` } : { ok: false, error: 'unknown protocol' };
  });
  report.protocol = dpn.value;

  // 3. Supported PIDs (bitmaps). Stop when the "next range" bit is not set.
  let base = '00', text = b0.raw;
  for (let k = 0; k < BITMAP_PIDS.length; k++) {
    if (k > 0) {
      const s = await step(`PIDs ${base}–${(parseInt(base, 16) + 0x20).toString(16).toUpperCase()}`, '01' + base, (t) => ({ ok: !/NO DATA|ERROR/i.test(t), value: t }), 4000);
      if (!s.ok) break;
      text = s.raw;
    }
    const flat = text.replace(/\s/g, '').toUpperCase();
    const at = flat.indexOf('41' + base);
    if (at < 0) break;
    const bytes = hexBytes(flat.slice(at + 4, at + 12));
    const pids = decodeBitmap(base, bytes);
    report.supportedPids.push(...pids.filter((p) => !BITMAP_PIDS.includes(p)));
    const next = (parseInt(base, 16) + 0x20).toString(16).toUpperCase().padStart(2, '0');
    if (!pids.includes(next)) break;
    base = next;
  }
  onStep({ name: 'Supported PIDs', ok: report.supportedPids.length > 0, value: report.supportedPids.join(' '), cmd: '', ts: Date.now() });

  // 4. One live read of the four must-have values.
  for (const [pid, label] of [['0C', 'RPM'], ['0D', 'Speed'], ['05', 'Coolant'], ['42', 'Module voltage']]) {
    const s = await step(`Live ${label}`, '01' + pid, (t) => {
      const r = decodeReading(pid, t);
      return r.ok ? { ok: true, value: `${round(r.value)} ${r.unit}` } : { ok: false, error: r.error };
    }, 3000);
    report.live[label] = s.ok ? s.value : `failed: ${s.error}`;
  }
  return finish(report, null);
}

function finish(report, stopReason) {
  report.finishedAt = new Date().toISOString();
  report.stopReason = stopReason;
  report.passed = !stopReason && report.steps.filter((s) => s.cmd.startsWith('01') && s.name.startsWith('Live')).every((s) => s.ok);
  return report;
}
const round = (x) => (Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 100) / 100);
