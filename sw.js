// Offline cache so the app opens in one tap with no signal. Bump VERSION on every release.
const VERSION = 'nexon-v21';
const FILES = ['./', './index.html', './css/app.css', './js/app.js', './js/config.js', './js/pids.js', './js/profile.js', './js/safety.js', './js/ble.js', './js/adaptertest.js', './js/poller.js', './js/db.js', './js/analytics.js', './js/health.js', './js/assistant.js', './js/reports.js', './js/kids.js', './js/cluster.js', './js/share.js', './js/watch.js', './watch.html', './js/i18n.js', './js/i18n-kn.js', './js/kn.js', './kn/', './kn/index.html', './kn/watch.html', './kn/manifest.webmanifest', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));
// Network first, so updates arrive when online; cache when offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // no-cache: always ask the server whether a file changed, so a new release shows on the next open.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => {
    const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match(new URL(e.request.url).pathname.includes('/kn/') ? './kn/index.html' : './index.html'))));
});
