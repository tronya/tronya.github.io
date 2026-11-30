import { LINES, STOPS, VIEW } from './data.js';
import { createResort } from './bukovel.js';

// Mapbox token. It is not stored in the repo: the Pages workflow fills EMBEDDED_TOKEN from
// the MAPBOX_TOKEN Actions secret at deploy time. Locally, the page takes #token=pk... once and
// remembers it in this browser.
const EMBEDDED_TOKEN = '';
function readToken() {
  const fromUrl = new URLSearchParams(location.hash.slice(1)).get('token') || new URLSearchParams(location.search).get('token');
  try {
    if (fromUrl) localStorage.setItem('mapbox-token', fromUrl);
    return fromUrl || EMBEDDED_TOKEN || localStorage.getItem('mapbox-token') || '';
  } catch { return fromUrl || EMBEDDED_TOKEN; }
}
const TOKEN = readToken();

const $ = (s) => document.querySelector(s);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const LINE = Object.fromEntries(LINES.map((l) => [l.id, l]));
const ICON = {
  bus: '<svg viewBox="0 0 16 16"><path d="M4 1.5h8a2 2 0 012 2V12a1 1 0 01-1 1v1.5h-2V13H5v1.5H3V13a1 1 0 01-1-1V3.5a2 2 0 012-2zM3.5 4v3.5h9V4zM4.5 10a1 1 0 100 2 1 1 0 000-2zm7 0a1 1 0 100 2 1 1 0 000-2z"/></svg>',
  ferry: '<svg viewBox="0 0 16 16"><path d="M6 1.5h4V4h2.5l1 5-5.5-2-5.5 2 1-5H6zM1.5 11.5c1.3 1 2.7 1 4 0 1.3 1 2.7 1 4 0 1.3 1 2.7 1 5 0v2c-2.3 1-3.7 1-5 0-1.3 1-2.7 1-4 0-1.3 1-2.7 1-4 0z"/></svg>',
  cog: '<svg viewBox="0 0 16 16"><path d="M8 1.5l6.5 11h-13zM8 6l-2.6 4.5h5.2z"/></svg>',
};

