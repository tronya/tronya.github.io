// Ski map (Bukovel, Drahobrat, GORO): real pistes and lifts from OpenStreetMap (pistes.geojson, ODbL) on a 3D
// Mapbox map. Only real data: OpenStreetMap, the terrain, Open-Meteo weather. Nothing is simulated (no queues or lift status).

// Mapbox token comes from MAPBOX_TOKEN: the Actions secret on deploy, .env locally (via serve.py).
const config = await import('../config.js').then((m) => m.default || {}, () => ({}));
const TOKEN = config.MAPBOX_TOKEN || '';

import { buildGraph, findRoute, nearestNode } from './route.js';
import { LIFT_3D, liftParts, cabinParts, lampParts } from './lifts3d.js';
import { createWinter } from './winter.js';
import { createDay } from './day.js';
import { PHONE, DEBUG, createFpsMeter, watchSlow, createDebugOverlay } from './perf.js';
import { T, TN, LANG, LOCALE, setLang, translateDom } from './i18n.js';

translateDom();

const $ = (s) => document.querySelector(s);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// One map, several resorts. Data: OpenStreetMap via scripts/osm_pistes.py. `view` is optional:
// without it the camera frames the resort's runs and looks up its longest lift.
const RESORTS = [
  { id: 'bukovel', name: 'Bukovel', file: './pistes.geojson', view: { center: [24.396, 48.361], zoom: 13.2, pitch: 60, bearing: 160 },
    links: [['Ski passes & prices', 'https://bukovel.com/en/skipass'], ['Live webcams', 'https://bukovel.com/en/cams'], ['Official website', 'https://bukovel.com/en']],
    // Route targets besides runs: places at a lift's bottom or top station, and the two main parkings as OpenStreetMap names them.
    liftPlaces: [
      { name: 'Centre', lift: '2', end: 'bottom' },
      { name: 'Hora Dovha', lift: '12', end: 'top' },
    ],
    places: [
      { name: 'Parking №1', at: [24.41785, 48.35331] },
      { name: 'Parking №2', at: [24.40826, 48.35971] },
    ],
    // Resort webcams, as listed on bukovel.com/en/cams (snapshot images refresh there; the live stream opens on their site).
    cams: [
      { name: 'Lift 5, top station', at: [24.385083, 48.361277], url: 'https://bukovel.com/en/cams/vitiag-5', img: 'https://bukovel.com/media/cams_th/08_full.jpg' },
      { name: 'Lake of Youth', at: [24.403516, 48.368523], url: 'https://bukovel.com/en/cams/kolesu-ogliadu-baseini-akvaparku', img: 'https://bukovel.com/media/cams_th/28_full.jpg' },
    ] },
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
  novice:       { label: T('Novice'),       en: 'Novice',       color: '#8fd18b' },
  easy:         { label: T('Easy'),         en: 'Easy',         color: '#4f8dff' },
  intermediate: { label: T('Intermediate'), en: 'Intermediate', color: '#ff5a4f' },
  advanced:     { label: T('Advanced'),     en: 'Advanced',     color: '#f2f2ee' }, // black runs, drawn light on the dark map
  expert:       { label: T('Expert'),       en: 'Expert',       color: '#f2f2ee' },
  freeride:     { label: T('Freeride'),     en: 'Freeride',     color: '#e98a4f' },
  other:        { label: T('Other'),        en: 'Other',        color: '#9a9a96' },
};
const LEGEND = ['novice', 'easy', 'intermediate', 'advanced', 'other'];
const LIFT_COLOR = '#d9c84a';
// Lite mode (slow phones, see perf.js): no antialiasing. Turned on automatically (it also switches buildings and decorations off).
let lite = false;
try { lite = localStorage.getItem('ski-map:lite') === 'on'; } catch {}
// On/off settings from the menu, remembered per browser.
const setting = (k, def) => { try { const v = localStorage.getItem(`ski-map:${k}`); return v == null ? def : v === 'on'; } catch { return def; } };
const saveSetting = (k, on) => { try { localStorage.setItem(`ski-map:${k}`, on ? 'on' : 'off'); } catch {} };
const BLD_OPACITY = ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.92];
let buildingsOn = setting('buildings', true), lifts3dOn = setting('lifts3d', true);
let menuReady = false; // the menu below draws itself once all the settings it shows exist
const CABIN_MS = PHONE ? 200 : 100; // how often moving cabins are sent to the map (each send redraws it)
const BLD_DAY = '#d8d6d0', BLD_NIGHT = '#59606d';
const CABIN_SPACING = { gondola: 140, chair_lift: 60, mixed_lift: 80, drag_lift: 45, 't-bar': 45, platter: 45, magic_carpet: 25, rope_tow: 30 };
const LIFT_SPEED = { gondola: 5, chair_lift: 4.5, mixed_lift: 5, drag_lift: 3, 't-bar': 3, platter: 3, magic_carpet: 1, rope_tow: 2 };
const WIND_LIMIT = { gondola: 18, chair_lift: 15, mixed_lift: 16 };


