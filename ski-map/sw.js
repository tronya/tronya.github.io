// Ski Map service worker: keeps the app shell and resort data so the app opens offline
// (the satellite map itself needs a connection). Network first, cache as fallback.
const CACHE = 'ski-map-v7';
const SHELL = [
  './', './index.html', './app.js', './route.js', './lifts3d.js', './winter.js', './day.js', './models/spruce.glb', './style.css', './manifest.webmanifest',
  './pistes.geojson', './resorts/drahobrat.geojson', './resorts/goro.geojson',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Only this site's own files (and /config.js with the public map token). Mapbox and weather go straight to the network.
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (!url.pathname.startsWith('/ski-map/') && url.pathname !== '/config.js') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: url.pathname.endsWith('/') }).then((r) => r || Response.error())),
  );
});