/* ---------- geometry ---------- */
const M_PER_DEG = 111320;
function segLen(a, b) {
  const kx = Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * kx, b[1] - a[1]) * M_PER_DEG;
}
function measure(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + segLen(path[i - 1], path[i]));
  return { path, cum, length: cum[cum.length - 1] };
}
for (const l of LINES) Object.assign(l, measure(l.path));
function pointAt(l, d) {
  d = clamp(d, 0, l.length);
  let i = 1;
  while (i < l.cum.length - 1 && l.cum[i] < d) i++;
  const t = (d - l.cum[i - 1]) / (l.cum[i] - l.cum[i - 1] || 1);
  const a = l.path[i - 1], b = l.path[i];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/* ---------- simulation state ---------- */
const SPEED = { bus: 160, cog: 90, ferry: 110 }; // demo m/s, time-lapsed
const vehicles = [];
for (const l of LINES) {
  l.vehicles.forEach((id, i) => {
    vehicles.push({ id, line: l.id, s: (i / l.vehicles.length) * 2 * l.length, speed: SPEED[l.mode] * rand(0.85, 1.15), delay: rand(-1.5, 2.5) });
  });
}
// Bus 4120 runs late from the start so the deviation alert shows up quickly.
vehicles.find((v) => v.id === 4120).delay = 9;

const stopState = {};
for (const [id, s] of Object.entries(STOPS)) {
  stopState[id] = { waiting: s.hub ? rand(60, 110) : rand(8, 40), drift: s.hub ? 2.2 : 0.6, lines: LINES.filter((l) => l.stops.includes(id)).map((l) => l.id) };
}
stopState.montreux.waiting = 128;
stopState.vevey.waiting = 92;
const CAP = 90; // a stop above this leaves people behind

const firstSeen = {};
const openItems = new Set(['cap:L14']);
const dispatched = {}; // lineId -> time a reserve vehicle was sent
let hidden = new Set();
const params = new URLSearchParams(location.search + '&' + location.hash.slice(1));
let scene = params.get('scene') === 'bukovel' ? 'bukovel' : 'riviera';
let resort;

/* ---------- map ---------- */
let map;
try {
  if (!window.mapboxgl) throw new Error('Mapbox GL JS did not load.');
  if (!TOKEN) throw new Error('No Mapbox token. Open this page once with #token=pk.… at the end of the address.');
  mapboxgl.accessToken = TOKEN;
  if (!mapboxgl.supported || !mapboxgl.supported()) throw new Error('WebGL is not available in this browser.');
  map = new mapboxgl.Map({
    container: 'map',
    ...VIEW,
    antialias: true,
    attributionControl: true,
    style: {
      version: 8,
      glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
      sources: {
        sat: { type: 'raster', url: 'mapbox://mapbox.satellite', tileSize: 256 },
        dem: { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 },
        shade: { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 },
        streets: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#111214' } },
        { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.82, 'raster-contrast': 0.18, 'raster-brightness-max': 0.78, 'raster-brightness-min': 0.04 } },
        { id: 'green', type: 'fill', source: 'streets', 'source-layer': 'landuse', filter: ['match', ['get', 'class'], ['agriculture', 'grass', 'park', 'wood', 'scrub'], true, false], paint: { 'fill-color': '#7c9a3a', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.1, 13, 0.18] } },
        { id: 'water', type: 'fill', source: 'streets', 'source-layer': 'water', paint: { 'fill-color': '#0c1d2b', 'fill-opacity': 0.62 } },
        { id: 'shade', type: 'hillshade', source: 'shade', paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': '#000000', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#2a2a2a' } },
        { id: 'roads', type: 'line', source: 'streets', 'source-layer': 'road', filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'street'], true, false], paint: { 'line-color': '#ffffff', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.08, 14, 0.22], 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.4, 15, 1.6] } },
        { id: 'places', type: 'symbol', source: 'streets', 'source-layer': 'place_label', filter: ['match', ['get', 'type'], ['city', 'town'], true, false], layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-font': ['DIN Pro Regular', 'Arial Unicode MS Regular'], 'text-offset': [0, 1.6] }, paint: { 'text-color': '#cfcfca', 'text-halo-color': 'rgba(0,0,0,.7)', 'text-halo-width': 1.2, 'text-opacity': 0.75 } },
      ],
    },
  });
  map.on('error', (e) => {
    const msg = String(e?.error?.message || '');
    if (/401|403|access token|Unauthorized|Forbidden/i.test(msg)) showFail('Mapbox refused the token. Check that it is valid and allowed for this URL.');
  });
  map.on('style.load', setupMap);
} catch (err) {
  showFail(err.message);
}

function showFail(msg) {
  const el = $('[data-fail]');
  el.hidden = false;
  el.textContent = `Map unavailable: ${msg} The panels below still run on simulated data.`;
}

