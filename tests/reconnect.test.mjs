import assert from 'node:assert/strict';
import { Elm, Log } from '../js/ble.js';
import { POLLING } from '../js/config.js';
POLLING.reconnectBackoffMs = [10, 20, 40, 80];
const log = new Log();
const elm = new Elm(log);
let tries = 0;
elm.connect = async () => { tries++; if (tries < 3) throw new Error('GATT unavailable'); elm.setState('connected'); };
const states = []; elm.onState = (s) => states.push(s);
elm.handleDrop();
assert.equal(elm.state, 'disconnected');
assert.equal(await elm.reconnect(), true);
assert.equal(tries, 3); assert.equal(elm.state, 'connected');
// Gives up after the backoff list.
tries = -100; elm.handleDrop();
assert.equal(await elm.reconnect(), false);
// Abort stops early.
const ac = new AbortController(); ac.abort();
assert.equal(await elm.reconnect(ac.signal), false);
console.log('states', states.join(' > '));
console.log(log.items.filter((e) => /Reconnect/.test(e.text)).slice(0, 3).map((e) => e.text).join(' | '));
console.log('reconnect ok');