/* ---------- map ---------- */
let map, winter = null;
const fps = createFpsMeter();
try {
  if (!window.mapboxgl) throw new Error(T('Mapbox GL JS did not load.'));
  if (!TOKEN) throw new Error(T('No Mapbox token. Set MAPBOX_TOKEN in .env (locally) or in the repo Actions secrets.'));
  mapboxgl.accessToken = TOKEN;
  if (!mapboxgl.supported || !mapboxgl.supported()) throw new Error(T('WebGL is not available in this browser.'));
  map = new mapboxgl.Map({
    container: 'map',
    ...VIEW,
    antialias: !PHONE && !lite,
    style: {
      version: 8,
      glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
      sources: {
        sat: { type: 'raster', url: 'mapbox://mapbox.satellite', tileSize: 512 },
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
        // OSM buildings from Mapbox Streets, extruded to their height (taller default where OSM has none), snowy roofs.
        { id: 'buildings', type: 'fill-extrusion', source: 'streets', 'source-layer': 'building', minzoom: 13, filter: ['all', ['!=', ['get', 'underground'], 'true'], ['!=', ['get', 'extrude'], 'false']], paint: { 'fill-extrusion-color': BLD_DAY, 'fill-extrusion-height': ['coalesce', ['get', 'height'], 7], 'fill-extrusion-base': ['coalesce', ['get', 'min_height'], 0], 'fill-extrusion-opacity': BLD_OPACITY, 'fill-extrusion-vertical-gradient': true, 'fill-extrusion-ambient-occlusion-intensity': 0.35 }, layout: { visibility: buildingsOn ? 'visible' : 'none' } },
        { id: 'places', type: 'symbol', source: 'streets', 'source-layer': 'place_label', filter: ['match', ['get', 'type'], ['city', 'town', 'village'], true, false], layout: { 'text-field': ['coalesce', ['get', LANG === 'uk' ? 'name_uk' : 'name_en'], ['get', 'name']], 'text-size': 11, 'text-font': ['DIN Pro Regular', 'Arial Unicode MS Regular'], 'text-offset': [0, 1.6] }, paint: { 'text-color': '#cfcfca', 'text-halo-color': 'rgba(0,0,0,.7)', 'text-halo-width': 1.2, 'text-opacity': 0.75 } },
      ],
    },
  });
  map.on('error', (e) => {
    const msg = String(e?.error?.message || '');
    if (/401|403|access token|Unauthorized|Forbidden/i.test(msg)) showFail(T('Mapbox refused the token. Check that it is valid and allowed for this URL.'));
  });
  map.on('style.load', setupMap);
  winter = createWinter(map);
  createDebugOverlay(map, fps);
  if (DEBUG) window.skiMap = map; // for poking at it from the console
  watchSlow({ meter: fps, isBusy: () => !ready || map.isMoving() || winter?.introRunning, onSlow: goLite });
} catch (err) {
  showFail(err.message);
}