function setupMap() {
  map.setTerrain({ source: 'dem', exaggeration: 1.45 });
  map.setFog({ range: [1, 9], color: '#1a1c1f', 'high-color': '#24272c', 'horizon-blend': 0.12, 'space-color': '#0d0e0f', 'star-intensity': 0 });

  for (const l of [...LINES].reverse()) {
    map.addSource(`line-${l.id}`, { type: 'geojson', data: { type: 'Feature', geometry: { type: 'LineString', coordinates: l.path } } });
    map.addLayer({ id: `glow-${l.id}`, type: 'line', source: `line-${l.id}`, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': l.color, 'line-width': l.width * 4, 'line-blur': 6, 'line-opacity': 0.28 } });
    map.addLayer({
      id: `route-${l.id}`, type: 'line', source: `line-${l.id}`,
      layout: { 'line-cap': l.dash ? 'butt' : 'round', 'line-join': 'round' },
      paint: { 'line-color': l.color, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, l.width * 0.7, 14, l.width * 1.4], ...(l.dash ? { 'line-dasharray': l.dash } : {}) },
    });
  }

  map.addSource('vehicles', { type: 'geojson', data: vehicleGeo() });
  map.addLayer({ id: 'veh-halo', type: 'circle', source: 'vehicles', paint: { 'circle-radius': 11, 'circle-color': ['get', 'color'], 'circle-opacity': 0.22, 'circle-blur': 0.6, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'veh', type: 'circle', source: 'vehicles', paint: { 'circle-radius': ['case', ['get', 'late'], 6, 5], 'circle-color': ['get', 'color'], 'circle-stroke-color': ['case', ['get', 'late'], '#e5352b', '#111'], 'circle-stroke-width': ['case', ['get', 'late'], 2.5, 1.5], 'circle-pitch-alignment': 'map' } });

  map.on('click', 'veh', (e) => {
    const p = e.features[0].properties;
    const v = vehicles.find((x) => String(x.id) === String(p.id));
    if (!v) return;
    new mapboxgl.Popup({ offset: 10 }).setLngLat(e.lngLat).setHTML(vehiclePopup(v)).addTo(map);
  });
  map.on('mouseenter', 'veh', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'veh', () => (map.getCanvas().style.cursor = ''));

  for (const [id, s] of Object.entries(STOPS)) {
    const el = document.createElement('div');
    const mode = stopState[id].lines.map((x) => LINE[x].mode);
    const kind = mode.includes('ferry') && mode.length === 1 ? 'ferry' : mode.includes('cog') && !s.hub ? 'cog' : 'bus';
    el.className = `stop ${kind}${s.hub ? ' hub' : ''}`;
    el.innerHTML = ICON[kind] + (id === 'montreux' ? '<div class="hub-ring"></div>' : '');
    el.title = s.name;
    s.el = el;
    s.marker = new mapboxgl.Marker({ element: el }).setLngLat(s.at).addTo(map);
    el.addEventListener('click', (ev) => { ev.stopPropagation(); openStop(id); });
  }
  if (scene !== 'riviera') setScene(scene, true);
  requestAnimationFrame(frame);
}

function vehicleGeo() {
  return {
    type: 'FeatureCollection',
    features: vehicles.filter((v) => !hidden.has(v.line)).map((v) => {
      const l = LINE[v.line];
      const d = v.s % (2 * l.length);
      return { type: 'Feature', properties: { id: v.id, color: v.reserve ? '#8fd18b' : l.color, late: v.delay > 6 }, geometry: { type: 'Point', coordinates: pointAt(l, d <= l.length ? d : 2 * l.length - d) } };
    }),
  };
}

let last = performance.now();
let spin = false;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const v of vehicles) v.s += v.speed * dt * (v.delay > 6 ? 0.7 : 1);
  if (scene === 'riviera') map.getSource('vehicles')?.setData(vehicleGeo());
  else resort.frame(dt, now);
  if (spin && !map.isMoving()) map.setBearing(map.getBearing() + dt * 4);
  requestAnimationFrame(frame);
}

/* ---------- popups ---------- */
const chip = (id) => `<i style="background:${LINE[id].color}">${id}</i>`;
function nextArrivals(stopId) {
  return stopState[stopId].lines.map((lid) => ({ lid, min: Math.round(rand(1, 12)) })).sort((a, b) => a.min - b.min);
}
function openStop(id) {
  if (!map) return;
  const s = STOPS[id], st = stopState[id];
  const w = Math.round(st.waiting);
  const html = `<div class="pop"><h4>${s.name}</h4><div class="lns">${st.lines.map(chip).join('')}</div>
    <div class="row">Waiting <b class="${w > CAP ? 'bad' : ''}">${w} passengers</b></div>
    ${nextArrivals(id).map((a) => `<div class="row">${LINE[a.lid].name} <b>${a.min} min</b></div>`).join('')}</div>`;
  new mapboxgl.Popup({ offset: 18 }).setLngLat(s.at).setHTML(html).addTo(map);
  map.easeTo({ center: s.at, zoom: Math.max(map.getZoom(), 13), duration: 1200 });
}
function vehiclePopup(v) {
  const l = LINE[v.line];
  const d = v.delay;
  const label = l.mode === 'ferry' ? 'Ferry' : l.mode === 'cog' ? 'Train' : v.reserve ? 'Reserve E-Bus' : 'Bus';
  return `<div class="pop"><h4>${label} ${v.id}</h4><div class="lns">${chip(v.line)}</div>
    <div class="row">Route <b>${l.label}</b></div>
    <div class="row">Schedule <b class="${d > 6 ? 'bad' : ''}">${d > 0.5 ? `+${d.toFixed(0)} min` : d < -0.5 ? `${d.toFixed(0)} min` : 'on time'}</b></div>
    <div class="row">Load <b>${Math.round(clamp(55 + d * 4 + rand(-10, 10), 10, 100))}%</b></div></div>`;
}

