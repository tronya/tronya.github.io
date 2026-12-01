// Ski map (Bukovel, Drahobrat, GORO): real pistes and lifts from OpenStreetMap (pistes.geojson, ODbL) on a 3D
// Mapbox map, with simulated lift queues, wind and skier counts on top.

// Mapbox token comes from MAPBOX_TOKEN: the Actions secret on deploy, .env locally (via serve.py).
const config = await import('../config.js').then((m) => m.default || {}, () => ({}));
const TOKEN = config.MAPBOX_TOKEN || '';

const $ = (s) => document.querySelector(s);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (n) => Math.round(n).toLocaleString('en-US');

// One map, several resorts. Data: OpenStreetMap via scripts/osm_pistes.py. `view` is optional:
// without it the camera frames the resort's runs and looks up its longest lift.
const RESORTS = [
  { id: 'bukovel', name: 'Bukovel', file: './pistes.geojson', view: { center: [24.396, 48.361], zoom: 13.2, pitch: 60, bearing: 160 } },
  { id: 'drahobrat', name: 'Drahobrat', file: './resorts/drahobrat.geojson' },
  { id: 'goro', name: 'GORO', file: './resorts/goro.geojson', note: 'GORO Mountain Resort is under construction. The map shows what OpenStreetMap has today.' },
];
const pickResort = (id) => RESORTS.find((r) => r.id === id) || RESORTS[0];
let resort = pickResort(new URLSearchParams(location.search).get('resort'));
let VIEW = resort.view || RESORTS[0].view;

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
function pointAt(l, d) {
  d = clamp(d, 0, l.length);
  let i = 1;
  while (i < l.cum.length - 1 && l.cum[i] < d) i++;
  const t = (d - l.cum[i - 1]) / (l.cum[i] - l.cum[i - 1] || 1);
  const a = l.path[i - 1], b = l.path[i];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

const DIFF = {
  novice:       { label: 'Novice',       color: '#8fd18b' },
  easy:         { label: 'Easy',         color: '#4f8dff' },
  intermediate: { label: 'Intermediate', color: '#ff5a4f' },
  advanced:     { label: 'Advanced',     color: '#f2f2ee' }, // black runs, drawn light on the dark map
  expert:       { label: 'Expert',       color: '#f2f2ee' },
  freeride:     { label: 'Freeride',     color: '#e98a4f' },
  other:        { label: 'Other',        color: '#9a9a96' },
};
const LEGEND = ['novice', 'easy', 'intermediate', 'advanced', 'other'];
const LIFT_COLOR = '#d9c84a';
const CABIN_SPACING = { gondola: 140, chair_lift: 60, mixed_lift: 80, drag_lift: 45, 't-bar': 45, platter: 45, magic_carpet: 25, rope_tow: 30 };
const LIFT_SPEED = { gondola: 5, chair_lift: 4.5, mixed_lift: 5, drag_lift: 3, 't-bar': 3, platter: 3, magic_carpet: 1, rope_tow: 2 };
const WIND_LIMIT = { gondola: 18, chair_lift: 15, mixed_lift: 16 };


/* ---------- map ---------- */
let map;
try {
  if (!window.mapboxgl) throw new Error('Mapbox GL JS did not load.');
  if (!TOKEN) throw new Error('No Mapbox token. Set MAPBOX_TOKEN in .env (locally) or in the repo Actions secrets.');
  mapboxgl.accessToken = TOKEN;
  if (!mapboxgl.supported || !mapboxgl.supported()) throw new Error('WebGL is not available in this browser.');
  map = new mapboxgl.Map({
    container: 'map',
    ...VIEW,
    antialias: true,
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
        { id: 'places', type: 'symbol', source: 'streets', 'source-layer': 'place_label', filter: ['match', ['get', 'type'], ['city', 'town', 'village'], true, false], layout: { 'text-field': ['get', 'name'], 'text-size': 11, 'text-font': ['DIN Pro Regular', 'Arial Unicode MS Regular'], 'text-offset': [0, 1.6] }, paint: { 'text-color': '#cfcfca', 'text-halo-color': 'rgba(0,0,0,.7)', 'text-halo-width': 1.2, 'text-opacity': 0.75 } },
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

let styleReady = false;
function setupMap() {
  styleReady = true;
  map.setTerrain({ source: 'dem', exaggeration: 1.45 });
  map.setFog({ range: [1, 9], color: '#1a1c1f', 'high-color': '#24272c', 'horizon-blend': 0.12, 'space-color': '#0d0e0f', 'star-intensity': 0 });
  if (!data) return; // the data load below adds the layers once it arrives
  addLayers();
  applyFilter();
}

/* ---------- resort ---------- */
let data = null, ready = false, loading = null;
const lifts = [];
const cabins = [];
const hiddenDiff = new Set();

const diffOf = (p) => (DIFF[p.difficulty] ? (p.difficulty === 'expert' ? 'advanced' : p.difficulty) : p.piste_type === 'downhill' ? 'other' : null);
const liftName = (l) => { const n = l.name || l.ref; return !n ? `Lift ${l.key}` : /^\d+\w?$/.test(n) ? `Lift ${n}` : n; };

const cache = {};
async function load(r = resort) {
  if (!cache[r.id]) {
    const res = await fetch(r.file);
    if (!res.ok) throw new Error(`${r.file.split('/').pop()}: HTTP ${res.status}`);
    cache[r.id] = await res.json();
  }
  data = cache[r.id];
  lifts.length = 0;
  cabins.length = 0;
  let n = 0;
  for (const f of data.features) {
    const p = f.properties;
    if (p.kind === 'piste') {
      p.diff = diffOf(p) || 'other';
      if (p.piste_type && p.piste_type !== 'downhill') p.diff = 'other';
      p.color = DIFF[p.diff].color;
      p.open = Math.random() > 0.08;
    }
    if (p.kind === 'lift' && p.lift_type === 'zip_line') p.kind = 'zipline'; // not a ski lift
    if (p.kind === 'lift' && f.geometry.type === 'LineString') {
      const geo = measure(f.geometry.coordinates);
      const type = p.lift_type || 'chair_lift';
      const l = {
        key: p.ref || p.name || p.osm_id || ++n, name: p.name, ref: p.ref, type, geo,
        queue: type === 'gondola' || type === 'chair_lift' ? rand(2, 9) : rand(0, 4),
        wind: rand(4, 12), hold: false, riders: 0, hist: Array.from({ length: 8 }, () => rand(1, 8)),
      };
      p.key = String(l.key);
      lifts.push(l);
      const gap = CABIN_SPACING[type] || 60;
      const count = clamp(Math.round(geo.length / gap), 2, 40);
      for (let i = 0; i < count; i++) cabins.push({ lift: l, s: (i / count) * geo.length });
    }
  }
  // A couple of busy lifts so the queue warnings have something to show.
  const big = lifts.filter((l) => l.type === 'chair_lift' || l.type === 'gondola').sort((a, b) => b.geo.length - a.geo.length);
  if (big[0]) big[0].queue = 16;
  if (big[2]) big[2].queue = 13;
  if (big[1]) big[1].wind = 14.5;
  if (!r.view) VIEW = autoView(data);
  return data;
}

// Frame the runs and lifts, looking uphill along the longest lift (OSM draws lifts bottom to top).
function autoView(d) {
  const pts = d.features.filter((f) => f.properties.kind !== 'station').flatMap((f) => (f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.type === 'LineString' ? f.geometry.coordinates : []));
  if (!pts.length) return RESORTS[0].view;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const lng = (Math.min(...xs) + Math.max(...xs)) / 2, lat = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max((Math.max(...xs) - Math.min(...xs)) * Math.cos((lat * Math.PI) / 180), Math.max(...ys) - Math.min(...ys), 0.004);
  const zoom = clamp(Math.log2(360 / span) - 1.6, 11, 15.5);
  const longest = [...lifts].sort((a, b) => b.geo.length - a.geo.length)[0];
  let bearing = 0;
  if (longest) {
    const a = longest.geo.path[0], b = longest.geo.path[longest.geo.path.length - 1];
    bearing = (Math.atan2((b[0] - a[0]) * Math.cos((lat * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
  }
  return { center: [lng, lat], zoom, pitch: 60, bearing };
}

function cabinGeo() {
  return {
    type: 'FeatureCollection',
    features: cabins.map((c) => ({ type: 'Feature', properties: { hold: c.lift.hold }, geometry: { type: 'Point', coordinates: pointAt(c.lift.geo, c.s % c.lift.geo.length) } })),
  };
}

function addLayers() {
  if (ready || !map) return;
  map.addSource('bk', { type: 'geojson', data, attribution: 'Pistes © OpenStreetMap contributors (ODbL)' });
  map.addLayer({ id: 'bk-area', type: 'line', source: 'bk', filter: ['==', ['get', 'kind'], 'area'], paint: { 'line-color': '#ecebe7', 'line-opacity': 0.35, 'line-width': 1.2, 'line-dasharray': [2, 2] } });
  const pistes = ['==', ['get', 'kind'], 'piste'];
  const liftsF = ['==', ['get', 'kind'], 'lift'];
  map.addLayer({ id: 'bk-piste-glow', type: 'line', source: 'bk', filter: pistes, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 12, 'line-blur': 8, 'line-opacity': 0.22 } });
  map.addLayer({ id: 'bk-piste-case', type: 'line', source: 'bk', filter: ['all', pistes, ['==', ['get', 'diff'], 'advanced']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#111', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 8] } });
  map.addLayer({ id: 'bk-piste', type: 'line', source: 'bk', filter: pistes, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 16, 5], 'line-opacity': ['case', ['get', 'open'], 0.95, 0.35] } });
  map.addLayer({ id: 'bk-lift', type: 'line', source: 'bk', filter: liftsF, paint: { 'line-color': LIFT_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 3], 'line-dasharray': [3, 1.5] } });
  map.addLayer({ id: 'bk-station', type: 'circle', source: 'bk', filter: ['==', ['get', 'kind'], 'station'], paint: { 'circle-radius': 4, 'circle-color': '#d8d8d4', 'circle-stroke-color': '#111', 'circle-stroke-width': 1.5, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'bk-lift-label', type: 'symbol', source: 'bk', filter: ['all', liftsF, ['any', ['has', 'ref'], ['has', 'name']]], layout: { 'symbol-placement': 'line-center', 'text-field': ['coalesce', ['get', 'ref'], ['get', 'name']], 'text-size': 11, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'] }, paint: { 'text-color': '#111', 'text-halo-color': LIFT_COLOR, 'text-halo-width': 3 } });
  map.addSource('bk-cabins', { type: 'geojson', data: cabinGeo() });
  map.addLayer({ id: 'bk-cabin', type: 'circle', source: 'bk-cabins', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 16, 4], 'circle-color': ['case', ['get', 'hold'], '#e5352b', '#ffffff'], 'circle-pitch-alignment': 'map' } });

  map.on('click', 'bk-piste', (e) => {
    const p = e.features[0].properties;
    const len = Math.round(measure(e.features[0].geometry.coordinates).length);
    popup(e.lngLat, `<h4>${p.name || (p.ref ? `Piste ${p.ref}` : 'Piste')}</h4>
      <div class="lns"><i style="background:${p.color}">${DIFF[p.diff].label}</i></div>
      <div class="row">Status <b class="${p.open === 'false' || p.open === false ? 'bad' : ''}">${p.open === false || p.open === 'false' ? 'closed' : 'open'}</b></div>
      ${p.grooming ? `<div class="row">Grooming <b>${p.grooming}</b></div>` : ''}
      <div class="row">Segment length <b>${len} m</b></div>`);
  });
  map.on('click', 'bk-lift', (e) => {
    const l = lifts.find((x) => String(x.key) === String(e.features[0].properties.key));
    if (l) popup(e.lngLat, liftPopup(l));
  });
  for (const id of ['bk-piste', 'bk-lift']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
  ready = true;
}

const popup = (at, html) => new mapboxgl.Popup({ offset: 10 }).setLngLat(at).setHTML(`<div class="pop">${html}</div>`).addTo(map);
function liftPopup(l) {
  return `<h4>${liftName(l)}</h4><div class="lns"><i style="background:${LIFT_COLOR}">${l.type.replace('_', ' ')}</i></div>
    <div class="row">Status <b class="${l.hold ? 'bad' : ''}">${l.hold ? 'wind hold' : 'running'}</b></div>
    <div class="row">Queue <b class="${l.queue > 12 ? 'bad' : ''}">${Math.round(l.queue)} min</b></div>
    <div class="row">Wind at top <b>${l.wind.toFixed(1)} m/s</b></div>
    <div class="row">Length <b>${Math.round(l.geo.length)} m</b></div>`;
}

/* ---------- panels ---------- */
function renderLegend() {
  const count = {};
  for (const f of data?.features || []) if (f.properties.kind === 'piste') count[f.properties.diff] = (count[f.properties.diff] || 0) + 1;
  $('[data-lines]').innerHTML = LEGEND.filter((d) => count[d]).map((d) => `<button data-diff="${d}" aria-pressed="${!hiddenDiff.has(d)}"><span class="sw" style="border-color:${DIFF[d].color}"></span><b>${count[d]}</b><span class="l">${DIFF[d].label} runs</span></button>`).join('')
    + `<button data-diff="lift" aria-pressed="${!hiddenDiff.has('lift')}"><span class="sw dash" style="border-color:${LIFT_COLOR}"></span><b>${lifts.length}</b><span class="l">Lifts</span></button>`
    + (resort.note ? `<p class="note">${resort.note}</p>` : '');
}
function applyFilter() {
  const shown = LEGEND.filter((d) => !hiddenDiff.has(d));
  const f = ['all', ['==', ['get', 'kind'], 'piste'], ['in', ['get', 'diff'], ['literal', shown]]];
  for (const id of ['bk-piste-glow', 'bk-piste']) map.setFilter(id, f);
  map.setFilter('bk-piste-case', ['all', f, ['==', ['get', 'diff'], 'advanced']]);
  for (const id of ['bk-lift', 'bk-lift-label', 'bk-cabin', 'bk-station']) map.setLayoutProperty(id, 'visibility', hiddenDiff.has('lift') ? 'none' : 'visible');
}

function renderPerf() {
  const top = [...lifts].filter((l) => l.type === 'chair_lift' && (l.ref || l.name)).sort((a, b) => b.geo.length - a.geo.length).slice(0, 4);
  $('[data-perf]').innerHTML = top.map((l) => {
    const max = Math.max(15, ...l.hist);
    const v = l.hist[l.hist.length - 1];
    return `<div class="col"><span>L${l.ref || l.name}</span><div class="bars">${l.hist.map((x) => `<i class="${x > 12 ? 'late' : ''}" style="height:${(x / max) * 100}%"></i>`).join('')}</div>
      <span class="v${v > 12 ? ' late' : ''}">${l.hold ? 'hold' : `${Math.round(v)}min`}</span></div>`;
  }).join('');
}

// Skiers on the mountain + lift rides per hour.
const hourNow = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Kyiv' }).format(new Date()));
const profile = (h) => 900 + 5200 * Math.exp(-((h - 11.5) ** 2) / 6) + 2600 * Math.exp(-((h - 14.5) ** 2) / 4);
const buckets = [];
for (let k = 5; k >= 0; k--) {
  const h = (hourNow - k + 24) % 24, base = profile(h);
  buckets.push({ h, base, pts: Array.from({ length: k === 0 ? 14 : 40 }, () => base * rand(0.85, 1.15)), lastWeek: base * rand(0.9, 1.1), done: k > 0 });
}
let skiers = 18420;
function renderVolume() {
  const s = fmt(skiers), cut = s.lastIndexOf(',');
  $('[data-vol-hi]').textContent = cut > 0 ? s.slice(0, cut) : s;
  $('[data-vol-lo]').textContent = cut > 0 ? s.slice(cut) : '';
  drawChart(buckets);
}

function step() {
  for (const l of lifts) {
    const limit = WIND_LIMIT[l.type] || 99;
    l.wind = clamp(l.wind + rand(-0.8, 0.85), 2, 22);
    if (!l.hold && l.wind > limit) l.hold = true;
    else if (l.hold && l.wind < limit - 3) l.hold = false;
    l.queue = l.hold ? 0 : clamp(l.queue + rand(-1.2, 1.3) + (l.queue > 18 ? -2 : 0), 0, 25);
    l.hist.push(l.queue); l.hist.shift();
  }
  skiers = clamp(skiers + rand(-60, 75), 9000, 26000);
  const cur = buckets[buckets.length - 1];
  cur.pts.push(cur.base * rand(0.85, 1.15));
  if (cur.pts.length >= 40) {
    cur.done = true; buckets.shift();
    const h = (cur.h + 1) % 24, base = profile(h);
    buckets.push({ h, base, pts: [base], lastWeek: base * rand(0.9, 1.1), done: false });
  }
}

/* ---------- legend filter ---------- */
$('[data-lines]').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-diff]');
  if (!b) return;
  const d = b.dataset.diff;
  hiddenDiff.has(d) ? hiddenDiff.delete(d) : hiddenDiff.add(d);
  b.setAttribute('aria-pressed', String(!hiddenDiff.has(d)));
  if (ready) applyFilter();
});



/* ---------- controls ---------- */
let spin = false;
$('.ctrls').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !map) return;
  if (b.dataset.act === '3d') {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    map.setTerrain(on ? { source: 'dem', exaggeration: 1.45 } : null);
    map.easeTo({ pitch: on ? VIEW.pitch : 0, duration: 900 });
  } else if (b.dataset.act === 'spin') {
    spin = !spin;
    b.setAttribute('aria-pressed', String(spin));
  } else {
    map.flyTo({ ...VIEW, duration: 1600 });
  }
});

/* ---------- chart ---------- */
const canvas = $('[data-chart]');
function drawChart(bk = buckets) {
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

/* ---------- loop ---------- */
const clockEl = $('[data-clock]');
const clockFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Kyiv' });
const showClock = () => (clockEl.textContent = clockFmt.format(new Date()));
setInterval(showClock, 1000);
showClock();

let last = performance.now(), lastData = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (ready) {
    for (const c of cabins) if (!c.lift.hold) c.s += (LIFT_SPEED[c.lift.type] || 4) * 6 * dt;
    if (now - lastData > 50) { map.getSource('bk-cabins').setData(cabinGeo()); lastData = now; }
    if (spin && !map.isMoving()) map.setBearing(map.getBearing() + dt * 4);
  }
  requestAnimationFrame(frame);
}

function tick() {
  step();
  renderPerf();
  renderVolume();
}

/* ---------- resort switcher ---------- */
const resortsEl = $('[data-resorts]');
function renderResorts() {
  resortsEl.innerHTML = RESORTS.map((r) => `<button role="tab" data-resort="${r.id}" aria-selected="${r.id === resort.id}">${r.name}</button>`).join('');
  document.querySelectorAll('[data-resort-name]').forEach((el) => (el.textContent = resort.name));
  document.title = `${resort.name} Ski Map`;
}
renderResorts();
resortsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-resort]');
  if (b && b.dataset.resort !== resort.id) switchResort(b.dataset.resort);
});
async function switchResort(id) {
  resort = pickResort(id);
  VIEW = resort.view || VIEW;
  renderResorts();
  const url = new URL(location.href);
  if (resort.id === RESORTS[0].id) url.searchParams.delete('resort'); else url.searchParams.set('resort', resort.id);
  history.replaceState(null, '', url);
  const mine = (loading = load(resort));
  try { await mine; } catch (err) { if (loading === mine) showLoadError(err); return; }
  if (loading !== mine) return; // a newer switch won
  renderLegend();
  if (ready) {
    map.getSource('bk').setData(data);
    map.getSource('bk-cabins').setData(cabinGeo());
    applyFilter();
  }
  map?.flyTo({ ...VIEW, duration: 2200, essential: true });
  tick();
}
const showLoadError = (err) => ($('[data-lines]').innerHTML = `<span class="l" style="padding:8px 10px">Could not load pistes: ${err.message}</span>`);

load().then(() => {
  renderLegend();
  if (map && resort.view !== VIEW) map.jumpTo(VIEW);
  if (styleReady) { addLayers(); applyFilter(); }
  tick();
  setInterval(tick, 2000);
  requestAnimationFrame(frame);
}).catch(showLoadError);
