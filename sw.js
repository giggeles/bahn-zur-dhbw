// Hält die App offline startbar. Erst Netz, sonst Zwischenspeicher. Bahndaten werden nie zwischengespeichert.
const LAGER = 'bahn-dhbw-1';
const DATEIEN = ['./', 'stil.css', 'app.js', 'logik.js', 'efa.js', 'stundenplan.json', 'manifest.webmanifest',
  'schrift/source-sans-3-latin-wght-normal.woff2'];
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(LAGER).then((c) => c.addAll(DATEIEN))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== LAGER).map((n) => caches.delete(n))))));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((a) => {
    if (a.ok) { const kopie = a.clone(); caches.open(LAGER).then((c) => c.put(e.request, kopie)); }
    return a;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