/* ---------- line legend ---------- */
const linesEl = $('[data-lines]');
const renderLegend = () => linesEl.innerHTML = LINES.map((l) => `<button data-line="${l.id}" aria-pressed="true"><span class="sw ${l.dash ? (l.dash[0] < 1 ? 'dot' : 'dash') : ''}" style="border-color:${l.color}"></span><b>${l.id}</b><span class="l">${l.label}</span></button>`).join('');
renderLegend();
linesEl.addEventListener('click', (e) => {
  const b = scene === 'riviera' && e.target.closest('button[data-line]');
  if (!b) return;
  const id = b.dataset.line;
  const on = hidden.has(id);
  on ? hidden.delete(id) : hidden.add(id);
  b.setAttribute('aria-pressed', String(on));
  if (map?.getLayer(`route-${id}`)) for (const p of ['route', 'glow']) map.setLayoutProperty(`${p}-${id}`, 'visibility', on ? 'visible' : 'none');
});

/* ---------- controls ---------- */
$('.ctrls').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !map) return;
  const view = scene === 'riviera' ? VIEW : resort.view;
  if (b.dataset.act === '3d') {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    map.setTerrain(on ? { source: 'dem', exaggeration: 1.45 } : null);
    map.easeTo({ pitch: on ? view.pitch : 0, duration: 900 });
  } else if (b.dataset.act === 'spin') {
    spin = !spin;
    b.setAttribute('aria-pressed', String(spin));
  } else {
    map.flyTo({ ...view, duration: 1600 });
  }
});

/* ---------- warnings ---------- */
const warnHead = $('[data-warn-toggle]');
warnHead.addEventListener('click', () => warnHead.setAttribute('aria-expanded', String(warnHead.getAttribute('aria-expanded') !== 'true')));
if (matchMedia('(max-width: 720px)').matches) warnHead.setAttribute('aria-expanded', 'false');

function ago(key) {
  firstSeen[key] ??= Date.now() - rand(2, 6) * 60000;
  const m = Math.round((Date.now() - firstSeen[key]) / 60000);
  return m < 1 ? 'just now' : `${m}m ago`;
}

function capacityIssues() {
  const out = [];
  for (const l of LINES) {
    if (l.mode === 'ferry') continue;
    const over = l.stops.filter((s) => stopState[s].waiting > CAP).map((s) => ({ id: s, w: Math.round(stopState[s].waiting) }));
    if (!over.length) { delete firstSeen[`cap:${l.id}`]; continue; }
    const left = over.reduce((a, s) => a + s.w - CAP + 30, 0);
    out.push({ key: `cap:${l.id}`, line: l, over, left: Math.round(left / 5) * 5 });
  }
  return out.sort((a, b) => b.left - a.left);
}
function deviations() {
  return vehicles.filter((v) => v.delay > 6 && !v.reserve).map((v) => ({ key: `dev:${v.id}`, v })).sort((a, b) => b.v.delay - a.v.delay);
}

