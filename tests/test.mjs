import assert from 'node:assert/strict';
import { checkCommand } from '../js/safety.js';
import { decodeBitmap, decodeReading, parseMode01, decodeMonitorStatus } from '../js/pids.js';

let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('allowed reads', () => {
  for (const c of ['010C', '01 0C', '010C1', '0100', '03', '07', '0A', '0902', '0600', '020C00', 'ATZ', 'ATE0', 'ATRV', 'ATDPN', 'ATSP0', 'ATSH7DF', 'ATSH7E0', 'ATST64'])
    assert.equal(checkCommand(c).ok, true, c);
});
t('blocked writes and unsafe', () => {
  for (const c of ['04', '14', '1001', '1101', '2701', '2EF190AA', '2F0101', '3101', '3400', '3B01', '85', '22F190', '08', 'ATMA', 'ATPP0CSV00', 'AT@3X', 'ATWM', 'ATSH7E2', 'ATSH720', 'ATBRD45', 'ATCRA7E8', '', 'HELLO', '0101020304050607'])
    assert.equal(checkCommand(c).ok, false, c);
});
t('bitmap decode', () => {
  // BE 1F A8 13 -> standard example: 01,03,04,05,06,07,0C,0D,0E,0F,10,11,13,15,1C,1F,20
  assert.deepEqual(decodeBitmap('00', [0xBE, 0x1F, 0xA8, 0x13]),
    ['01','03','04','05','06','07','0C','0D','0E','0F','10','11','13','15','1C','1F','20']);
  assert.deepEqual(decodeBitmap('40', [0x40, 0, 0, 0]), ['42']);
});
t('rpm/speed/coolant/voltage', () => {
  assert.equal(decodeReading('0C', '41 0C 1E 3C\r\r>').value, 1935);
  assert.equal(decodeReading('0D', '410D60').value, 96);
  assert.equal(decodeReading('05', 'SEARCHING...\r41 05 7C').value, 84);
  assert.equal(decodeReading('42', '41 42 33 90').value, 13.2);
  assert.equal(decodeReading('10', '41 10 04 48').value, 10.96);
  assert.equal(decodeReading('5E', '41 5E 00 50').value, 4);
});
t('errors', () => {
  assert.equal(decodeReading('2F', 'NO DATA').ok, false);
  assert.equal(parseMode01('0C', '7E8 04 41 0C 1E 3C'.replace('7E8 04 ', '')).bytes[0], 0x1E);
  assert.equal(decodeReading('0C', '41 0C 1E').error, 'SHORT_REPLY');
});
t('monitor status diesel', () => {
  const m = decodeMonitorStatus([0x81, 0x0F, 0x00, 0x00]);
  assert.equal(m.milOn, true); assert.equal(m.dtcCount, 1); assert.equal(m.ignition, 'compression');
});
console.log(`${n} test groups passed`);