function showFail(msg) {
  const el = $('[data-fail]');
  el.hidden = false;
  el.textContent = T('Map unavailable: {msg}', { msg });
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
const liftName = (l) => { const n = l.name || l.ref; return !n ? T('Lift {n}', { n: l.key }) : /^\d+\w?$/.test(n) ? T('Lift {n}', { n }) : n; };

const cache = {};
async function load(r = resort) {
  if (!cache[r.id]) {
    const res = await fetch(r.file);
    if (!res.ok) throw new Error(`${r.file.split('/').pop()}: HTTP ${res.status}`);
    cache[r.id] = await res.json();
  }
  data = cache[r.id];
  numberRuns(data);
  lifts.length = 0;
  cabins.length = 0;
  let n = 0;
  for (const f of data.features) {
    const p = f.properties;
    if (p.kind === 'piste' || p.kind === 'piste-area') {
      p.diff = diffOf(p) || 'other';
      if (p.piste_type && p.piste_type !== 'downhill') p.diff = 'other';
      p.color = DIFF[p.diff].color;
    }
    if (p.kind === 'lift' && p.lift_type === 'zip_line') p.kind = 'zipline'; // not a ski lift
    if (p.kind === 'lift' && f.geometry.type === 'LineString') {
      const geo = measure(f.geometry.coordinates);
      const type = p.lift_type || 'chair_lift';
      const l = {
        key: p.ref || p.name || p.osm_id || ++n, name: p.name, ref: p.ref, type, geo,
        capacity: p.capacity, occupancy: p.occupancy, hold: false,
      };
      p.key = String(l.key);
      l.pointAt = (d) => pointAt(geo, d);
      lifts.push(l);
      const gap = CABIN_SPACING[type] || 60;
      const count = clamp(Math.round(geo.length / gap), 2, 40);
      for (let i = 0; i < count; i++) cabins.push({ lift: l, s: (i / count) * geo.length });
    }
  }
  if (!r.view) VIEW = autoView(data);
  build3D();
  winter?.setResort({ id: r.id, data, lifts, view: VIEW });
  placeCams(r);
  return data;
}

/* ---------- run numbers ---------- */
// Every run gets a number to find and follow it by. The resort's own number (OSM ref, or a short name like "E")
// where OpenStreetMap has it, written in Latin letters; otherwise "#1", "#2"... in OSM id order (stable between visits).
// Runs that OSM maps as an area (a closed outline) become a faint fill: as a line the outline looked like 2–3 parallel runs.
const LATIN = { А: 'A', В: 'B', С: 'C', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', Т: 'T', Х: 'X', І: 'I' };
const latin = (s) => String(s).trim().replace(/[АВСЕКМНОРТХІ]/g, (c) => LATIN[c]);
const osmNum = (f) => parseInt(String(f.properties.osm_id || '').split('/')[1], 10) || 0;
function numberRuns(d) {
  if (d.numbered) return;
  d.numbered = true;
  const runs = [];
  for (const f of d.features) {
    if (f.properties.kind !== 'piste' || f.geometry.type !== 'LineString') continue;
    const c = f.geometry.coordinates, a = c[0], b = c[c.length - 1];
    if (c.length > 3 && a[0] === b[0] && a[1] === b[1]) { f.properties.kind = 'piste-area'; f.geometry = { type: 'Polygon', coordinates: [c] }; }
    else runs.push(f);
  }
  let n = 0;
  for (const f of runs.sort((x, y) => osmNum(x) - osmNum(y))) {
    const p = f.properties, nm = p.name?.trim();
    const code = p.ref || (nm && /^[0-9A-ZА-ЯІЇЄ*/]{1,9}$/u.test(nm) ? nm : null); // short codes like "E" or "1E/2A"
    p.label = code ? latin(code) : `#${++n}`;
  }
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
  // One clear line per run (wider than before); runs mapped as areas are a faint fill under them.
  map.addLayer({ id: 'bk-piste-area', type: 'fill', source: 'bk', filter: ['==', ['get', 'kind'], 'piste-area'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.1 } });
  map.addLayer({ id: 'bk-piste-case', type: 'line', source: 'bk', filter: ['all', pistes, ['==', ['get', 'diff'], 'advanced']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#111', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 5, 14, 8, 16, 12] } });
  map.addLayer({ id: 'bk-piste', type: 'line', source: 'bk', filter: pistes, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 14, 5.5, 16, 9], 'line-opacity': 0.95 } });
  map.addLayer({ id: 'bk-lift', type: 'line', source: 'bk', filter: liftsF, paint: { 'line-color': LIFT_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 3], 'line-dasharray': [3, 1.5] } });
  map.addLayer({ id: 'bk-station', type: 'circle', source: 'bk', filter: ['==', ['get', 'kind'], 'station'], paint: { 'circle-radius': 4, 'circle-color': '#d8d8d4', 'circle-stroke-color': '#111', 'circle-stroke-width': 1.5, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'bk-lift-label', type: 'symbol', source: 'bk', filter: ['all', liftsF, ['any', ['has', 'ref'], ['has', 'name']]], layout: { 'symbol-placement': 'line-center', 'text-field': ['coalesce', ['get', 'ref'], ['get', 'name']], 'text-size': 11, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'] }, paint: { 'text-color': '#111', 'text-halo-color': LIFT_COLOR, 'text-halo-width': 3 } });
  // Run numbers along the runs, as small badges in the run's colour.
  map.addLayer({ id: 'bk-piste-label', type: 'symbol', source: 'bk', minzoom: 13, filter: pistes, layout: { 'symbol-placement': 'line', 'symbol-spacing': 280, 'text-field': ['get', 'label'], 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 16, 13], 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-keep-upright': true, 'text-padding': 4 }, paint: { 'text-color': '#111', 'text-halo-color': ['get', 'color'], 'text-halo-width': 2.6 } });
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
    popup(e.lngLat, `<h4>${T('Run {n}', { n: p.label })}${p.name && p.name !== p.label ? ` · ${p.name}` : ''}</h4>
      <div class="lns"><i style="background:${p.color}">${DIFF[p.diff].label}</i>${p.lit === true || p.lit === 'true' ? `<i style="background:#ffc14d">${T('lit at night')}</i>` : ''}</div>
      ${p.grooming ? `<div class="row">${T('Grooming')} <b>${p.grooming}</b></div>` : ''}
      <div class="row">${T('Segment length')} <b>${T('{n} m', { n: len })}</b></div>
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
let lastPop = null; // one popup at a time
const popup = (at, html) => { lastPop?.remove(); return (lastPop = new mapboxgl.Popup({ offset: 10 }).setLngLat(at).setHTML(`<div class="pop">${html}</div>`).addTo(map)); };
function liftPopup(l) {
  return `<h4>${liftName(l)}</h4><div class="lns"><i style="background:${LIFT_COLOR}">${liftType(l)}</i></div>
    <div class="row">${T('Length')} <b>${T('{n} m', { n: Math.round(l.geo.length) })}</b></div>
    ${l.capacity ? `<div class="row">${T('Capacity')} <b>${T('{n} people/h', { n: l.capacity })}</b></div>` : ''}
    ${l.occupancy ? `<div class="row">${T('Seats')} <b>${l.occupancy}</b></div>` : ''}`;
}
function liftType(l) {
  return T(l.type.replace(/_/g, ' '));
}

/* ---------- panels ---------- */
function renderLegend() {
  const count = {};
  for (const f of data?.features || []) if (f.properties.kind === 'piste') {
    count[f.properties.diff] = (count[f.properties.diff] || 0) + 1;
    if (f.properties.lit === true || f.properties.lit === 'true') count.lit = (count.lit || 0) + 1;
  }
  const html = LEGEND.filter((d) => count[d]).map((d) => `<button data-diff="${d}" aria-pressed="${!hiddenDiff.has(d)}"><span class="sw" style="border-color:${DIFF[d].color}"></span><b>${count[d]}</b><span class="l">${T(`${DIFF[d].en} runs`)}</span></button>`).join('')
    + `<button data-diff="lift" aria-pressed="${!hiddenDiff.has('lift')}"><span class="sw dash" style="border-color:${LIFT_COLOR}"></span><b>${lifts.length}</b><span class="l">${T('Lifts')}</span></button>`
    + (isNight() ? `<p class="note">${count.lit ? T('☾ {n} run segments lit for night skiing', { n: count.lit }) : `☾ ${T('No runs marked as lit in OpenStreetMap')}`}</p>` : '')
    + (resort.note ? `<p class="note">${T(resort.note)}</p>` : '');
  $('[data-lines]').innerHTML = html;
  $('[data-lines-m]').innerHTML = html;
  renderSheet();
}
function applyFilter() {
  const shown = LEGEND.filter((d) => !hiddenDiff.has(d));
  const f = ['all', ['==', ['get', 'kind'], 'piste'], ['in', ['get', 'diff'], ['literal', shown]]];
  for (const id of ['bk-piste', 'bk-piste-hit', 'bk-piste-label']) map.setFilter(id, f);
  map.setFilter('bk-piste-area', ['all', ['==', ['get', 'kind'], 'piste-area'], ['in', ['get', 'diff'], ['literal', shown]]]);
  map.setFilter('bk-piste-case', ['all', f, ['==', ['get', 'diff'], 'advanced']]);
  const liftsShown = !hiddenDiff.has('lift');
  for (const id of ['bk-lift', 'bk-lift-hit', 'bk-lift-label', 'bk-cabin', 'bk-station']) map.setLayoutProperty(id, 'visibility', liftsShown ? 'visible' : 'none');
  for (const id of ['cable', 'pylon-3d', 'chair-3d', 'lamp-3d']) map.setLayoutProperty(id, 'visibility', liftsShown && lifts3dOn ? 'visible' : 'none');
  map.setLayoutProperty('lamp-glow', 'visibility', liftsShown && lifts3dOn && isNight() ? 'visible' : 'none');
  // Without 3D lifts the flat cabin dots stay at every zoom.
  map.setPaintProperty('bk-cabin', 'circle-opacity', lifts3dOn ? ['step', ['zoom'], 1, 14, ['case', ['get', 'flat'], 1, 0]] : 1);
}


/* ---------- legend filter ---------- */
for (const el of [$('[data-lines]'), $('[data-lines-m]')]) el.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-diff]');
  if (!b) return;
  const d = b.dataset.diff;
  hiddenDiff.has(d) ? hiddenDiff.delete(d) : hiddenDiff.add(d);
  document.querySelectorAll(`[data-diff="${d}"]`).forEach((x) => x.setAttribute('aria-pressed', String(!hiddenDiff.has(d))));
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
    latitude: lat.toFixed(3), longitude: lng.toFixed(3), timezone: 'Europe/Kyiv', wind_speed_unit: 'ms', past_days: '1', forecast_days: '4',
    current: 'temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,snowfall,snow_depth,is_day',
    daily: 'snowfall_sum,weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max',
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!res.ok) throw new Error(`weather: HTTP ${res.status}`);
  const j = await res.json();
  const c = j.current;
  const w = {
    temp: c.temperature_2m, code: c.weather_code, wind: c.wind_speed_10m, windDir: c.wind_direction_10m,
    snowfall: c.snowfall, snowDepth: c.snow_depth, isDay: c.is_day === 1,
    fresh: (j.daily?.snowfall_sum || []).slice(0, 2).reduce((a, b) => a + (b || 0), 0), // cm, yesterday + today
    // Today and the next three days (index 0 of the daily lists is yesterday).
    days: (j.daily?.time || []).slice(1).map((date, k) => ({
      date, code: j.daily.weather_code[k + 1], tmax: j.daily.temperature_2m_max[k + 1], tmin: j.daily.temperature_2m_min[k + 1],
      snow: j.daily.snowfall_sum[k + 1] || 0, wind: j.daily.wind_speed_10m_max[k + 1] || 0,
    })),
  };
  wxCache[r.id] = { t: Date.now(), w };
  return w;
}
function renderWeather() {
  const el = $('[data-weather]');
  if (!weather) { el.innerHTML = ''; return; }
  const w = weather;
  const parts = [`<span>· ${WX_ICON(w.code)} ${Math.round(w.temp)}°</span>`, `<span>· ${T('{n} m/s', { n: w.wind.toFixed(0) })}</span>`];
  if (w.snowDepth) parts.push(`<span class="wx-base">· ${T('{n} cm base', { n: Math.round(w.snowDepth * 100) })}</span>`);
  if (w.fresh >= 0.5) parts.push(`<span>· ${T('+{n} cm new', { n: Math.round(w.fresh) })}</span>`);
  el.innerHTML = parts.join(' ');
  el.title = T('Weather now at the resort (Open-Meteo)');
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
  renderSheet();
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
  renderMenu();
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
    geo.on('error', (e) => { btn.setAttribute('aria-pressed', 'false'); toast(e.code === 1 ? T('Location is blocked for this site. Allow it in the browser settings.') : T('Could not get your location.')); });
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
  if (!pr) return `<div class="row">${T('Elevation')} <b>${T('zoom in to load')}</b></div>`;
  const es = pr.pts.map((p) => p[1]);
  const lo = Math.min(...es), hi = Math.max(...es);
  const W = 220, H = 54, span = Math.max(hi - lo, 10);
  const xy = pr.pts.map(([d, e]) => `${((d / pr.length) * W).toFixed(1)},${(H - 4 - ((e - lo) / span) * (H - 10)).toFixed(1)}`);
  const drop = hi - lo;
  const grade = pr.length ? Math.round((drop / pr.length) * 100) : 0;
  return `<svg class="prof" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="Elevation profile">
      <polygon points="0,${H} ${xy.join(' ')} ${W},${H}" fill="${color}" opacity=".18"/>
      <polyline points="${xy.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="row">${T('Top / bottom')} <b>${T('{n} m', { n: `${Math.round(hi)} / ${Math.round(lo)}` })}</b></div>
    <div class="row">${T('Vertical')} <b>${T('{n} m', { n: Math.round(drop) })} · ${T('{n}% avg', { n: grade })}</b></div>`;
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
  renderMenu();
  if (!map || !styleReady || night === nightShown) return;
  nightShown = night;
  winter?.setNight(night);
  map.setPaintProperty('sat', 'raster-brightness-max', night ? 0.3 : 0.78);
  map.setPaintProperty('sat', 'raster-saturation', night ? -0.95 : -0.82);
  map.setPaintProperty('shade', 'hillshade-highlight-color', night ? '#5a6478' : '#ffffff');
  map.setPaintProperty('buildings', 'fill-extrusion-color', night ? BLD_NIGHT : BLD_DAY);
  map.setFog({ range: [1, 9], color: night ? '#0b0d12' : '#1a1c1f', 'high-color': night ? '#0d1220' : '#24272c', 'horizon-blend': 0.12, 'space-color': night ? '#05070c' : '#0d0e0f', 'star-intensity': night ? 0.5 : 0 });
  if (!ready) return;
  map.setPaintProperty('bk-piste', 'line-opacity', night ? ['case', ['==', ['get', 'lit'], true], 1, 0.4] : 0.95);
  map.setPaintProperty('lamp-3d', 'fill-extrusion-color', ['match', ['get', 'part'], 'head', night ? '#ffe3a1' : '#6b6f75', '#5b5f66']);
  map.setLayoutProperty('lamp-glow', 'visibility', night && lifts3dOn && !hiddenDiff.has('lift') ? 'visible' : 'none');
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
  infoEl.innerHTML = `<div class="route-head"><span>${T(resort.name)}</span><button data-info-close title="${T('Close')}">✕</button></div>
    ${resort.about ? `<p class="about">${T(resort.about)}</p>` : ''}
    <div class="row">${T('Runs in OpenStreetMap')} <b>${T('{n} km', { n: km.toFixed(1) })}</b></div>
    <div class="row">${T('Lifts')} <b>${lifts.length}</b></div>
    <div class="row">${T('Night skiing')} <b>${lit ? T('{n} lit segments', { n: lit }) : T('none marked')}</b></div>
    ${w ? `<div class="row">${T('Now')} <b>${WX_ICON(w.code)} ${Math.round(w.temp)}° · ${T('wind')} ${T('{n} m/s', { n: w.wind.toFixed(0) })}</b></div>
    <div class="row">${T('Snow base')} <b>${w.snowDepth ? T('{n} cm', { n: Math.round(w.snowDepth * 100) }) : '—'}${w.fresh >= 0.5 ? ` · ${T('+{n} cm new', { n: Math.round(w.fresh) })}` : ''}</b></div>` : ''}
    <div class="links">${(resort.links || []).map(([label, u]) => `<a href="${u}" target="_blank" rel="noopener">${T(label)} ↗</a>`).join('')}</div>
    <p class="dim">${T('Runs and lifts: OpenStreetMap. Weather: Open-Meteo. There is no open source for lift status or queues, so the map does not show them.')}</p>`;
}
$('[data-act-info]').addEventListener('click', () => { infoEl.hidden = !infoEl.hidden; renderInfo(); });
infoEl.addEventListener('click', (e) => { if (e.target.closest('[data-info-close]')) infoEl.hidden = true; });

/* ---------- my route ---------- */
// From your location (or a tap) to a run by its number, a parking, the centre or a tapped point.
// The route uses runs up to the chosen difficulty and the lifts. Only distances are shown: there is no real data
// for lift waits or speeds. Getting from you to the nearest run or lift is a straight line, not a road.
let graph = null, routeOn = false, rDiff = 'intermediate';
let fromMode = 'gps', fromPt = null, toPt = null, gpsAsked = false;
try { rDiff = localStorage.getItem('ski-map:route-diff') || rDiff; } catch {}
const routeEl = $('[data-route]');
const fromSel = $('[data-route-from]'), toSel = $('[data-route-to]');
const meters = (m) => (m >= 1000 ? T('{n} km', { n: (m / 1000).toFixed(1) }) : T('{n} m', { n: Math.round(m) }));
const gap = (a, b) => measure([a, b]).length;
function routeUI(status, html = '') {
  routeEl.querySelector('[data-route-status]').innerHTML = status;
  routeEl.querySelector('[data-route-steps]').innerHTML = html;
  routeEl.querySelectorAll('[data-diff-max]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.diffMax === rDiff)));
}
// Places to go besides runs: lift stations (OSM draws lifts bottom to top) and named parkings.
function routePlaces() {
  const out = [];
  for (const lp of resort.liftPlaces || []) {
    const l = lifts.find((x) => String(x.ref) === lp.lift);
    if (l) out.push({ name: T(`{name} (${lp.end} of lift {n})`, { name: T(lp.name), n: l.ref }), at: lp.end === 'top' ? l.geo.path[l.geo.path.length - 1] : l.geo.path[0] });
  }
  return out.concat((resort.places || []).map((pl) => ({ ...pl, name: T(pl.name) })));
}
function fillTargets() {
  const keep = toSel.value;
  const places = routePlaces();
  toSel.innerHTML = `<option value="">${T('Choose where to go…')}</option><option value="tap">${T('A point I tap on the map')}</option>`
    + (places.length ? `<optgroup label="${T('Places')}">${places.map((pl, i) => `<option value="place:${i}">${pl.name}</option>`).join('')}</optgroup>` : '')
    + `<optgroup label="${T('Runs (start of the run)')}">${runList().map((r, i) => `<option value="run:${i}">${T('Run {n}', { n: r.label })}${r.name ? ` · ${r.name}` : ''}</option>`).join('')}</optgroup>`;
  if ([...toSel.options].some((o) => o.value === keep)) toSel.value = keep;
}
function askGps() {
  if (!navigator.geolocation) { setFromMode('tap'); toast(T('This browser cannot share your location. Tap where you start.')); return; }
  gpsAsked = true;
  navigator.geolocation.getCurrentPosition(
    (pos) => { if (fromMode !== 'gps') return; fromPt = [pos.coords.longitude, pos.coords.latitude]; planRoute(); },
    (err) => { if (fromMode !== 'gps') return; setFromMode('tap'); toast(err.code === 1 ? T('Location is blocked for this site. Tap where you start.') : T('Could not get your location. Tap where you start.')); },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
  );
}
function setFromMode(m) {
  fromMode = m;
  fromSel.value = m;
  fromPt = null;
  if (m === 'gps') askGps();
  planRoute();
}
function openRoute() {
  day.close();
  routeOn = true;
  routeEl.hidden = false;
  $('[data-act="route"]').setAttribute('aria-pressed', 'true');
  fillTargets();
  toPt = null;
  if (fromMode === 'gps') { fromPt = null; askGps(); }
  planRoute();
}
function closeRoute() {
  routeOn = false;
  routeEl.hidden = true;
  $('[data-act="route"]')?.setAttribute('aria-pressed', 'false');
  drawRoute([], null, null);
}
function drawRoute(coords, a, b) {
  const src = map?.getSource('route');
  if (!src) return;
  const pts = [[a, 'from'], [b, 'to']].filter(([c]) => c).map(([c, end]) => ({ type: 'Feature', properties: { end }, geometry: { type: 'Point', coordinates: c } }));
  const line = coords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] : [];
  src.setData({ type: 'FeatureCollection', features: [...line, ...pts] });
}
function routeClick(e) {
  if (!routeOn || !data) return;
  const at = [e.lngLat.lng, e.lngLat.lat], toTap = toSel.value === 'tap';
  if (fromMode === 'tap' && (!fromPt || (toTap && toPt))) { fromPt = at; if (toTap) toPt = null; }
  else if (toTap) toPt = at;
  else if (fromMode === 'tap') fromPt = at;
  else return;
  planRoute();
}
// Where the chosen target is: graph nodes to reach, and a point to walk on to (places and taps).
function routeTarget() {
  const v = toSel.value;
  if (v.startsWith('run:')) {
    const r = runList()[+v.slice(4)];
    if (!r) return null;
    // A run can start at any of its pieces' first points (OSM draws runs downhill); the route picks the nearest one.
    const nodes = r.segs.map((c) => nearestNode(graph, c[0], 30)).filter((n) => n >= 0);
    return { nodes, at: null, name: T('the start of run {n}', { n: r.label }) };
  }
  const at = v === 'tap' ? toPt : v.startsWith('place:') ? routePlaces()[+v.slice(6)]?.at : null;
  if (!at) return null;
  const n = nearestNode(graph, at, Infinity);
  return { nodes: n >= 0 ? [n] : [], at, name: v === 'tap' ? T('the point you tapped') : routePlaces()[+v.slice(6)].name };
}
function planRoute() {
  if (!routeOn) return;
  if (!data) { routeUI(T('Loading runs…')); return; }
  graph ??= buildGraph(data);
  const v = toSel.value;
  const target = v ? routeTarget() : null;
  const show = (status, html) => { drawRoute([], fromPt, target?.at || null); routeUI(status, html); };
  if (!fromPt) return show(fromMode === 'gps' ? T('Finding where you are…') : T('Tap where you start.'));
  if (!v) return show(T('Choose where to go.'));
  if (!target) return show(v === 'tap' ? T('Now tap where you want to get to.') : T('Choose where to go.'));
  if (!target.nodes.length) return show(T('That run is not connected to the lifts in OpenStreetMap.'));
  const from = nearestNode(graph, fromPt, Infinity);
  const r = findRoute(graph, from, target.nodes, rDiff);
  if (!r) return show(T('No connected way there on {level} runs or easier. Try a harder level. OpenStreetMap may also be missing a link.', { level: DIFF[rDiff].label.toLowerCase() }));
  const walkIn = gap(fromPt, graph.nodes[from]);
  const walkOut = target.at ? gap(graph.nodes[r.end], target.at) : 0;
  const coords = [fromPt, ...r.coords, ...(target.at ? [target.at] : [])];
  drawRoute(coords, fromPt, target.at || graph.nodes[r.end]);
  const nLifts = r.steps.filter((s) => s.kind === 'lift').length;
  const total = walkIn + r.len + walkOut;
  const row = (ic, nm, mt) => `<li>${ic}<span class="nm">${nm}</span><span class="mt">${mt}</span></li>`;
  const rows = [];
  if (walkIn > 15) rows.push(row('<span class="ic">🚶</span>', fromMode === 'gps' ? T('From you to the nearest run or lift') : T('To the nearest run or lift'), meters(walkIn)));
  // Pieces of the same run or lift in a row read as one step; slivers under 20 m between them are dropped.
  const steps = [];
  for (const st of r.steps) {
    const key = st.kind === 'walk' ? 'walk' : `${st.kind}:${stepName(st.item)}`, prev = steps[steps.length - 1];
    if (prev && prev.key === key) prev.len += st.len;
    else if (st.len >= 20 || st.kind === 'lift') steps.push({ ...st, key });
    else if (prev) prev.len += st.len;
  }
  for (const s of steps) {
    const it = s.item;
    if (s.kind === 'walk') rows.push(row('<span class="ic">🚶</span>', T('Walk'), meters(s.len)));
    else if (s.kind === 'lift') rows.push(row(`<span class="ic sw dash" style="border-color:${LIFT_COLOR}"></span>`, stepName(it), meters(s.len)));
    else {
      const d = DIFF[it.diff] ? it.diff : 'other';
      rows.push(row(`<span class="ic sw" style="border-color:${DIFF[d === 'expert' ? 'advanced' : d].color}"></span>`, stepName(it), meters(s.len)));
    }
  }
  if (walkOut > 15) rows.push(row('<span class="ic">🚶</span>', T('To {name}', { name: target.name }), meters(walkOut)));
  if (!target.at) rows.push(row('<span class="ic">⚑</span>', T('You are at {name}', { name: target.name }), ''));
  const far = walkIn > 1500 ? `<br><span class="warn">${T('You are {d} from the nearest run or lift. That part is a straight line, not a road.', { d: meters(walkIn) })}</span>` : '';
  routeUI(`<b>${meters(total)}</b> · ${nLifts} ${TN(nLifts, 'lift')}${far}`, `<ol>${rows.join('')}</ol>`);
  if (map && coords.length > 1) {
    const b = coords.reduce((bb, c) => bb.extend(c), new mapboxgl.LngLatBounds(coords[0], coords[0]));
    winter?.stopIntro();
    map.fitBounds(b, { padding: phone() ? { top: 150, bottom: 300, left: 30, right: 80 } : { top: 110, bottom: 60, left: 60, right: 420 }, pitch: map.getPitch(), bearing: map.getBearing(), maxZoom: 16, duration: 1200 });
  }
}
// Names of route steps: "Run 7A · name" and "Lift 5" (or the lift's own name).
function stepName(it) {
  if (!it) return '';
  if (it.kind === 'lift') { const n = it.name || it.ref; return !n ? T('Lift') : /^\d+\w?$/.test(n) ? T('Lift {n}', { n }) : n; }
  if (it.label) return `${T('Run {n}', { n: it.label })}${it.name && it.name !== it.label ? ` · ${it.name}` : ''}`;
  return it.name || T('{level} run', { level: (DIFF[it.diff] || DIFF.other).label });
}
routeEl.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.diffMax) { rDiff = b.dataset.diffMax; try { localStorage.setItem('ski-map:route-diff', rDiff); } catch {} planRoute(); }
  else if (b.dataset.routeAct === 'close') closeRoute();
  else if (b.dataset.routeAct === 'clear') { toPt = null; toSel.value = ''; if (fromMode === 'tap') fromPt = null; planRoute(); }
});
fromSel.addEventListener('change', () => setFromMode(fromSel.value));
toSel.addEventListener('change', () => { toPt = null; planRoute(); });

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
// The main screen keeps only 3D, where am I, route, my day and reset; everything else is in the menu.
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
  } else if (b.dataset.act === 'route') {
    routeOn ? closeRoute() : openRoute();
  } else if (b.dataset.act === 'locate') {
    locate();
  } else {
    winter?.stopIntro();
    map.flyTo({ ...VIEW, duration: 1600 });
  }
});

/* ---------- winter decorations ---------- */
// Trees with garlands, skiers, mist, sky, chimney smoke and New Year fireworks (winter.js). On by default.
let decor = setting('decor', true);
function setDecor(on) {
  decor = on;
  if (on && lite) setLite(false);
  saveSetting('decor', on);
  if (ready) winter?.setEnabled(on);
  renderMenu();
}
function setBuildings(on) {
  buildingsOn = on;
  saveSetting('buildings', on);
  // Hide with opacity: switching visibility re-cuts every street tile, and a few quick toggles froze the map.
  if (map?.getLayer('buildings')) {
    if (on && map.getLayoutProperty('buildings', 'visibility') === 'none') map.setLayoutProperty('buildings', 'visibility', 'visible');
    map.setPaintProperty('buildings', 'fill-extrusion-opacity', on ? BLD_OPACITY : 0);
  }
  renderMenu();
}
function setLifts3d(on) {
  lifts3dOn = on;
  saveSetting('lifts3d', on);
  if (ready) applyFilter();
  renderMenu();
}
function setLite(on) {
  lite = on;
  try { localStorage.setItem('ski-map:lite', on ? 'on' : 'off'); } catch {}
}
// The phone can't keep up: drop the heaviest extras once and say so. The menu brings them back.
function goLite(f) {
  if (lite && !decor && !buildingsOn) return;
  setDecor(false);
  setBuildings(false);
  setLite(true);
  toast(T('Slow device ({n} fps): decorations and 3D buildings off. Turn them back on in the menu.', { n: Math.round(f) }));
}
window.addEventListener('winter:newyear', () => toast(T('Happy New Year! 🎆')));

/* ---------- menu: resort, language, theme and what the map shows ---------- */
const THEMES = ['light', 'dark', 'system'];
let theme = document.documentElement.dataset.theme;
if (!THEMES.includes(theme)) theme = 'dark';
function setTheme(v) {
  theme = v;
  document.documentElement.dataset.theme = v;
  try { localStorage.setItem('ski-map:theme', v); } catch {}
  renderMenu();
}
function setMenu(open) {
  const m = $('[data-menu]');
  m.hidden = !open;
  $('[data-menu-scrim]').hidden = !open;
  $('[data-menu-open]').setAttribute('aria-expanded', String(open));
  if (open) renderMenu();
}
function renderMenu() {
  const m = document.querySelector('[data-menu]');
  if (!m || !menuReady) return;
  const val = { lang: LANG, theme, light: lightMode, snow: snowMode };
  for (const seg of m.querySelectorAll('.seg[data-set]')) for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === val[seg.dataset.set]));
  const on = { lifts3d: lifts3dOn, buildings: buildingsOn, decor, spin };
  for (const cb of m.querySelectorAll('input[data-set]')) cb.checked = !!on[cb.dataset.set];
}
$('[data-menu-open]').addEventListener('click', () => setMenu(true));
$('[data-menu-close]').addEventListener('click', () => setMenu(false));
$('[data-menu-scrim]').addEventListener('click', () => setMenu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
$('[data-menu]').addEventListener('click', (e) => {
  const b = e.target.closest('.seg button');
  if (b) {
    const k = b.closest('.seg').dataset.set, v = b.dataset.v;
    if (k === 'lang' && v !== LANG) setLang(v);
    else if (k === 'theme') setTheme(v);
    else if (k === 'light') setLightMode(v);
    else if (k === 'snow') setSnowMode(v);
    return;
  }
  if (e.target.closest('[data-menu-info]')) { setMenu(false); infoEl.hidden = false; renderInfo(); }
});
$('[data-menu]').addEventListener('change', (e) => {
  const cb = e.target.closest('input[data-set]');
  if (!cb) return;
  const on = cb.checked;
  if (cb.dataset.set === 'lifts3d') setLifts3d(on);
  else if (cb.dataset.set === 'buildings') setBuildings(on);
  else if (cb.dataset.set === 'decor') setDecor(on);
  else if (cb.dataset.set === 'spin') spin = on;
});
menuReady = true;

/* ---------- loop ---------- */
const clockEl = $('[data-clock]');
const clockFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Kyiv' });
const showClock = () => (clockEl.textContent = clockFmt.format(new Date()));
setInterval(showClock, 1000);
showClock();

let last = performance.now(), lastData = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fps.tick(now);
  if (ready) {
    for (const c of cabins) if (!c.lift.hold) c.s += (LIFT_SPEED[c.lift.type] || 4) * 6 * dt;
    // Cabins jump forward a little less often, and wait while the map is being dragged or zoomed: each send re-tiles and redraws.
    // Never queue a new batch while the last one (or a tile reload after a settings change) is still being processed:
    // otherwise the worker falls behind and the map stalls.
    if (now - lastData > CABIN_MS && !map.isMoving() && map.isSourceLoaded('bk-cabins')) {
      map.getSource('bk-cabins').setData(cabinGeo());
      if (map.getZoom() >= 14 && map.isSourceLoaded('chairs-3d')) map.getSource('chairs-3d').setData(chairGeo());
      lastData = now;
    }
    if (spin && !map.isMoving()) map.setBearing(map.getBearing() + dt * 4);
  }
  winter?.frame(now);
  requestAnimationFrame(frame);
}

function tick() {}

/* ---------- resort switcher ---------- */
const resortsEl = $('[data-resorts]');
function renderResorts() {
  resortsEl.innerHTML = RESORTS.map((r) => `<button data-resort="${r.id}" aria-pressed="${r.id === resort.id}">${T(r.name)}</button>`).join('');
  document.querySelectorAll('[data-resort-name]').forEach((el) => (el.textContent = T(resort.name)));
  document.title = `${T(resort.name)} · ${T('Ski Map')}`;
}
renderResorts();
resortsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-resort]');
  if (b && b.dataset.resort !== resort.id) { switchResort(b.dataset.resort); setMenu(false); }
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
const showLoadError = (err) => ($('[data-lines]').innerHTML = `<span class="l" style="padding:8px 10px">${T('Could not load pistes: {msg}', { msg: err.message })}</span>`);

/* ---------- bottom sheet: forecast, lifts, runs, webcams ---------- */
// On phones it is the bottom panel (swipe or tap the handle), and also holds the run filter.
// On a computer it is a small panel at the bottom left.
const sheetEl = $('[data-sheet]');
const phone = () => matchMedia('(max-width: 720px)').matches;
let sheetOpen = false;
function setSheet(open) {
  sheetOpen = open;
  sheetEl.classList.toggle('open', open);
  $('[data-sheet-toggle]').setAttribute('aria-expanded', String(open));
  if (open) renderSheet();
}
$('[data-sheet-toggle]').addEventListener('click', () => setSheet(!sheetOpen));
{
  let y0 = null;
  const head = $('[data-sheet-toggle]');
  head.addEventListener('touchstart', (e) => (y0 = e.touches[0].clientY), { passive: true });
  head.addEventListener('touchend', (e) => {
    if (y0 == null) return;
    const dy = e.changedTouches[0].clientY - y0;
    y0 = null;
    if (Math.abs(dy) > 24) { e.preventDefault(); setSheet(dy < 0); }
  });
}
const WD = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', timeZone: 'Europe/Kyiv' });
const fmtLen = (m) => (m >= 1000 ? T('{n} km', { n: (m / 1000).toFixed(1) }) : T('{n} m', { n: Math.round(m) }));
const runsCache = new WeakMap();
function runList() {
  if (!data) return [];
  if (runsCache.has(data)) return runsCache.get(data);
  // One entry per run number (a run can be several OSM pieces).
  const g = new Map();
  for (const f of data.features) {
    const p = f.properties;
    if (p.kind !== 'piste' || f.geometry.type !== 'LineString') continue;
    let r = g.get(p.label);
    if (!r) g.set(p.label, (r = { label: p.label, name: p.name && p.name !== p.label ? p.name : '', diff: p.diff, len: 0, coords: [], segs: [], lit: false }));
    r.len += measure(f.geometry.coordinates).length;
    r.coords.push(...f.geometry.coordinates);
    r.segs.push(f.geometry.coordinates);
    if (p.lit === true || p.lit === 'true') r.lit = true;
  }
  // The resort's own numbers first (1A, 2C, ... E), then ours (#1, #2, ...).
  const list = [...g.values()].sort((a, b) => a.label.startsWith('#') - b.label.startsWith('#') || a.label.localeCompare(b.label, 'en', { numeric: true }));
  runsCache.set(data, list);
  return list;
}
function renderSheet(part) {
  const w = weather;
  $('[data-sheet-sum]').innerHTML = `${w ? `${WX_ICON(w.code)} ${Math.round(w.temp)}° <span class="dim">·</span> ` : ''}${lifts.length} ${TN(lifts.length, 'lift')} <span class="dim">·</span> ${runList().length} ${TN(runList().length, 'run')}${resort.cams?.length ? ` <span class="dim">·</span> ${resort.cams.length} ${TN(resort.cams.length, 'webcam')}` : ''}`;
  if (!sheetOpen) return;
  // Lifts from OpenStreetMap: type and length. Tap to fly there.
  $('[data-lift-list]').innerHTML = [...lifts].sort((a, b) => liftName(a).localeCompare(liftName(b), 'en', { numeric: true })).map((l) =>
    `<button data-lift="${lifts.indexOf(l)}"><span class="sw dash" style="border-color:${LIFT_COLOR}"></span><span class="nm">${liftName(l)}</span><span class="mt">${liftType(l)} · ${fmtLen(l.geo.length)}</span></button>`).join('');
  // Forecast (Open-Meteo): today and three days ahead.
  const days = w?.days || [];
  $('[data-forecast]').innerHTML = days.length
    ? days.map((d, k) => `<div><span class="d">${k ? WD.format(new Date(`${d.date}T12:00:00`)) : T('Today')}</span><span class="ic">${WX_ICON(d.code)}</span><span class="t">${Math.round(d.tmax)}° <span>${Math.round(d.tmin)}°</span></span><span class="s">${d.snow >= 0.5 ? `❄ ${T('{n} cm', { n: Math.round(d.snow) })}` : '–'}</span><span class="w">${T('wind {n} m/s', { n: Math.round(d.wind) })}</span></div>`).join('')
    : `<p class="lst-note">${T('Forecast unavailable.')}</p>`;
  const runs = runList();
  $('[data-run-list]').innerHTML = runs.length
    ? runs.map((r, i) => `<button data-run="${i}"><span class="no" style="background:${DIFF[r.diff].color}">${r.label}</span><span class="nm">${r.name || T('{level} run', { level: DIFF[r.diff].label })}${r.lit ? ' ☾' : ''}</span><span class="mt">${fmtLen(r.len)}</span></button>`).join('')
      + (runs.some((r) => r.label.startsWith('#')) ? `<p class="lst-note">${T("Numbers with # are the map's own: OpenStreetMap has no number for those runs.")}</p>` : '')
    : `<p class="lst-note">${T('No runs in OpenStreetMap.')}</p>`;
  const cams = resort.cams || [];
  $('[data-cams]').innerHTML = cams.length
    ? cams.map((c, i) => `<button data-cam="${i}"><span class="ic">◉</span><span class="nm">${T(c.name)}</span><span class="mt">${T('on map')}</span></button>`).join('')
      + `<a href="${cams[0].url.replace(/\/[^/]+$/, '')}" target="_blank" rel="noopener"><span class="nm">${T("All webcams on {name}'s site", { name: T(resort.name) })}</span><span class="mt">↗</span></a>`
    : `<p class="lst-note">${T('No webcams known for {name}.', { name: T(resort.name) })}</p>`;
}
// Fly to a run, a lift or a webcam. On a phone the sheet folds first so the map is visible.
function flyToCoords(coords, then) {
  if (!map || !coords.length) return;
  if (phone()) setSheet(false);
  const b = coords.reduce((bb, c) => bb.extend(c), new mapboxgl.LngLatBounds(coords[0], coords[0]));
  winter?.stopIntro();
  map.fitBounds(b, { padding: phone() ? { top: 150, bottom: 110, left: 40, right: 80 } : { top: 120, bottom: 80, left: 380, right: 100 }, pitch: map.getPitch(), bearing: map.getBearing(), maxZoom: 16, duration: 1400 });
  if (then) map.once('moveend', then);
}
sheetEl.addEventListener('click', (e) => {
  const run = e.target.closest('[data-run]'), lift = e.target.closest('[data-lift]'), cam = e.target.closest('[data-cam]');
  if (run) flyToCoords(runList()[+run.dataset.run].coords);
  else if (lift) {
    const l = lifts[+lift.dataset.lift];
    if (l) flyToCoords(l.geo.path, () => popup(l.pointAt(l.geo.length / 2), liftPopup(l) + profileHTML(profile(l.geo.path), LIFT_COLOR)));
  } else if (cam) {
    const c = resort.cams[+cam.dataset.cam];
    if (phone()) setSheet(false);
    map?.flyTo({ center: c.at, zoom: Math.max(map.getZoom(), 15), duration: 1400, essential: true });
    map?.once('moveend', () => camPopup(c));
  }
});

/* ---------- webcams on the map ---------- */
let camMarkers = [];
function camPopup(c) {
  const v = Math.floor(Date.now() / 300e3); // a fresh snapshot every 5 minutes
  popup(c.at, `<h4>${T(c.name)}</h4><a href="${c.url}" target="_blank" rel="noopener"><img class="cam" src="${c.img}?v=${v}" alt="${T('Webcam snapshot')}" onerror="this.remove()"></a><a href="${c.url}" target="_blank" rel="noopener">${T("Watch live on {name}'s site ↗", { name: T(resort.name) })}</a>`);
}
function placeCams(r) {
  for (const m of camMarkers) m.remove();
  camMarkers = [];
  if (!map || !window.mapboxgl) return;
  for (const c of r.cams || []) {
    const el = document.createElement('button');
    el.className = 'cam-pin';
    el.title = T('Webcam: {name}', { name: T(c.name) });
    el.textContent = '◉';
    el.addEventListener('click', (e) => { e.stopPropagation(); camPopup(c); });
    camMarkers.push(new mapboxgl.Marker({ element: el }).setLngLat(c.at).addTo(map));
  }
}

// Installable app (PWA): the service worker keeps the app and resort data for offline starts.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

setInterval(refreshWeather, 10 * 60e3);
applyLight();
renderMenu();
load().then(() => {
  refreshWeather();
  renderLegend();
  if (map && resort.view !== VIEW) map.jumpTo(VIEW);
  if (styleReady) { addLayers(); applyFilter(); }
  tick();
  setInterval(tick, 2000);
  requestAnimationFrame(frame);
}).catch(showLoadError);