function renderWarnings() {
  const cap = capacityIssues();
  const dev = deviations();
  for (const k of Object.keys(firstSeen)) if (k.startsWith('dev:') && !dev.some((d) => d.key === k)) delete firstSeen[k];
  $('[data-warn-count]').textContent = cap.length + dev.length;
  $('[data-cap-sum]').textContent = cap.length ? `(${cap.length} line${cap.length > 1 ? 's' : ''})` : '';
  const routes = [...new Set(dev.map((d) => d.v.line.replace('L', '')))];
  $('[data-dev-sum]').textContent = routes.length ? `(Route ${routes.join(', ')})` : '';

  $('[data-cap]').innerHTML = cap.length ? cap.map((c, i) => {
    const sent = dispatched[c.line.id];
    return `<div class="item${openItems.has(c.key) ? ' open' : ''}" data-key="${c.key}">
      <button data-open><span class="n">${i + 1}</span><span class="t">~${c.left} passengers left behind · ${c.line.id}<span class="ago">${ago(c.key)}</span></span><svg class="chev" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"/></svg></button>
      <div class="more">Affected stations:
        ${c.over.map((s) => `<div class="st"><b data-stop="${s.id}">${STOPS[s.id].name}</b>${s.w} passengers waiting</div>`).join('')}
        <div class="rec">✧<div><b>Recommend</b>Dispatching reserve E-Bus on ${c.line.name}<br>
        <button data-dispatch="${c.line.id}" ${sent ? 'disabled' : ''}>${sent ? 'E-Bus en route' : 'Dispatch'}</button></div></div>
      </div></div>`;
  }).join('') : '<div class="empty">All lines within capacity.</div>';

  $('[data-dev]').innerHTML = dev.length ? dev.map((d, i) => {
    const l = LINE[d.v.line];
    return `<div class="item${openItems.has(d.key) ? ' open' : ''}" data-key="${d.key}">
      <button data-open><span class="n">${i + 1}</span><span class="t">${l.mode === 'cog' ? 'Train' : 'Bus'} ${d.v.id} is ${Math.round(d.v.delay)} mins behind schedule<span class="ago">${ago(d.key)}</span></span><svg class="chev" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"/></svg></button>
      <div class="more">${l.name} · ${l.label}<br>Likely cause: ${d.v.id % 2 ? 'roadworks near Villeneuve' : 'heavy boarding at hubs'}
        <div class="rec">✧<div><b>Recommend</b>Hold the following bus 3 min to restore headway<br><button data-locate="${d.v.id}">Show on map</button></div></div>
      </div></div>`;
  }).join('') : '<div class="empty">All vehicles on schedule.</div>';
}

$('[data-warn]').addEventListener('click', (e) => {
  if (scene !== 'riviera') return;
  const t = e.target;
  const item = t.closest('.item');
  if (t.closest('[data-dispatch]')) {
    const id = t.closest('[data-dispatch]').dataset.dispatch;
    dispatched[id] = Date.now();
    const l = LINE[id];
    vehicles.push({ id: 5000 + vehicles.length, line: id, s: 0, speed: SPEED.bus * 1.2, delay: 0, reserve: true });
    renderWarnings();
  } else if (t.closest('[data-stop]')) {
    openStop(t.closest('[data-stop]').dataset.stop);
  } else if (t.closest('[data-locate]')) {
    const v = vehicles.find((x) => String(x.id) === t.closest('[data-locate]').dataset.locate);
    const f = vehicleGeo().features.find((x) => x.properties.id === v?.id);
    if (f && map) {
      map.flyTo({ center: f.geometry.coordinates, zoom: 13.5, duration: 1400 });
      new mapboxgl.Popup({ offset: 10 }).setLngLat(f.geometry.coordinates).setHTML(vehiclePopup(v)).addTo(map);
    }
  } else if (t.closest('[data-open]') && item) {
    const k = item.dataset.key;
    openItems.has(k) ? openItems.delete(k) : openItems.add(k);
    item.classList.toggle('open');
  }
});

/* ---------- perf card ---------- */
const perfHist = Object.fromEntries(LINES.filter((l) => l.mode !== 'ferry').map((l) => [l.id, Array.from({ length: 8 }, () => rand(-1, 2))]));
function renderPerf() {
  $('[data-perf]').innerHTML = Object.entries(perfHist).map(([id, h]) => {
    const avg = h.reduce((a, b) => a + b, 0) / h.length;
    const late = avg > 1.5;
    const max = Math.max(4, ...h.map(Math.abs));
    return `<div class="col"><span>${id}</span><div class="bars">${h.map((x) => `<i class="${x > 2 ? 'late' : ''}" style="height:${(Math.abs(x) / max) * 100}%"></i>`).join('')}</div>
      <span class="v${late ? ' late' : ''}">${avg >= 0 ? '+' : ''}${avg.toFixed(1)}min</span></div>`;
  }).join('');
}

