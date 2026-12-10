// Ski map (Bukovel, Drahobrat, GORO): real pistes and lifts from OpenStreetMap (pistes.geojson, ODbL) on a 3D
// Mapbox map, with simulated lift status (wind holds, queues) in the lift popups.

// Mapbox token comes from MAPBOX_TOKEN: the Actions secret on deploy, .env locally (via serve.py).
const config = await import('../config.js').then((m) => m.default || {}, () => ({}));
const TOKEN = config.MAPBOX_TOKEN || '';

import { buildGraph, findRoute, nearestNode } from './route.js';
import { LIFT_3D, liftParts, cabinParts, lampParts } from './lifts3d.js';
import { createWinter } from './winter.js';
import { createDay } from './day.js';

const $ = (s) => document.querySelector(s);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// One map, several resorts. Data: OpenStreetMap via scripts/osm_pistes.py. `view` is optional:
// without it the camera frames the resort's runs and looks up its longest lift.
const RESORTS = [
  { id: 'bukovel', name: 'Bukovel', file: './pistes.geojson', view: { center: [24.396, 48.361], zoom: 13.2, pitch: 60, bearing: 160 },
    links: [['Ski passes & prices', 'https://bukovel.com/en/skipass'], ['Live webcams', 'https://bukovel.com/en/cams'], ['Official website', 'https://bukovel.com/en']] },
  { id: 'drahobrat', name: 'Drahobrat', file: './resorts/drahobrat.geojson',
    about: 'Lifts here belong to several hotels and operators, so there is no single official site or ski pass.',
    links: [['Snow forecast', 'https://www.snow-forecast.com/resorts/Drahobrat']] },
  { id: 'goro', name: 'GORO', file: './resorts/goro.geojson', note: 'GORO Mountain Resort is under construction. The map shows what OpenStreetMap has today.',
    about: 'Being built on the old Zakhar Berkut slopes near Slavske. No ski passes on sale yet.',
    links: [['Official website', 'https://www.gororesort.com/en.html'], ['About the project', 'https://okko-group.com.ua/en/companies/goro-mountain-resort']] },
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
let map, winter = null;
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
  winter = createWinter(map);
} catch (err) {
  showFail(err.message);
}

function showFail(msg) {
  const el = $('[data-fail]');
  el.hidden = false;
  el.textContent = `Map unavailable: ${msg}`;
}

let styleReady = false;
function setupMap() {
  styleReady = true;
  map.setTerrain({ source: 'dem', exaggeration: 1.45 });
  map.setFog({ range: [1, 9], color: '#1a1c1f', 'high-color': '#24272c', 'horizon-blend': 0.12, 'space-color': '#0d0e0f', 'star-intensity': 0 });
  applySnow();
  applyLight();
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
        wind: rand(4, 12), hold: false, riders: 0,
      };
      p.key = String(l.key);
      l.pointAt = (d) => pointAt(geo, d);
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
  build3D();
  winter?.setResort({ id: r.id, data, lifts, view: VIEW });
  return data;
}

/* ---------- 3D lifts and lamps ---------- */
const empty = () => ({ type: 'FeatureCollection', features: [] });
let solids3d = empty(), cables3d = empty();
function build3D() {
  const solids = [], spans = [];
  for (const l of lifts) {
    const p = liftParts(l);
    solids.push(...p.solids);
    spans.push(...p.spans);
  }
  solids.push(...lampParts(data.features));
  solids3d = { type: 'FeatureCollection', features: solids };
  cables3d = { type: 'FeatureCollection', features: spans };
}
function chairGeo() {
  const features = [];
  for (const c of cabins) if (LIFT_3D[c.lift.type]?.cabin) features.push(...cabinParts(c.lift, c.s, c.lift.hold));
  return { type: 'FeatureCollection', features };
}

