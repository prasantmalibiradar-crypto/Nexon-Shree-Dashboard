import assert from 'node:assert/strict';
import { runAdapterTest } from '../js/adaptertest.js';
import { checkCommand } from '../js/safety.js';
// Fake ELM327 that replies like a CAN diesel ECU (spaces off, headers off).
const replies = {
  ATZ: 'ELM327 v2.2', ATE0: 'OK', ATL0: 'OK', ATS0: 'OK', ATH0: 'OK', ATAT1: 'OK', ATI: 'ELM327 v2.2', 'AT@1': 'OBDII to RS232 Interpreter',
  ATRV: '13.1V', ATSP0: 'OK', '0100': 'SEARCHING... 4100BE3EB811', ATDPN: 'A6',
  '0120': '4120A0018001', '0140': '4140CC000000', '010C': '410C1E3C', '010D': '410D00', '0105': '41057C', '0142': '41423390',
};
const sent = [];
const elm = { send: async (c) => { assert.ok(checkCommand(c).ok, 'unsafe ' + c); sent.push(c); return { text: replies[c] ?? 'NO DATA', raw: replies[c] ?? 'NO DATA', ms: 50 }; } };
const r = await runAdapterTest(elm, () => {});
console.log(r.protocol, '|', r.supportedPids.join(' '), '|', JSON.stringify(r.live), '| passed', r.passed);
assert.equal(r.passed, true);
assert.ok(r.protocol.includes('CAN 11-bit 500'));
assert.equal(r.live.RPM, '1935 rpm');
// Failure path: ECU silent
const r2 = await runAdapterTest({ send: async (c) => ({ text: c === '0100' ? 'UNABLE TO CONNECT' : (replies[c] || 'OK'), raw: '', ms: 1 }) }, () => {});
assert.equal(r2.passed, false); console.log('stop:', r2.stopReason);