/* ---------- passenger volume ---------- */
const zurichHour = () => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Zurich' }).format(new Date()));
const profile = (h) => 1800 + 9000 * Math.exp(-((h - 8) ** 2) / 4) + 8000 * Math.exp(-((h - 17.5) ** 2) / 5) + 3500 * Math.exp(-((h - 13) ** 2) / 8);
const hourNow = zurichHour();
let today = 0;
for (let h = 5; h < Math.max(hourNow, 5); h++) today += profile(h) * rand(0.92, 1.08);
today += profile(hourNow) * 0.4;
today = Math.max(today, 142580);
const buckets = [];
for (let k = 5; k >= 0; k--) {
  const h = (hourNow - k + 24) % 24;
  const base = profile(h);
  const pts = Array.from({ length: k === 0 ? 14 : 40 }, () => base * rand(0.85, 1.15));
  buckets.push({ h, base, pts, lastWeek: base * rand(0.9, 1.1), done: k > 0 });
}
const volHi = $('[data-vol-hi]'), volLo = $('[data-vol-lo]');
function renderVolume() {
  const s = fmt(today);
  const cut = s.lastIndexOf(',');
  volHi.textContent = cut > 0 ? s.slice(0, cut) : s;
  volLo.textContent = cut > 0 ? s.slice(cut) : '';
  drawChart(buckets);
}
const canvas = $('[data-chart]');
let lastBuckets = buckets;
function drawChart(bk = lastBuckets) {
  lastBuckets = bk;
  const dpr = devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (!W) return;
  if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const shown = bk.slice(W < 420 ? -3 : W < 560 ? -4 : 0);
  const all = shown.flatMap((b) => b.pts);
  let lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.15 + 1;
  lo -= pad; hi += pad * 2.2;
  const axisW = 34, top = 4, bot = H - 4;
  const y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top);
  const plotW = W - axisW;
  const bw = plotW / shown.length;
  g.font = '10px Inter, system-ui, sans-serif';
  g.textAlign = 'right';
  g.fillStyle = '#6c6c69';
  g.strokeStyle = 'rgba(255,255,255,.06)';
  for (const f of [0.15, 0.5, 0.85]) {
    const v = lo + (hi - lo) * f;
    g.beginPath(); g.moveTo(0, y(v)); g.lineTo(plotW, y(v)); g.stroke();
    g.fillText(`${(v / 1000).toFixed(1)}k`, W, y(v) + 3);
  }
  shown.forEach((b, i) => {
    const x0 = i * bw + 4, x1 = (i + 1) * bw - 4;
    const n = b.done ? b.pts.length : 40;
    const avg = b.pts.reduce((a, c) => a + c, 0) / b.pts.length;
    const delta = ((avg - b.lastWeek) / b.lastWeek) * 100;
    const down = delta < -3;
    const color = down ? '#e98a4f' : '#ecebe7';
    g.beginPath();
    b.pts.forEach((p, j) => { const x = x0 + (j / (n - 1)) * (x1 - x0); j ? g.lineTo(x, y(p)) : g.moveTo(x, y(p)); });
    g.strokeStyle = down ? 'rgba(233,138,79,.35)' : 'rgba(255,255,255,.22)';
    g.lineWidth = 1; g.stroke();
    const xe = b.done ? x1 : x0 + ((b.pts.length - 1) / (n - 1)) * (x1 - x0);
    g.beginPath(); g.moveTo(x0, y(avg)); g.lineTo(xe, y(avg));
    g.strokeStyle = color; g.lineWidth = 2; g.stroke();
    g.textAlign = 'left';
    g.fillStyle = '#ecebe7'; g.font = '12px Inter, system-ui, sans-serif';
    g.fillText(`${(avg / 1000).toFixed(1)}k`, x0, y(avg) - 6);
    g.fillStyle = down ? '#e98a4f' : '#7d7d79'; g.font = '10px Inter, system-ui, sans-serif';
    g.fillText(`${delta >= 0 ? '+' : ''}${delta.toFixed(0)}%`, x0, y(avg) + 13);
    if (!b.done) { g.fillStyle = '#e5352b'; g.beginPath(); g.arc(xe, y(b.pts[b.pts.length - 1]), 2.5, 0, 7); g.fill(); }
  });
}
addEventListener('resize', () => drawChart());

/* ---------- clock + tick ---------- */
const clockEl = $('[data-clock]');
const clockFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Zurich' });
setInterval(() => (clockEl.textContent = clockFmt.format(new Date())), 1000);
clockEl.textContent = clockFmt.format(new Date());

