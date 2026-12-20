// Live share: while the owner is connected in the car, a small summary is sent every few
// seconds to the owner's own Firebase Realtime Database (free plan). Anyone with the share
// link can watch it on watch.html, from any city, with no app or login.
// Privacy: the summary is encrypted in the browser (AES-GCM). The key is only in the link's
// #fragment, which browsers never send to a server, so Firebase stores only scrambled text.
// Read-only: nothing here talks to the car; it only reads values the app already has.

const B64 = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)),
};

export function newShareIds() {
  const rnd = (n) => B64.enc(crypto.getRandomValues(new Uint8Array(n)));
  return { id: rnd(18), key: rnd(32) };   // 24-char id, 256-bit key
}

// Accepts https://<name>.firebaseio.com or https://<name>.<region>.firebasedatabase.app
export function cleanDbUrl(u) {
  const m = String(u || '').trim().match(/^https:\/\/([a-z0-9-]+(\.[a-z0-9-]+)?\.(firebaseio\.com|firebasedatabase\.app))\/?$/i);
  return m ? 'https://' + m[1].toLowerCase() : null;
}

async function aesKey(key, use) {
  return crypto.subtle.importKey('raw', B64.dec(key), 'AES-GCM', false, [use]);
}

export async function seal(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(key, 'encrypt'), new TextEncoder().encode(JSON.stringify(obj)));
  return B64.enc(iv) + '.' + B64.enc(ct);
}

export async function open(v, key) {
  const [iv, ct] = String(v).split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: B64.dec(iv) }, await aesKey(key, 'decrypt'), B64.dec(ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

export function shareLink(base, db, id, key) {
  return `${base}watch.html?db=${encodeURIComponent(db.replace(/^https:\/\//, ''))}#${id}.${key}`;
}

const r1 = (v, d = 0) => (v == null || !isFinite(v) ? null : Number(v.toFixed(d)));

// The summary viewers see. Only these fields leave the phone.
export function snapshot({ latest, tracker, health, conn, name }) {
  // Only fresh readings (under 30 s old) are shared, so viewers never see an old value as live.
  const now = Date.now();
  const val = (p) => (latest?.[p]?.ok && now - latest[p].ts < 30000 ? latest[p].value : null);
  const age = (p) => (latest?.[p]?.ok ? latest[p].ts : null);
  const g = tracker?.t?.gps || [];
  const last = g[g.length - 1];
  const t = tracker?.t;
  return {
    ts: Date.now(), name: name || '', conn,
    speed: r1(val('0D')), rpm: r1(val('0C')), coolant: r1(val('05')),
    volt: r1(val('42') ?? val('RV'), 1), load: r1(val('04')),
    readAt: Math.max(age('0D') || 0, age('0C') || 0) || null,
    pos: last ? { lat: last[0], lng: last[1], ts: last[2] } : null,
    trip: t ? { km: r1(t.distanceKm, 1), min: Math.round((t.end - t.start) / 60000), fuelL: r1(t.fuelL, 2) } : null,
    worry: !!(health && ((health.pending && health.pending.length) || health.mil === true)),
  };
}

export async function publish(db, id, key, snap, fetchFn = fetch) {
  const body = JSON.stringify({ v: await seal(snap, key), t: { '.sv': 'timestamp' } });
  const r = await fetchFn(`${db}/live/${id}.json`, { method: 'PUT', body, headers: { 'Content-Type': 'application/json' } });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Firebase refused the write. Check the database rules (Settings > Live share has them).' : `Firebase answered ${r.status}`);
}

export async function unpublish(db, id, fetchFn = fetch) {
  await fetchFn(`${db}/live/${id}.json`, { method: 'DELETE' }).catch(() => {});
}

export const RULES = `{
  "rules": {
    ".read": false,
    ".write": false,
    "live": {
      "$id": {
        ".read": "$id.length >= 22",
        ".write": "$id.length >= 22",
        ".validate": "newData.child('v').isString() && newData.child('v').val().length < 4000"
      }
    }
  }
}`;
