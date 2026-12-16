// Ski Map service worker: keeps the app shell, resort data and Mapbox GL JS so the app opens fast and offline
// (the satellite map itself needs a connection).
// - This site's files: answer from the cache at once and refresh it in the background (the next visit gets updates).
//   On localhost it is network first, so a reload always shows the latest code while working on it.
// - /config.js (map token): network first.
// - Mapbox GL JS/CSS: the URL carries the version, so cache first.
const CACHE = 'ski-map-v17';
const MAPBOX_LIB = ['https://api.mapbox.com/mapbox-gl-js/v3.9.4/mapbox-gl.js', 'https://api.mapbox.com/mapbox-gl-js/v3.9.4/mapbox-gl.css'];
const SHELL = [
  './', './index.html', './app.js', './route.js', './lifts3d.js', './winter.js', './day.js', './perf.js', './i18n.js', './runs.js', './resorts.js', './models/spruce.glb', './style.css', './manifest.webmanifest',
  './fonts/inter-latin.woff2', './pistes.geojson', './resorts/drahobrat.geojson', './resorts/goro.geojson', './resorts/plai.geojson', './resorts/pylypets.geojson',
  './drahobrat/', './goro/', './plai/', './pylypets/', // each resort's own page (scripts/ski_map_pages.py)
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];
const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(SHELL);
    await Promise.all(MAPBOX_LIB.map((u) => c.add(new Request(u, { mode: 'cors' })).catch(() => {})));
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const put = (req, res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; };
const fromCache = (req, ignoreSearch) => caches.match(req, { ignoreSearch }).then((r) => r || Response.error());

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  if (MAPBOX_LIB.includes(url.href)) {
    e.respondWith(caches.match(req).then((r) => r || fetch(req).then((res) => put(req, res))));
    return;
  }
  // Only this site's own files (and /config.js with the public map token). Map tiles and weather go straight to the network.
  if (url.origin !== location.origin) return;
  if (!url.pathname.startsWith('/ski-map/') && url.pathname !== '/config.js') return;
  const page = url.pathname.endsWith('/');
  if (DEV || url.pathname === '/config.js') {
    e.respondWith(fetch(req).then((res) => put(req, res)).catch(() => fromCache(req, page)));
    return;
  }
  // Stale while revalidate.
  e.respondWith(caches.match(req, { ignoreSearch: page }).then((hit) => {
    const net = fetch(req).then((res) => put(req, res));
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net.catch(() => fromCache(req, page));
  }));
});
