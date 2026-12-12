// CashCount Service Worker — Offline-Cache der App-Shell.
// WICHTIG: Bei jeder Änderung an ausgelieferten Dateien CACHE_VERSION erhöhen
// und neue Dateien in APP_SHELL ergänzen (siehe CLAUDE.md).

const CACHE_VERSION = 'cashcount-v22';
const APP_SHELL = [
  './',
  './index.html',
  './kategorien.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/config.js',
  './js/money.js',
  './js/coicop.js',
  './js/db.js',
  './js/exporter.js',
  './js/sync.js',
  './js/places.js',
  './js/tags.js',
  './js/version.js',
  './js/catconfig.js',
  './js/app.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Navigationen: network-first (frische index.html), offline Cache-Fallback.
// Statische Dateien: cache-first (App ist offline-first).
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(event.request, { ignoreSearch: true })
        .then((c) => c || caches.match('./index.html')))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