function tick() {
  for (const [id, st] of Object.entries(stopState)) {
    const relief = st.lines.some((l) => dispatched[l] && Date.now() - dispatched[l] < 60000);
    st.waiting = clamp(st.waiting + rand(-4, 4) + (relief ? -9 : st.drift) - (st.waiting > 150 ? 12 : 0), 0, 190);
  }
  for (const id of Object.keys(dispatched)) if (Date.now() - dispatched[id] > 90000) delete dispatched[id];
  for (const v of vehicles) {
    const pull = v.id === 4120 ? (v.delay > 15 ? -0.6 : 0.3) : v.delay > 4 ? -0.15 : 0;
    v.delay = clamp(v.delay + rand(-0.45, 0.45) + pull, -3, 18);
  }
  for (const [id, h] of Object.entries(perfHist)) {
    const vs = vehicles.filter((v) => v.line === id && !v.reserve);
    h.push(vs.reduce((a, v) => a + v.delay, 0) / vs.length);
    h.shift();
  }
  const cur = buckets[buckets.length - 1];
  const add = (cur.base / 40) * rand(0.6, 1.4);
  today += add;
  cur.pts.push(cur.base * rand(0.85, 1.15));
  if (cur.pts.length >= 40) {
    cur.done = true;
    buckets.shift();
    const h = (cur.h + 1) % 24, base = profile(h);
    buckets.push({ h, base, pts: [base], lastWeek: base * rand(0.9, 1.1), done: false });
  }
  for (const [id, s] of Object.entries(STOPS)) s.el?.classList.toggle('crowded', stopState[id].waiting > CAP);
  if (scene !== 'riviera') return resort.tick();
  renderWarnings();
  renderPerf();
  renderVolume();
}

/* ---------- scenes ---------- */
const RIVIERA_TEXT = {
  '[data-title]': 'Riviera Transit <span>Ops</span>', '[data-place]': 'Montreux', '[data-sec1]': 'Capacity Issues', '[data-sec2]': 'Schedule Deviations',
  '[data-perf-title]': 'Avg. delay by line', '[data-vol-title]': 'Live Passenger Volume', '[data-vol-sub]': 'per hour', '[data-vol-unit]': 'today',
};
const RESORT_TEXT = { '[data-title]': 'Bukovel Lift <span>Ops</span>', '[data-place]': 'Bukovel' };
resort = createResort({ map, $, rand, clamp, fmt, measure, pointAt, drawChart, mapboxgl: window.mapboxgl });

function setScene(next, instant = false) {
  scene = next;
  for (const b of document.querySelectorAll('[data-scene]')) b.setAttribute('aria-selected', String(b.dataset.scene === next));
  const riv = next === 'riviera';
  for (const [sel, html] of Object.entries(riv ? RIVIERA_TEXT : RESORT_TEXT)) $(sel).innerHTML = html;
  document.title = riv ? 'Riviera Transit Ops' : 'Bukovel Lift Ops';
  try { history.replaceState(null, '', riv ? location.pathname : `${location.pathname}?scene=${next}`); } catch {}
  if (map?.getLayer('veh')) {
    for (const l of LINES) for (const p of ['route', 'glow']) map.setLayoutProperty(`${p}-${l.id}`, 'visibility', riv && !hidden.has(l.id) ? 'visible' : 'none');
    for (const id of ['veh', 'veh-halo']) map.setLayoutProperty(id, 'visibility', riv ? 'visible' : 'none');
    for (const s of Object.values(STOPS)) if (s.el) s.el.style.display = riv ? '' : 'none';
    const v = riv ? VIEW : resort.view;
    instant ? map.jumpTo(v) : map.flyTo({ ...v, duration: 2600, essential: true });
  }
  document.querySelectorAll('.mapboxgl-popup').forEach((p) => p.remove());
  if (riv) { resort.leave(); renderLegend(); tick(); } else resort.enter();
}
$('[data-scenes]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-scene]');
  if (b && b.dataset.scene !== scene) setScene(b.dataset.scene);
});
if (scene !== 'riviera' && !map) setScene(scene, true);
tick();
setInterval(tick, 2000);