// Frame the runs and lifts, looking uphill along the longest lift (OSM draws lifts bottom to top).
function autoView(d) {
  const pts = d.features.filter((f) => f.properties.kind !== 'station').flatMap((f) => (f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.type === 'LineString' ? f.geometry.coordinates : []));
  if (!pts.length) return RESORTS[0].view;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const lng = (Math.min(...xs) + Math.max(...xs)) / 2, lat = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max((Math.max(...xs) - Math.min(...xs)) * Math.cos((lat * Math.PI) / 180), Math.max(...ys) - Math.min(...ys), 0.004);
  const zoom = clamp(Math.log2(360 / span) - 0.4, 11, 15.5);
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
    features: cabins.map((c) => ({ type: 'Feature', properties: { hold: c.lift.hold, flat: !LIFT_3D[c.lift.type]?.cabin }, geometry: { type: 'Point', coordinates: pointAt(c.lift.geo, c.s % c.lift.geo.length) } })),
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
  // Wide invisible lines so runs and lifts are easy to tap on a phone.
  map.addLayer({ id: 'bk-piste-hit', type: 'line', source: 'bk', filter: pistes, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 } });
  map.addLayer({ id: 'bk-lift-hit', type: 'line', source: 'bk', filter: liftsF, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 } });
  map.addSource('bk-cabins', { type: 'geojson', data: cabinGeo() });
  // Close up, chairs and gondolas become 3D (below); their flat dots fade out.
  map.addLayer({ id: 'bk-cabin', type: 'circle', source: 'bk-cabins', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 16, 4], 'circle-color': ['case', ['get', 'hold'], '#e5352b', '#ffffff'], 'circle-pitch-alignment': 'map', 'circle-opacity': ['step', ['zoom'], 1, 14, ['case', ['get', 'flat'], 1, 0]] } });
  map.addSource('lift-3d', { type: 'geojson', data: solids3d });
  map.addSource('cables', { type: 'geojson', data: cables3d, lineMetrics: true });
  map.addSource('chairs-3d', { type: 'geojson', data: empty() });
  map.addLayer({ id: 'cable', type: 'line', source: 'cables', minzoom: 13, layout: { 'line-elevation-reference': 'ground', 'line-z-offset': ['-', ['get', 'h'], ['*', 4, ['get', 'sag'], ['line-progress'], ['-', 1, ['line-progress']]]], 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#cfcfca', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.5, 15, 1.2, 18, 2.5], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.9] } });
  map.addLayer({ id: 'pylon-3d', type: 'fill-extrusion', source: 'lift-3d', minzoom: 13, filter: ['all', ['!', ['has', 'part']], ['==', ['geometry-type'], 'Polygon']], paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-vertical-gradient': false } });
  map.addLayer({ id: 'lamp-glow', type: 'circle', source: 'lift-3d', minzoom: 13, filter: ['==', ['get', 'part'], 'light'], layout: { visibility: 'none' }, paint: { 'circle-color': '#ffc85a', 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 13, 3, 17, 48, 19, 190], 'circle-blur': 1, 'circle-opacity': 0.4, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'lamp-3d', type: 'fill-extrusion', source: 'lift-3d', minzoom: 13, filter: ['all', ['has', 'part'], ['==', ['geometry-type'], 'Polygon']], paint: { 'fill-extrusion-color': ['match', ['get', 'part'], 'head', '#6b6f75', '#5b5f66'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-vertical-gradient': false } });
  map.addLayer({ id: 'chair-3d', type: 'fill-extrusion', source: 'chairs-3d', minzoom: 14, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-vertical-gradient': false } });

  // One tap handler: of the runs and lifts near the tap, open the one whose line is closest.
  map.on('click', (e) => {
    if (routeOn) return;
    const { x, y } = e.point, r = 14;
    const hits = map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ['bk-piste-hit', 'bk-lift-hit'] });
    let best = null, bd = Infinity;
    for (const f of hits) {
      const d = pxDist(e.point, f.geometry.coordinates);
      if (d < bd) { bd = d; best = f; }
    }
    if (!best) return;
    const p = best.properties, coords = best.geometry.coordinates;
    if (p.kind === 'lift') {
      const l = lifts.find((x) => String(x.key) === String(p.key));
      if (l) popup(e.lngLat, liftPopup(l) + profileHTML(profile(l.geo.path), LIFT_COLOR));
      return;
    }
    const len = Math.round(measure(coords).length);
    popup(e.lngLat, `<h4>${p.name || (p.ref ? `Piste ${p.ref}` : 'Piste')}</h4>
      <div class="lns"><i style="background:${p.color}">${DIFF[p.diff].label}</i>${p.lit === true || p.lit === 'true' ? '<i style="background:#ffc14d">lit at night</i>' : ''}</div>
      <div class="row">Status <b class="${p.open === 'false' || p.open === false ? 'bad' : ''}">${p.open === false || p.open === 'false' ? 'closed' : 'open'}</b></div>
      ${p.grooming ? `<div class="row">Grooming <b>${p.grooming}</b></div>` : ''}
      <div class="row">Segment length <b>${len} m</b></div>
      ${profileHTML(profile(coords), p.diff === 'advanced' ? '#f2f2ee' : p.color)}`);
  });
  for (const id of ['bk-piste-hit', 'bk-lift-hit']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
  map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#05202b', 'line-width': 9, 'line-opacity': 0.8 } });
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#46d3ff', 'line-width': 4.5 } });
  map.addLayer({ id: 'route-pts', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': ['match', ['get', 'end'], 'from', '#46d3ff', '#ffffff'], 'circle-stroke-color': '#05202b', 'circle-stroke-width': 2.5, 'circle-pitch-alignment': 'map' } });
  map.on('click', routeClick);
  day.install('route-case');
  winter?.install('route-case');
  winter?.setEnabled(decor);
  ready = true;
  nightShown = null; // the layers are new, so apply the lighting to them even if it hasn't changed
  applyLight();
  winter?.startIntro(VIEW); // slow orbit around the resort when the map opens
}

// Distance in screen pixels from a point to a line given in lng/lat.
function pxDist(pt, coords) {
  let best = Infinity;
  const ps = coords.map((c) => map.project(c));
  for (let i = 1; i < ps.length; i++) {
    const a = ps[i - 1], b = ps[i], dx = b.x - a.x, dy = b.y - a.y;
    const t = clamp(((pt.x - a.x) * dx + (pt.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    best = Math.min(best, Math.hypot(a.x + dx * t - pt.x, a.y + dy * t - pt.y));
  }
  return best;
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
  for (const f of data?.features || []) if (f.properties.kind === 'piste') {
    count[f.properties.diff] = (count[f.properties.diff] || 0) + 1;
    if (f.properties.lit === true || f.properties.lit === 'true') count.lit = (count.lit || 0) + 1;
  }
  $('[data-lines]').innerHTML = LEGEND.filter((d) => count[d]).map((d) => `<button data-diff="${d}" aria-pressed="${!hiddenDiff.has(d)}"><span class="sw" style="border-color:${DIFF[d].color}"></span><b>${count[d]}</b><span class="l">${DIFF[d].label} runs</span></button>`).join('')
    + `<button data-diff="lift" aria-pressed="${!hiddenDiff.has('lift')}"><span class="sw dash" style="border-color:${LIFT_COLOR}"></span><b>${lifts.length}</b><span class="l">Lifts</span></button>`
    + (isNight() ? `<p class="note">☾ ${count.lit ? `${count.lit} run segments lit for night skiing` : 'No runs marked as lit in OpenStreetMap'}</p>` : '')
    + (resort.note ? `<p class="note">${resort.note}</p>` : '');
}
function applyFilter() {
  const shown = LEGEND.filter((d) => !hiddenDiff.has(d));
  const f = ['all', ['==', ['get', 'kind'], 'piste'], ['in', ['get', 'diff'], ['literal', shown]]];
  for (const id of ['bk-piste-glow', 'bk-piste', 'bk-piste-hit']) map.setFilter(id, f);
  map.setFilter('bk-piste-case', ['all', f, ['==', ['get', 'diff'], 'advanced']]);
  for (const id of ['bk-lift', 'bk-lift-hit', 'bk-lift-label', 'bk-cabin', 'bk-station', 'cable', 'pylon-3d', 'chair-3d']) map.setLayoutProperty(id, 'visibility', hiddenDiff.has('lift') ? 'none' : 'visible');
}

function step() {
  // Simulated wind at the lift tops leans toward the real wind (stronger up high).
  if (weather) for (const l of lifts) l.wind += (weather.wind * 1.4 + 1 - l.wind) * 0.35;
  for (const l of lifts) {
    const limit = WIND_LIMIT[l.type] || 99;
    l.wind = clamp(l.wind + rand(-0.8, 0.85), 2, 22);
    if (!l.hold && l.wind > limit) l.hold = true;
    else if (l.hold && l.wind < limit - 3) l.hold = false;
    l.queue = l.hold ? 0 : clamp(l.queue + rand(-1.2, 1.3) + (l.queue > 18 ? -2 : 0), 0, 25);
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



/* ---------- weather (Open-Meteo, no key) ---------- */
// Current conditions at the resort. Snow falls on the map when it really snows there ("auto"),
// and the ❄ button cycles auto → always → off (remembered per browser).
const SNOW_CODES = { 71: 0.45, 73: 0.7, 75: 1, 77: 0.35, 85: 0.6, 86: 1 }; // WMO code → how hard it snows
const WX_ICON = (c) => (c in SNOW_CODES ? '❄' : c >= 95 ? '⛈' : c >= 51 && c <= 67 ? '🌧' : c >= 80 ? '🌦' : c >= 45 && c <= 48 ? '🌫' : c >= 2 ? '☁' : c === 1 ? '🌤' : '☀');
let weather = null; // { temp, code, wind, windDir, snowDepth, fresh, is_day }
const wxCache = {};
async function loadWeather(r = resort) {
  const at = wxCache[r.id];
  if (at && Date.now() - at.t < 10 * 60e3) return at.w;
  const [lng, lat] = (r.view || VIEW).center;
  const q = new URLSearchParams({
    latitude: lat.toFixed(3), longitude: lng.toFixed(3), timezone: 'Europe/Kyiv', wind_speed_unit: 'ms', past_days: '1', forecast_days: '1',
    current: 'temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,snowfall,snow_depth,is_day',
    daily: 'snowfall_sum',
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!res.ok) throw new Error(`weather: HTTP ${res.status}`);
  const j = await res.json();
  const c = j.current;
  const w = {
    temp: c.temperature_2m, code: c.weather_code, wind: c.wind_speed_10m, windDir: c.wind_direction_10m,
    snowfall: c.snowfall, snowDepth: c.snow_depth, isDay: c.is_day === 1,
    fresh: (j.daily?.snowfall_sum || []).reduce((a, b) => a + (b || 0), 0), // cm, yesterday + today
  };
  wxCache[r.id] = { t: Date.now(), w };
  return w;
}
function renderWeather() {
  const el = $('[data-weather]');
  if (!weather) { el.innerHTML = ''; return; }
  const w = weather;
  const parts = [`<span>· ${WX_ICON(w.code)} ${Math.round(w.temp)}°</span>`, `<span>· ${w.wind.toFixed(0)} m/s</span>`];
  if (w.snowDepth) parts.push(`<span class="wx-base">· ${Math.round(w.snowDepth * 100)} cm base</span>`);
  if (w.fresh >= 0.5) parts.push(`<span>· +${Math.round(w.fresh)} cm new</span>`);
  el.innerHTML = parts.join(' ');
  el.title = 'Weather now at the resort (Open-Meteo)';
}
async function refreshWeather() {
  const r = resort;
  try {
    const w = await loadWeather(r);
    if (r !== resort) return;
    weather = w;
  } catch { weather = null; }
  winter?.setWeather(weather);
  renderWeather();
  renderInfo();
  applySnow();
}

/* ---------- snow ---------- */
// Mapbox GL JS falling snow (experimental API since v3.9).
const snowing = () => (weather ? SNOW_CODES[weather.code] || (weather.snowfall > 0 ? 0.4 : 0) : 0);
function snowSpec(k) {
  // Flakes drift with the real wind: azimuth is where the wind blows to, tilt grows with speed.
  const wind = weather?.wind ?? 3, dir = weather ? (weather.windDir + 180) % 360 : 0;
  return {
    density: 0.35 + 0.5 * k, intensity: 0.6 + 0.4 * k, 'flake-size': 0.8, direction: [dir, clamp(20 + wind * 4, 20, 75)],
    color: '#ffffff', opacity: 0.95, 'center-thinning': 0.3,
    vignette: 0.1 + 0.2 * k, 'vignette-color': '#9fb0c2',
  };
}
const SNOW_MODES = ['auto', 'on', 'off'];
let snowMode = 'auto';
try { const m = localStorage.getItem('ski-map:snow-mode'); if (SNOW_MODES.includes(m)) snowMode = m; } catch {}
function applySnow() {
  const k = snowMode === 'on' ? Math.max(snowing(), 0.7) : snowMode === 'off' ? 0 : snowing();
  const b = document.querySelector('[data-act="snow"]');
  if (b) {
    b.setAttribute('aria-pressed', String(k > 0));
    b.dataset.mode = snowMode;
    b.title = snowMode === 'auto' ? `Snow: follows the weather (${k > 0 ? 'snowing now' : 'not snowing now'})` : snowMode === 'on' ? 'Snow: always on' : 'Snow: off';
  }
  if (map?.setSnow && styleReady) map.setSnow(k > 0 ? snowSpec(k) : null);
}
function setSnowMode(m) {
  snowMode = m;
  try { localStorage.setItem('ski-map:snow-mode', m); } catch {}
  applySnow();
}

let toastTimer;
function toast(msg) {
  const el = $('[data-toast]');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 4000);
}

/* ---------- where am I ---------- */
let geo = null;
function locate() {
  if (!map) return;
  if (!geo) {
    geo = new mapboxgl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showUserHeading: true, fitBoundsOptions: { maxZoom: 15.5 } });
    map.addControl(geo, 'top-left'); // its own button stays hidden; ours in .ctrls drives it
    const btn = $('[data-act="locate"]');
    geo.on('trackuserlocationstart', () => btn.setAttribute('aria-pressed', 'true'));
    geo.on('trackuserlocationend', () => btn.setAttribute('aria-pressed', 'false'));
    geo.on('error', (e) => { btn.setAttribute('aria-pressed', 'false'); toast(e.code === 1 ? 'Location is blocked for this site. Allow it in the browser settings.' : 'Could not get your location.'); });
    map.once('idle', () => geo.trigger());
    map.triggerRepaint();
    return;
  }
  geo.trigger();
}

/* ---------- elevation profile ---------- */
// Samples the 3D terrain along a line. Returns null until the terrain tiles there have loaded.
function profile(coords) {
  if (!map?.getTerrain()) return null;
  const l = measure(coords);
  const n = clamp(Math.round(l.length / 15), 8, 120);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const d = (i / n) * l.length;
    const e = map.queryTerrainElevation(pointAt(l, d), { exaggerated: false });
    if (e == null) return null;
    pts.push([d, e]);
  }
  return { pts, length: l.length };
}
function profileHTML(pr, color) {
  if (!pr) return '<div class="row">Elevation <b>zoom in to load</b></div>';
  const es = pr.pts.map((p) => p[1]);
  const lo = Math.min(...es), hi = Math.max(...es);
  const W = 220, H = 54, span = Math.max(hi - lo, 10);
  const xy = pr.pts.map(([d, e]) => `${((d / pr.length) * W).toFixed(1)},${(H - 4 - ((e - lo) / span) * (H - 10)).toFixed(1)}`);
  const drop = hi - lo;
  const grade = pr.length ? Math.round((drop / pr.length) * 100) : 0;
  return `<svg class="prof" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Elevation profile">
      <polygon points="0,${H} ${xy.join(' ')} ${W},${H}" fill="${color}" opacity=".18"/>
      <polyline points="${xy.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="row">Top / bottom <b>${Math.round(hi)} / ${Math.round(lo)} m</b></div>
    <div class="row">Vertical <b>${Math.round(drop)} m · ${grade}% avg</b></div>`;
}

/* ---------- day / night ---------- */
// Lighting follows the real sun at the resort ("auto"); the ☾ button cycles auto → day → night.
// At night unlit runs fade, and lamp posts along runs tagged lit in OpenStreetMap light up.
function sunAltitude(lng, lat, date = new Date()) {
  const rad = Math.PI / 180, d = date / 864e5 - 10957.5; // days since J2000
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = (23.439 - 3.6e-7 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = ((280.16 + 360.9856235 * d) * rad + lng * rad) - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}
const LIGHT_MODES = ['auto', 'day', 'night'];
let lightMode = 'auto';
try { const m = localStorage.getItem('ski-map:light'); if (LIGHT_MODES.includes(m)) lightMode = m; } catch {}
const isNight = () => (lightMode === 'auto' ? sunAltitude(...(resort.view || VIEW).center) < -4 : lightMode === 'night');
let nightShown = null;
function applyLight() {
  const night = isNight();
  const b = $('[data-act="light"]');
  b.textContent = night ? '☾' : '☀';
  b.dataset.mode = lightMode;
  b.setAttribute('aria-pressed', String(lightMode !== 'auto'));
  b.title = lightMode === 'auto' ? `Light: follows the sun (${night ? 'night' : 'day'} now)` : `Light: always ${lightMode}`;
  if (!map || !styleReady || night === nightShown) return;
  nightShown = night;
  winter?.setNight(night);
  map.setPaintProperty('sat', 'raster-brightness-max', night ? 0.3 : 0.78);
  map.setPaintProperty('sat', 'raster-saturation', night ? -0.95 : -0.82);
  map.setPaintProperty('shade', 'hillshade-highlight-color', night ? '#5a6478' : '#ffffff');
  map.setFog({ range: [1, 9], color: night ? '#0b0d12' : '#1a1c1f', 'high-color': night ? '#0d1220' : '#24272c', 'horizon-blend': 0.12, 'space-color': night ? '#05070c' : '#0d0e0f', 'star-intensity': night ? 0.5 : 0 });
  if (!ready) return;
  map.setPaintProperty('bk-piste', 'line-opacity', night ? ['case', ['==', ['get', 'lit'], true], 1, 0.4] : ['case', ['get', 'open'], 0.95, 0.35]);
  map.setPaintProperty('bk-piste-glow', 'line-opacity', night ? 0.08 : 0.22);
  map.setPaintProperty('lamp-3d', 'fill-extrusion-color', ['match', ['get', 'part'], 'head', night ? '#ffe3a1' : '#6b6f75', '#5b5f66']);
  map.setLayoutProperty('lamp-glow', 'visibility', night ? 'visible' : 'none');
  renderLegend();
}
function setLightMode(m) {
  lightMode = m;
  try { localStorage.setItem('ski-map:light', m); } catch {}
  nightShown = null;
  applyLight();
}
setInterval(() => lightMode === 'auto' && applyLight(), 60e3);

/* ---------- resort card ---------- */
const infoEl = $('[data-info]');
function renderInfo() {
  if (infoEl.hidden) return;
  let km = 0, runs = 0, lit = 0;
  for (const f of data?.features || []) {
    const p = f.properties;
    if (p.kind !== 'piste' || f.geometry.type !== 'LineString') continue;
    runs++; km += measure(f.geometry.coordinates).length / 1000;
    if (p.lit === true || p.lit === 'true') lit++;
  }
  const w = weather;
  infoEl.innerHTML = `<div class="route-head"><span>${resort.name}</span><button data-info-close title="Close">✕</button></div>
    ${resort.about ? `<p class="about">${resort.about}</p>` : ''}
    <div class="row">Runs in OpenStreetMap <b>${km.toFixed(1)} km</b></div>
    <div class="row">Lifts <b>${lifts.length}</b></div>
    <div class="row">Night skiing <b>${lit ? `${lit} lit segments` : 'none marked'}</b></div>
    ${w ? `<div class="row">Now <b>${WX_ICON(w.code)} ${Math.round(w.temp)}° · wind ${w.wind.toFixed(0)} m/s</b></div>
    <div class="row">Snow base <b>${w.snowDepth ? `${Math.round(w.snowDepth * 100)} cm` : '—'}${w.fresh >= 0.5 ? ` · +${Math.round(w.fresh)} cm new` : ''}</b></div>` : ''}
    <div class="links">${(resort.links || []).map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t} ↗</a>`).join('')}</div>
    <p class="dim">Lift queues and wind holds in the lift popups are simulated.</p>`;
}
$('[data-act-info]').addEventListener('click', () => { infoEl.hidden = !infoEl.hidden; renderInfo(); });
infoEl.addEventListener('click', (e) => { if (e.target.closest('[data-info-close]')) infoEl.hidden = true; });

/* ---------- my route ---------- */
// Tap a start and a finish; the route uses runs up to the chosen difficulty and the lifts.
let graph = null, routeOn = false, rFrom = -1, rTo = -1, rDiff = 'intermediate';
try { rDiff = localStorage.getItem('ski-map:route-diff') || rDiff; } catch {}
const routeEl = $('[data-route]');
const mins = (s) => `${Math.max(1, Math.round(s / 60))} min`;
const meters = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
function routeUI(status, html = '') {
  routeEl.querySelector('[data-route-status]').innerHTML = status;
  routeEl.querySelector('[data-route-steps]').innerHTML = html;
  routeEl.querySelectorAll('[data-diff-max]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.diffMax === rDiff)));
}
function openRoute() {
  day.close();
  routeOn = true;
  routeEl.hidden = false;
  $('[data-act="route"]').setAttribute('aria-pressed', 'true');
  rFrom = rTo = -1;
  drawRoute(null);
  routeUI('Tap where you start.');
}
function closeRoute() {
  routeOn = false;
  routeEl.hidden = true;
  $('[data-act="route"]')?.setAttribute('aria-pressed', 'false');
  rFrom = rTo = -1;
  drawRoute(null);
}
function drawRoute(r) {
  const src = map?.getSource('route');
  if (!src) return;
  const pts = [[rFrom, 'from'], [rTo, 'to']].filter(([n]) => n >= 0).map(([n, end]) => ({ type: 'Feature', properties: { end }, geometry: { type: 'Point', coordinates: graph.nodes[n] } }));
  const line = r ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.coords } }] : [];
  src.setData({ type: 'FeatureCollection', features: [...line, ...pts] });
}
function routeClick(e) {
  if (!routeOn || !data) return;
  graph ??= buildGraph(data);
  const n = nearestNode(graph, [e.lngLat.lng, e.lngLat.lat]);
  if (n < 0) { toast('Tap closer to a run or a lift.'); return; }
  if (rFrom < 0 || rTo >= 0) { rFrom = n; rTo = -1; drawRoute(null); routeUI('Now tap where you want to get to.'); return; }
  rTo = n;
  planRoute();
}
function planRoute() {
  if (rFrom < 0 || rTo < 0) { routeUI(rFrom < 0 ? 'Tap where you start.' : 'Now tap where you want to get to.'); return; }
  const r = findRoute(graph, rFrom, rTo, rDiff);
  drawRoute(r);
  if (!r) { routeUI(`No connected way there on ${DIFF[rDiff].label.toLowerCase()} runs or easier. Try a harder level or another point. OpenStreetMap may be missing a link.`); return; }
  const lifts = r.steps.filter((s) => s.kind === 'lift').length;
  const walk = r.steps.filter((s) => s.kind === 'walk').reduce((a, s) => a + s.len, 0);
  const rows = r.steps.map((s) => {
    const it = s.item;
    if (s.kind === 'walk') return `<li><span class="ic">🚶</span><span class="nm">Walk</span><span class="mt">${meters(s.len)}</span></li>`;
    if (s.kind === 'lift') return `<li><span class="ic sw dash" style="border-color:${LIFT_COLOR}"></span><span class="nm">${it.name || 'Lift'}</span><span class="mt">${mins(s.time)}</span></li>`;
    const d = DIFF[it.diff] ? it.diff : 'other';
    return `<li><span class="ic sw" style="border-color:${DIFF[d === 'expert' ? 'advanced' : d].color}"></span><span class="nm">${it.name || `${DIFF[d].label} run`}</span><span class="mt">${meters(s.len)}</span></li>`;
  }).join('');
  routeUI(`<b>${mins(r.time)}</b> · ${meters(r.len)} · ${lifts} ${lifts === 1 ? 'lift' : 'lifts'} <span class="dim">(incl. ~3 min queue per lift)</span>${walk > 250 ? `<br><span class="warn">Includes ${meters(walk)} on foot. A harder level may find a lift instead.</span>` : ''}`, `<ol>${rows}</ol>`);
}
routeEl.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.diffMax) { rDiff = b.dataset.diffMax; try { localStorage.setItem('ski-map:route-diff', rDiff); } catch {} planRoute(); }
  else if (b.dataset.routeAct === 'close') closeRoute();
  else if (b.dataset.routeAct === 'clear') openRoute();
});

/* ---------- my day ---------- */
// Records your track and counts runs, lifts and vertical (day.js). ?sim replays a made-up day.
function simRoute() {
  if (!data || !lifts.length) return null;
  const big = lifts.filter((l) => l.type === 'chair_lift' || l.type === 'gondola').sort((a, b) => b.geo.length - a.geo.length)[0] || lifts[0];
  let up = big.geo.path.slice();
  const e0 = map?.queryTerrainElevation(up[0]), e1 = map?.queryTerrainElevation(up[up.length - 1]);
  if (e0 != null && e1 != null && e0 > e1) up.reverse();
  graph ??= buildGraph(data);
  const from = nearestNode(graph, up[up.length - 1]), to = nearestNode(graph, up[0]);
  const down = from >= 0 && to >= 0 ? findRoute(graph, from, to, 'intermediate') || findRoute(graph, from, to, 'advanced') : null;
  const path = down ? [...up, ...down.coords] : [...up, ...up.slice().reverse()];
  path.cutAt = up.length - 1;
  return path;
}
const day = createDay({ map, el: $('[data-day]'), btn: $('[data-act="day"]'), resort: () => resort.id, toast, simRoute, onOpen: closeRoute, beforeMove: () => winter?.stopIntro() });

/* ---------- controls ---------- */
let spin = false;
$('.ctrls').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.act === 'day') { day.toggle(); return; } // works without the map too (offline, no token)
  if (!b || !map) return;
  if (b.dataset.act === '3d') {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    map.setTerrain(on ? { source: 'dem', exaggeration: 1.45 } : null);
    map.easeTo({ pitch: on ? VIEW.pitch : 0, duration: 900 });
  } else if (b.dataset.act === 'snow') {
    setSnowMode(SNOW_MODES[(SNOW_MODES.indexOf(snowMode) + 1) % SNOW_MODES.length]);
  } else if (b.dataset.act === 'route') {
    routeOn ? closeRoute() : openRoute();
  } else if (b.dataset.act === 'light') {
    setLightMode(LIGHT_MODES[(LIGHT_MODES.indexOf(lightMode) + 1) % LIGHT_MODES.length]);
  } else if (b.dataset.act === 'locate') {
    locate();
  } else if (b.dataset.act === 'decor') {
    setDecor(!decor);
  } else if (b.dataset.act === 'spin') {
    spin = !spin;
    b.setAttribute('aria-pressed', String(spin));
  } else {
    winter?.stopIntro();
    map.flyTo({ ...VIEW, duration: 1600 });
  }
});

/* ---------- winter decorations ---------- */
// Trees with garlands, skiers, mist, sky, chimney smoke and New Year fireworks (winter.js). On by default.
let decor = true;
try { decor = localStorage.getItem('ski-map:decor') !== 'off'; } catch {}
function setDecor(on) {
  decor = on;
  try { localStorage.setItem('ski-map:decor', on ? 'on' : 'off'); } catch {}
  $('[data-act="decor"]').setAttribute('aria-pressed', String(on));
  if (ready) winter?.setEnabled(on);
}
$('[data-act="decor"]').setAttribute('aria-pressed', String(decor));
window.addEventListener('winter:newyear', () => toast('Happy New Year! 🎆'));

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
    if (now - lastData > 50) {
      map.getSource('bk-cabins').setData(cabinGeo());
      if (map.getZoom() >= 14) map.getSource('chairs-3d').setData(chairGeo());
      lastData = now;
    }
    if (spin && !map.isMoving()) map.setBearing(map.getBearing() + dt * 4);
  }
  winter?.frame(now);
  requestAnimationFrame(frame);
}

function tick() {
  step();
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
  closeRoute();
  graph = null;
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
  renderInfo();
  if (ready) {
    map.getSource('bk').setData(data);
    map.getSource('bk-cabins').setData(cabinGeo());
    map.getSource('lift-3d').setData(solids3d);
    map.getSource('cables').setData(cables3d);
    map.getSource('chairs-3d').setData(empty());
    applyFilter();
  }
  winter?.stopIntro();
  map?.flyTo({ ...VIEW, duration: 2200, essential: true });
  tick();
  refreshWeather();
  nightShown = null;
  applyLight();
}
const showLoadError = (err) => ($('[data-lines]').innerHTML = `<span class="l" style="padding:8px 10px">Could not load pistes: ${err.message}</span>`);

// Installable app (PWA): the service worker keeps the app and resort data for offline starts.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

setInterval(refreshWeather, 10 * 60e3);
applyLight();
load().then(() => {
  refreshWeather();
  renderLegend();
  if (map && resort.view !== VIEW) map.jumpTo(VIEW);
  if (styleReady) { addLayers(); applyFilter(); }
  tick();
  setInterval(tick, 2000);
  requestAnimationFrame(frame);
}).catch(showLoadError);
