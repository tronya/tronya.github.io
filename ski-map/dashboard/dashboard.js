// Ski map developer dashboard (/ski-map/dashboard/). For working on the map, not for skiers:
// - Checks: problems in the OpenStreetMap data that break the map or routing (runs drawn uphill, lifts drawn
//   top-down, runs you can't reach or can't leave, runs without a resort number, split runs, config typos).
// - Runs / Lifts: every item with length and elevation from the Mapbox terrain, sortable, with links to the map and OSM.
// - Preview: the real map in a phone or desktop frame with ?debug=1 (FPS overlay).
// - Sources: token, Mapbox, terrain, Open-Meteo, webcams, Overpass, data files.
// - Build & cache: file sizes, service worker caches, the map's localStorage settings.
// Everything shown comes from the data files and live requests; nothing is made up.
import { RESORTS } from '../resorts.js';
import { numberRuns } from '../runs.js';
import { buildGraph, nearestNode } from '../route.js';

const config = await import('../../config.js').then((m) => m.default || {}, () => ({}));
const TOKEN = config.MAPBOX_TOKEN || '';
const MAP_URL = new URL('../', import.meta.url); // /ski-map/

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n, d = 0) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString('uk-UA', { maximumFractionDigits: d, minimumFractionDigits: d }));
const kb = (b) => (b == null ? '–' : b > 1e6 ? `${fmt(b / 1048576, 2)} МБ` : `${fmt(b / 1024, 1)} КБ`);
function toast(t) { const el = $('[data-toast]'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2200); }

const DIFF = {
  novice: ['Новачки', '#8fd18b'], easy: ['Легка', '#4f8dff'], intermediate: ['Середня', '#ff5a4f'],
  advanced: ['Складна', '#f2f2ee'], expert: ['Експерт', '#f2f2ee'], freeride: ['Фрірайд', '#e98a4f'], other: ['Без складності', '#9a9a96'],
};
const LIFT_TYPE = { chair_lift: 'Крісельний', gondola: 'Гондола', mixed_lift: 'Змішаний', drag_lift: 'Бугельний', 't-bar': 'T-бугель', platter: 'Тарілка', magic_carpet: 'Траволатор', rope_tow: 'Канатний', zip_line: 'Зіплайн' };
const LIFT_COLOR = '#ffd23f';
const SEV = { err: 'Помилка', warn: 'Попередження', info: 'Інфо' };

/* ---------- geometry ---------- */
const M_PER_DEG = 111320;
const dist = (a, b) => Math.hypot((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * M_PER_DEG;
const lengthOf = (cs) => { let l = 0; for (let i = 1; i < cs.length; i++) l += dist(cs[i - 1], cs[i]); return l; };
function samples(cs, step = 20) { // points every `step` m along a line, with their distance
  const out = [[0, cs[0]]];
  let done = 0, next = step;
  for (let i = 1; i < cs.length; i++) {
    const a = cs[i - 1], b = cs[i], seg = dist(a, b);
    while (next <= done + seg && seg > 0) { const t = (next - done) / seg; out.push([next, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]]); next += step; }
    done += seg;
  }
  if (done - out[out.length - 1][0] > 1) out.push([done, cs[cs.length - 1]]);
  return out;
}
const bboxOf = (cs) => cs.reduce((b, c) => [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])], [Infinity, Infinity, -Infinity, -Infinity]);
const osmLink = (id) => `https://www.openstreetmap.org/${id}`;

/* ---------- terrain (Mapbox Terrain-DEM tiles, decoded here) ---------- */
const DEM = { z: 14, tiles: new Map(), status: 'wait', source: null, error: null };
function tileXY(lng, lat, z) {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
}
async function fetchTile(z, x, y) {
  const urls = [
    ['mapbox.mapbox-terrain-dem-v1', `https://api.mapbox.com/v4/mapbox.mapbox-terrain-dem-v1/${z}/${x}/${y}.pngraw?access_token=${TOKEN}`],
    ['mapbox.terrain-rgb', `https://api.mapbox.com/v4/mapbox.terrain-rgb/${z}/${x}/${y}.pngraw?access_token=${TOKEN}`],
  ];
  let last;
  for (const [name, u] of DEM.source ? urls.filter((x2) => x2[0] === DEM.source) : urls) {
    try {
      const res = await fetch(u);
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      const bmp = await createImageBitmap(await res.blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(bmp, 0, 0);
      DEM.source = name;
      return { size: bmp.width, px: g.getImageData(0, 0, bmp.width, bmp.height).data };
    } catch (e) { last = e; }
  }
  throw last;
}
async function loadDem(bbox) {
  if (!TOKEN) { DEM.status = 'err'; DEM.error = 'немає MAPBOX_TOKEN'; return; }
  const [x0, y1] = tileXY(bbox[0], bbox[1], DEM.z).map(Math.floor), [x1, y0] = tileXY(bbox[2], bbox[3], DEM.z).map(Math.floor);
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    const k = `${x}/${y}`;
    if (!DEM.tiles.has(k)) DEM.tiles.set(k, fetchTile(DEM.z, x, y).catch((e) => { DEM.error = e.message; return null; }));
    jobs.push(DEM.tiles.get(k));
  }
  const t0 = performance.now();
  const got = await Promise.all(jobs);
  DEM.ms = performance.now() - t0;
  DEM.count = got.length;
  DEM.failed = got.filter((t) => !t).length;
  DEM.status = DEM.failed === got.length ? 'err' : DEM.failed ? 'warn' : 'ok';
  DEM.ready = new Map();
  for (const [k, p] of DEM.tiles) DEM.ready.set(k, await p);
}
function elev([lng, lat]) {
  if (!DEM.ready) return null;
  const [fx, fy] = tileXY(lng, lat, DEM.z), x = Math.floor(fx), y = Math.floor(fy);
  const t = DEM.ready.get(`${x}/${y}`);
  if (!t) return null;
  const px = Math.min(t.size - 1, Math.floor((fx - x) * t.size)), py = Math.min(t.size - 1, Math.floor((fy - y) * t.size));
  const i = (py * t.size + px) * 4, d = t.px;
  return -10000 + (d[i] * 65536 + d[i + 1] * 256 + d[i + 2]) * 0.1;
}
// Elevation figures for a line: start, end, top, bottom and the steepest 50 m.
function profile(cs) {
  const pts = samples(cs, 10).map(([d, c]) => [d, elev(c)]);
  if (pts.some((p) => p[1] == null)) return null;
  const es = pts.map((p) => p[1]);
  let maxGrade = 0;
  for (let i = 0, j = 0; i < pts.length; i++) {
    while (j < pts.length && pts[j][0] - pts[i][0] < 50) j++;
    if (j < pts.length) maxGrade = Math.max(maxGrade, Math.abs(pts[j][1] - pts[i][1]) / (pts[j][0] - pts[i][0]));
  }
  return { start: es[0], end: es[es.length - 1], top: Math.max(...es), bottom: Math.min(...es), maxGrade: maxGrade * 100 };
}

/* ---------- resort data ---------- */
const state = { resort: null, data: null, runs: [], lifts: [], areas: [], issues: [], file: {}, sel: null, sort: { runs: ['label', 1], lifts: ['label', 1] }, q: { runs: '', lifts: '' } };
const params = new URLSearchParams(location.search);
const tabNow = () => location.hash.slice(1) || 'checks';

async function loadResort(id) {
  const r = RESORTS.find((x) => x.id === id) || RESORTS[0];
  state.resort = r;
  const url = new URL(r.file, MAP_URL);
  const t0 = performance.now();
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${r.file}: HTTP ${res.status}`);
  const text = await res.text();
  state.file = { url: url.pathname, bytes: text.length, ms: performance.now() - t0, modified: res.headers.get('last-modified') };
  const data = JSON.parse(text);
  numberRuns(data);
  state.data = data;

  const runs = new Map(), lifts = [], areas = [];
  const kinds = {};
  for (const f of data.features) {
    const p = f.properties;
    kinds[p.kind] = (kinds[p.kind] || 0) + 1;
    if (p.kind === 'piste-area') areas.push({ osm: p.osm_id, ref: p.ref, name: p.name, ring: f.geometry.coordinates[0] });
    if (p.kind === 'piste' && f.geometry.type === 'LineString') {
      const diff = p.piste_type && p.piste_type !== 'downhill' ? 'other' : DIFF[p.difficulty] ? p.difficulty : 'other';
      let run = runs.get(p.label);
      if (!run) runs.set(p.label, (run = { kind: 'run', label: p.label, own: p.ownNumber, names: new Set(), diff, diffs: new Set(), type: p.piste_type || 'downhill', pieces: [], len: 0, lit: false }));
      if (p.name && p.name !== p.label) run.names.add(p.name);
      run.diffs.add(p.difficulty || '');
      const cs = f.geometry.coordinates;
      run.pieces.push({ osm: p.osm_id, cs, len: lengthOf(cs), noDiff: !p.difficulty });
      run.len += lengthOf(cs);
      if (p.lit === true || p.lit === 'true') run.lit = true;
    }
    if (p.kind === 'lift' && f.geometry.type === 'LineString') {
      const cs = f.geometry.coordinates;
      lifts.push({ kind: 'lift', label: p.ref || p.name || '', ref: p.ref, name: p.name, type: p.lift_type || '', osm: p.osm_id, cs, len: lengthOf(cs), capacity: p.capacity, occupancy: p.occupancy });
    }
  }
  state.kinds = kinds;
  state.runs = [...runs.values()].map((r2) => ({ ...r2, name: [...r2.names].join(' / '), cs: r2.pieces.flatMap((p) => p.cs) }));
  state.lifts = lifts;
  state.areas = areas;

  const all = data.features.flatMap((f) => (f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.type === 'LineString' ? f.geometry.coordinates : f.geometry.coordinates[0]));
  state.bbox = bboxOf(all);
  renderAll(); // first pass without elevation
  await loadDem(state.bbox);
  for (const run of state.runs) {
    for (const pc of run.pieces) pc.prof = profile(pc.cs);
    const ps = run.pieces.map((p) => p.prof).filter(Boolean);
    if (ps.length) {
      run.top = Math.max(...ps.map((p) => p.top)); run.bottom = Math.min(...ps.map((p) => p.bottom));
      run.drop = run.top - run.bottom; run.avg = run.len ? (ps.reduce((a, p) => a + Math.max(0, p.start - p.end), 0) / run.len) * 100 : null;
      run.maxGrade = Math.max(...ps.map((p) => p.maxGrade));
    }
  }
  for (const l of state.lifts) {
    l.prof = profile(l.cs);
    if (l.prof) { l.bottom = l.prof.start; l.top = l.prof.end; l.drop = l.prof.end - l.prof.start; }
  }
  renderAll();
}

/* ---------- checks ---------- */
function hubOf(r, lifts) {
  const lp = (r.liftPlaces || []).find((p) => p.name === 'Centre') || (r.liftPlaces || [])[0];
  const byRef = lp && lifts.find((l) => String(l.ref) === lp.lift);
  if (byRef) return { name: `${lp.name} (витяг ${byRef.ref}, ${lp.end === 'top' ? 'верх' : 'низ'})`, at: lp.end === 'top' ? byRef.cs[byRef.cs.length - 1] : byRef.cs[0] };
  const longest = [...lifts].sort((a, b) => b.len - a.len)[0];
  return longest ? { name: `низ найдовшого витягу ${longest.label || longest.osm}`, at: longest.cs[0] } : null;
}
function reach(g, start, reverse) {
  const n = g.nodes.length, seen = new Uint8Array(n);
  let adj = g.edges;
  if (reverse) { adj = Array.from({ length: n }, () => []); g.edges.forEach((es, u) => es.forEach((e) => adj[e.to].push({ to: u }))); }
  const st = [start]; seen[start] = 1;
  while (st.length) { const u = st.pop(); for (const e of adj[u]) if (!seen[e.to]) { seen[e.to] = 1; st.push(e.to); } }
  return seen;
}
function runChecks() {
  const r = state.resort, out = [];
  const add = (sev, cat, title, detail, item, extra = {}) => out.push({ sev, cat, title, detail, item, ...extra });
  const runName = (run) => `Траса ${run.label}${run.name ? ` · ${run.name}` : ''}`;
  const liftName = (l) => (l.label ? `Витяг ${l.label}` : `Витяг без номера (${l.osm})`);

  // Direction: routing follows the way OSM draws a line.
  if (DEM.ready) {
    for (const run of state.runs) for (const pc of run.pieces) {
      if (pc.prof && pc.prof.end - pc.prof.start > 8) add('err', 'Напрямок', `${runName(run)} намальована знизу вгору`, `Частина ${pc.osm}: старт ${fmt(pc.prof.start)} м → фініш ${fmt(pc.prof.end)} м (+${fmt(pc.prof.end - pc.prof.start)} м). Маршрути по ній не будуються: розвернути лінію в OSM.`, run, { cs: pc.cs, osm: [pc.osm] });
    }
    for (const l of state.lifts) if (l.prof && l.prof.start - l.prof.end > 5) add('err', 'Напрямок', `${liftName(l)} намальований згори вниз`, `Низ ${fmt(l.prof.start)} м, верх ${fmt(l.prof.end)} м. У мапі витяг везе від першої точки до останньої: розвернути лінію в OSM.`, l, { cs: l.cs, osm: [l.osm] });
  }

  // Connectivity from the resort centre, on the same graph the route planner uses.
  const g = buildGraph(state.data), hub = hubOf(r, state.lifts);
  state.graph = { nodes: g.nodes.length, edges: g.edges.reduce((a, e) => a + e.length, 0), hub };
  if (hub) {
    const h = nearestNode(g, hub.at, 200);
    if (h < 0) add('err', 'Зв\'язність', 'Центр курорту не на графі', `${hub.name}: поруч немає жодної траси чи витягу.`, null, { at: hub.at });
    else {
      const fwd = reach(g, h, false), back = reach(g, h, true);
      for (const run of state.runs) {
        if (run.type !== 'downhill') continue;
        const s = nearestNode(g, run.pieces[0].cs[0], 5), e = nearestNode(g, run.pieces[run.pieces.length - 1].cs.at(-1), 5);
        if (s >= 0 && !fwd[s]) add('err', 'Зв\'язність', `${runName(run)}: не доїхати від центру`, `Від «${hub.name}» до старту цієї траси немає шляху витягами й трасами (з пішими переходами до 60 м).`, run, { at: run.pieces[0].cs[0] });
        else if (e >= 0 && !back[e]) add('warn', 'Зв\'язність', `${runName(run)}: тупик`, `З фінішу цієї траси не повернутися до «${hub.name}». Можливо, бракує з'єднання з витягом або трасою (>60 м).`, run, { at: run.pieces[run.pieces.length - 1].cs.at(-1) });
      }
      for (const l of state.lifts) {
        const s = nearestNode(g, l.cs[0], 5);
        if (s >= 0 && !fwd[s]) add('warn', 'Зв\'язність', `${liftName(l)}: не доїхати від центру`, `До нижньої станції немає шляху від «${hub.name}».`, l, { at: l.cs[0] });
      }
    }
  }

  // Numbers and names.
  for (const run of state.runs) {
    if (!run.own) add('info', 'Без номера курорту', `${runName(run)}: немає номера курорту`, `В OSM немає ref, тому мапа дала свій номер ${run.label}. Додати ref у OSM (${run.pieces.map((p) => p.osm).join(', ')}).`, run, { osm: run.pieces.map((p) => p.osm) });
    if (run.pieces.length > 1) {
      let gap = 0;
      for (const a of run.pieces) {
        const ends = [a.cs[0], a.cs.at(-1)];
        const near = Math.min(...run.pieces.filter((b) => b !== a).flatMap((b) => ends.flatMap((p) => [b.cs[0], b.cs.at(-1), ...b.cs.filter((_, i) => i % 3 === 0)].map((q) => dist(p, q)))));
        gap = Math.max(gap, near);
      }
      if (gap > 60) add('warn', 'Номери', `${runName(run)}: частини (${run.pieces.length}) далеко одна від одної`, `Найбільший розрив ${fmt(gap)} м. Можливо, один номер у двох різних трас, або бракує шматка лінії.`, run, { osm: run.pieces.map((p) => p.osm) });
    }
    if (run.type === 'downhill' && run.pieces.some((p) => p.noDiff)) add('warn', 'Дані', `${runName(run)}: немає складності`, 'piste:difficulty не задано в OSM, тому траса сіра і маршрутизатор пускає її лише для «складних».', run, { osm: run.pieces.filter((p) => p.noDiff).map((p) => p.osm) });
    if (run.diffs.size > 1 && ![...run.diffs].includes('')) add('info', 'Дані', `${runName(run)}: різна складність частин`, `Частини мають: ${[...run.diffs].map((d) => DIFF[d]?.[0] || d).join(', ')}. На мапі колір першої.`, run);
    if (run.len < 60) add('info', 'Дані', `${runName(run)}: дуже коротка (${fmt(run.len)} м)`, 'Може бути шматок, який варто злити з сусідньою лінією в OSM.', run, { osm: run.pieces.map((p) => p.osm) });
  }
  for (const a of state.areas) add('info', 'Дані', `Замкнена траса ${a.ref || a.name || a.osm} показана як площа`, 'В OSM траса намальована замкненим контуром, тому мапа малює її блідою заливкою, без номера.', { kind: 'area', cs: a.ring }, { cs: a.ring, osm: [a.osm] });
  for (const l of state.lifts) {
    if (!l.label) add('warn', 'Номери', `${liftName(l)}`, 'В OSM немає ref чи name.', l, { osm: [l.osm] });
    if (!l.capacity) add('info', 'Дані', `${liftName(l)}: немає capacity`, 'aerialway:capacity не задано (люди за годину).', l, { osm: [l.osm] });
    if (!l.type) add('info', 'Дані', `${liftName(l)}: невідомий тип`, 'aerialway без типу, мапа малює крісельний.', l, { osm: [l.osm] });
  }
  const refs = new Map();
  for (const l of state.lifts) if (l.ref) refs.set(l.ref, (refs.get(l.ref) || 0) + 1);
  for (const [ref, n] of refs) if (n > 1) add('warn', 'Номери', `Номер витягу ${ref} у ${n} ліній`, 'Пошук і маршрути «до витягу» візьмуть першу.', state.lifts.find((l) => l.ref === ref));

  // Config in resorts.js.
  for (const lp of r.liftPlaces || []) if (!state.lifts.some((l) => String(l.ref) === lp.lift)) add('err', 'Конфіг', `Місце «${lp.name}»: немає витягу ${lp.lift}`, 'resorts.js → liftPlaces посилається на номер, якого немає в даних.', null);
  const pad = 0.03, [w, s, e, n] = state.bbox;
  for (const p of [...(r.places || []), ...(r.cams || [])]) {
    const [x, y] = p.at;
    if (x < w - pad || x > e + pad || y < s - pad || y > n + pad) add('warn', 'Конфіг', `«${p.name}» далеко від курорту`, `resorts.js: точка [${p.at}] поза межами даних курорту.`, null, { at: p.at });
  }
  if (!TOKEN) add('err', 'Конфіг', 'Немає MAPBOX_TOKEN', 'Без нього мапа не відкриється. Локально: .env → MAPBOX_TOKEN, потім перезапустити serve.py.', null);
  if (DEM.status === 'err') add('warn', 'Конфіг', 'Немає висот', `Тайли рельєфу Mapbox не завантажились (${DEM.error || '?'}), тому перевірки напрямку пропущені.`, null);

  const order = { err: 0, warn: 1, info: 2 };
  out.sort((a, b) => order[a.sev] - order[b.sev]);
  state.issues = out;
}

/* ---------- render ---------- */
function renderAll() {
  runChecks();
  renderKpis();
  renderChecks();
  renderRuns();
  renderLifts();
  updateMap();
}
function renderKpis() {
  const c = (s) => state.issues.filter((i) => i.sev === s).length;
  const own = state.runs.filter((r) => r.own).length;
  const km = state.runs.reduce((a, r) => a + r.len, 0) / 1000;
  const k = [
    ['', state.runs.length, 'трас'], ['', fmt(km, 1), 'км трас'], ['', state.lifts.length, 'витягів'],
    [own === state.runs.length ? 'ok' : 'warn', `${state.runs.length ? Math.round((own / state.runs.length) * 100) : 0}%`, 'з номером курорту'],
    [c('err') ? 'err' : 'ok', c('err'), 'помилок'], [c('warn') ? 'warn' : 'ok', c('warn'), 'попереджень'],
    ['', kb(state.file.bytes), 'файл даних'],
    [DEM.status === 'ok' ? 'ok' : DEM.status === 'wait' ? '' : 'warn', DEM.status === 'wait' ? '…' : DEM.status === 'ok' ? 'є' : 'ні', 'висоти рельєфу'],
  ];
  $('[data-kpis]').innerHTML = k.map(([cl, v, l]) => `<div class="kpi ${cl}"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
}
const mapLink = (it) => (it?.kind === 'run' ? `${MAP_URL.pathname}?${new URLSearchParams({ ...(state.resort.id !== RESORTS[0].id && { resort: state.resort.id }), run: it.label })}` : it?.kind === 'lift' && it.ref ? `${MAP_URL.pathname}?${new URLSearchParams({ ...(state.resort.id !== RESORTS[0].id && { resort: state.resort.id }), lift: it.ref })}` : null);
function renderChecks() {
  const el = $('[data-pane="checks"]');
  const cats = [...new Set(state.issues.map((i) => i.cat))]; // issues are sorted by severity, so categories with errors come first
  const filter = el.dataset.sev || 'all';
  const shown = state.issues.filter((i) => filter === 'all' || i.sev === filter);
  el.innerHTML = `<div class="bar">
      ${['all', 'err', 'warn', 'info'].map((s) => `<button data-sev="${s}" aria-pressed="${filter === s}">${s === 'all' ? 'Усі' : SEV[s]} · ${s === 'all' ? state.issues.length : state.issues.filter((i) => i.sev === s).length}</button>`).join('')}
      <button data-copy-report title="Список проблем у Markdown — можна вставити в чат чи issue">Скопіювати звіт</button>
    </div>
    ${state.graph?.hub ? `<p class="dim">Граф маршрутів: ${fmt(state.graph.nodes)} вузлів, ${fmt(state.graph.edges)} ребер. Центр для перевірки зв'язності: ${esc(state.graph.hub.name)}.</p>` : ''}
    ${!shown.length ? '<p class="st-ok">Проблем не знайдено ✓</p>' : ''}
    ${cats.map((cat) => {
      const items = shown.filter((i) => i.cat === cat);
      if (!items.length) return '';
      const open = items.some((i) => i.sev !== 'info') || filter !== 'all';
      return `<details class="group" ${open ? 'open' : ''}><summary>${esc(cat)} <span class="n">· ${items.length}</span></summary>${items.map((i) => {
        const idx = state.issues.indexOf(i), link = mapLink(i.item);
        return `<div class="issue" data-issue="${idx}"><span class="dot ${i.sev}"></span><div><div class="t">${esc(i.title)}</div><div class="d">${esc(i.detail)}</div></div>
          <div class="act">${link ? `<a href="${link}" target="_blank">мапа ↗</a>` : ''}${(i.osm || []).slice(0, 2).map((o) => `<a href="${osmLink(o)}" target="_blank" title="${o}">OSM ↗</a>`).join('')}</div></div>`;
      }).join('')}</details>`;
    }).join('')}`;
}
function report() {
  const r = state.resort;
  const lines = [`## Ski map · ${r.name}: перевірка даних (${new Date().toLocaleString('uk-UA')})`, ''];
  for (const s of ['err', 'warn', 'info']) {
    const items = state.issues.filter((i) => i.sev === s);
    if (!items.length) continue;
    lines.push(`### ${SEV[s]} (${items.length})`);
    for (const i of items) lines.push(`- **${i.title}** — ${i.detail}${i.osm?.length ? ` (${i.osm.map(osmLink).join(', ')})` : ''}`);
    lines.push('');
  }
  return lines.join('\n');
}

function sortRows(rows, [key, dir]) {
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * dir;
  });
}
function flagsFor(it) {
  return state.issues.filter((i) => i.item === it).map((i) => `<span class="flag ${i.sev}">${esc(i.cat)}</span>`).join('');
}
function table(kind, cols, rows) {
  const [sk, sd] = state.sort[kind];
  return `<div class="bar"><input type="search" data-q="${kind}" placeholder="Пошук: номер, назва, OSM id" value="${esc(state.q[kind])}"><span class="dim">${rows.length}</span><button data-csv="${kind}">CSV</button></div>
    <div class="tbl-wrap"><table><thead><tr>${cols.map(([k, l, num]) => `<th data-sort="${kind}:${k}" class="${num ? 'num' : ''}">${l}${sk === k ? (sd > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr data-row="${kind}:${(kind === 'runs' ? state.runs : state.lifts).indexOf(r)}" class="${state.sel === r ? 'sel' : ''}">${cols.map(([k, , num, f]) => `<td class="${num ? 'num' : ''}">${f ? f(r) : esc(r[k] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const RUN_COLS = [
  ['label', '№', 0, (r) => `<b>${esc(r.label)}</b>`], ['name', 'Назва', 0, (r) => esc(r.name || '–')],
  ['diff', 'Складність', 0, (r) => `<span class="sw" style="background:${DIFF[r.diff][1]}"></span>${DIFF[r.diff][0]}`],
  ['len', 'Довжина, м', 1, (r) => fmt(r.len)], ['top', 'Верх', 1, (r) => fmt(r.top)], ['bottom', 'Низ', 1, (r) => fmt(r.bottom)],
  ['drop', 'Перепад', 1, (r) => fmt(r.drop)], ['avg', 'Сер. %', 1, (r) => fmt(r.avg)], ['maxGrade', 'Макс. %', 1, (r) => fmt(r.maxGrade)],
  ['parts', 'Частин', 1, (r) => r.pieces.length], ['lit', 'Світло', 0, (r) => (r.lit ? '✓' : '')],
  ['flags', 'Проблеми', 0, flagsFor], ['links', '', 0, (r) => `<a href="${mapLink(r)}" target="_blank">мапа ↗</a> ${r.pieces.slice(0, 3).map((p) => `<a href="${osmLink(p.osm)}" target="_blank">OSM</a>`).join(' ')}`],
];
const LIFT_COLS = [
  ['label', '№', 0, (l) => `<b>${esc(l.label || '–')}</b>`], ['type', 'Тип', 0, (l) => esc(LIFT_TYPE[l.type] || l.type || '–')],
  ['len', 'Довжина, м', 1, (l) => fmt(l.len)], ['bottom', 'Низ', 1, (l) => fmt(l.bottom)], ['top', 'Верх', 1, (l) => fmt(l.top)], ['drop', 'Підйом', 1, (l) => fmt(l.drop)],
  ['capacity', 'Люд./год', 1, (l) => esc(l.capacity || '–')], ['occupancy', 'Місць', 1, (l) => esc(l.occupancy || '–')],
  ['flags', 'Проблеми', 0, flagsFor], ['links', '', 0, (l) => `${mapLink(l) ? `<a href="${mapLink(l)}" target="_blank">мапа ↗</a> ` : ''}<a href="${osmLink(l.osm)}" target="_blank">OSM</a>`],
];
const match = (q, it) => !q || [it.label, it.name, ...(it.pieces || [it]).map((p) => p.osm)].some((v) => String(v || '').toLowerCase().includes(q.toLowerCase()));
function renderRuns() {
  $('[data-pane="runs"]').innerHTML = table('runs', RUN_COLS, sortRows(state.runs.filter((r) => match(state.q.runs, r)), state.sort.runs));
}
function renderLifts() {
  $('[data-pane="lifts"]').innerHTML = table('lifts', LIFT_COLS, sortRows(state.lifts.filter((l) => match(state.q.lifts, l)), state.sort.lifts));
}
function csv(kind) {
  const rows = kind === 'runs' ? state.runs : state.lifts;
  const cols = kind === 'runs' ? ['label', 'name', 'diff', 'len', 'top', 'bottom', 'drop', 'avg', 'maxGrade', 'lit'] : ['label', 'type', 'len', 'bottom', 'top', 'drop', 'capacity', 'occupancy', 'osm'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const body = [cols.join(','), ...rows.map((r) => [...cols.map((c) => q(typeof r[c] === 'number' ? Math.round(r[c] * 10) / 10 : r[c])), ...(kind === 'runs' ? [q(r.pieces.map((p) => p.osm).join(' '))] : [])].join(','))].join('\n');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([body], { type: 'text/csv' })), download: `${state.resort.id}-${kind}.csv` });
  a.click();
}

/* ---------- mini map ---------- */
let map = null, mapReady = false;
function initMap() {
  if (!TOKEN || !window.mapboxgl) { $('[data-map-note]').textContent = TOKEN ? 'Mapbox GL JS не завантажився' : 'Немає MAPBOX_TOKEN: мапа вимкнена, перевірки працюють'; return; }
  mapboxgl.accessToken = TOKEN;
  map = new mapboxgl.Map({
    container: 'map', center: [24.396, 48.361], zoom: 12.5, attributionControl: true,
    style: { version: 8, glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
      sources: { sat: { type: 'raster', url: 'mapbox://mapbox.satellite', tileSize: 512 } },
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#111' } }, { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.85, 'raster-brightness-max': 0.55 } }] },
  });
  map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
  map.on('load', () => {
    const empty = { type: 'FeatureCollection', features: [] };
    for (const s of ['items', 'issues', 'sel']) map.addSource(s, { type: 'geojson', data: empty });
    map.addLayer({ id: 'area', type: 'fill', source: 'items', filter: ['==', ['get', 'k'], 'area'], paint: { 'fill-color': '#fff', 'fill-opacity': 0.08 } });
    map.addLayer({ id: 'runs', type: 'line', source: 'items', filter: ['==', ['get', 'k'], 'run'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 2.5, 'line-opacity': 0.85 } });
    map.addLayer({ id: 'lifts', type: 'line', source: 'items', filter: ['==', ['get', 'k'], 'lift'], paint: { 'line-color': LIFT_COLOR, 'line-width': 2, 'line-dasharray': [3, 1] } });
    map.addLayer({ id: 'labels', type: 'symbol', source: 'items', filter: ['!=', ['get', 'k'], 'area'], layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'n'], 'text-size': 11, 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'] }, paint: { 'text-color': '#111', 'text-halo-color': ['get', 'c'], 'text-halo-width': 2.5 } });
    map.addLayer({ id: 'sel-line', type: 'line', source: 'sel', paint: { 'line-color': '#46d3ff', 'line-width': 7, 'line-opacity': 0.55 } });
    map.addLayer({ id: 'issues', type: 'circle', source: 'issues', paint: { 'circle-radius': 5, 'circle-color': ['match', ['get', 's'], 'err', '#ff6a5f', 'warn', '#f2b84b', '#6aa8ff'], 'circle-stroke-color': '#000', 'circle-stroke-width': 1.5 } });
    map.addLayer({ id: 'sel-pt', type: 'circle', source: 'sel', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 9, 'circle-color': 'transparent', 'circle-stroke-color': '#46d3ff', 'circle-stroke-width': 3 } });
    mapReady = true;
    updateMap(true);
    for (const id of ['runs', 'lifts']) {
      map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
      map.on('click', id, (e) => {
        const p = e.features[0].properties, it = (p.k === 'run' ? state.runs : state.lifts)[p.i];
        select(it);
        new mapboxgl.Popup({ closeButton: false }).setLngLat(e.lngLat).setHTML(`<b>${p.k === 'run' ? 'Траса' : 'Витяг'} ${esc(it.label || '?')}</b> ${esc(it.name || '')}<br>${fmt(it.len)} м${it.drop != null ? ` · ${fmt(it.drop)} м перепаду` : ''}<br>${flagsFor(it) || '<span class="st-ok">без проблем</span>'}`).addTo(map);
      });
    }
  });
}
function issuePoint(i) { return i.at || i.cs?.[0] || i.item?.cs?.[0] || null; }
function updateMap(fit) {
  if (!mapReady || !state.data) return;
  const f = [];
  state.runs.forEach((r, i) => r.pieces.forEach((p) => f.push({ type: 'Feature', properties: { k: 'run', i, n: r.label, c: DIFF[r.diff][1] }, geometry: { type: 'LineString', coordinates: p.cs } })));
  state.lifts.forEach((l, i) => f.push({ type: 'Feature', properties: { k: 'lift', i, n: l.label, c: LIFT_COLOR }, geometry: { type: 'LineString', coordinates: l.cs } }));
  state.areas.forEach((a) => f.push({ type: 'Feature', properties: { k: 'area' }, geometry: { type: 'Polygon', coordinates: [a.ring] } }));
  map.getSource('items').setData({ type: 'FeatureCollection', features: f });
  map.getSource('issues').setData({ type: 'FeatureCollection', features: state.issues.filter((i) => i.sev !== 'info').map((i) => ({ p: issuePoint(i), s: i.sev })).filter((x) => x.p).map((x) => ({ type: 'Feature', properties: { s: x.s }, geometry: { type: 'Point', coordinates: x.p } })) });
  if (fit) map.fitBounds([[state.bbox[0], state.bbox[1]], [state.bbox[2], state.bbox[3]]], { padding: 30, duration: 0 });
}
function select(it, issue) {
  state.sel = it;
  document.querySelectorAll('tr.sel, .issue.sel').forEach((e) => e.classList.remove('sel'));
  const kind = it?.kind === 'run' ? 'runs' : it?.kind === 'lift' ? 'lifts' : null;
  if (kind) document.querySelector(`[data-row="${kind}:${(kind === 'runs' ? state.runs : state.lifts).indexOf(it)}"]`)?.classList.add('sel');
  if (!mapReady) return;
  const lines = issue?.cs ? [issue.cs] : it?.pieces ? it.pieces.map((p) => p.cs) : it?.cs ? [it.cs] : [];
  const pt = issue && issuePoint(issue);
  const feats = lines.map((cs) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: cs } }));
  if (pt) feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: pt } });
  map.getSource('sel').setData({ type: 'FeatureCollection', features: feats });
  const all = [...lines.flat(), ...(pt ? [pt] : [])];
  if (all.length) { const b = bboxOf(all); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 16, duration: 700 }); }
}

/* ---------- preview: the real map in a frame ---------- */
const PREVIEW = { device: 'phone', debug: true };
function renderPreview() {
  const el = $('[data-pane="preview"]');
  const lite = localStorage.getItem('ski-map:lite') === 'on';
  const q = new URLSearchParams({ ...(state.resort.id !== RESORTS[0].id && { resort: state.resort.id }), ...(PREVIEW.debug && { debug: '1' }) });
  const src = `${MAP_URL.pathname}?${q}`;
  const [w, h, scale] = PREVIEW.device === 'phone' ? [390, 844, 1] : PREVIEW.device === 'tablet' ? [820, 1180, 0.6] : [1440, 900, 0.55];
  el.innerHTML = `<div class="bar">
      ${[['phone', 'Телефон 390×844'], ['tablet', 'Планшет 820×1180'], ['desktop', 'Десктоп 1440×900']].map(([k, l]) => `<button data-device="${k}" aria-pressed="${PREVIEW.device === k}">${l}</button>`).join('')}
      <button data-debug aria-pressed="${PREVIEW.debug}">?debug=1</button>
      <button data-lite aria-pressed="${lite}" title="localStorage ski-map:lite">Lite-режим</button>
      <button data-reload>Перезавантажити</button>
      <a href="${src}" target="_blank">Відкрити окремо ↗</a>
    </div>
    <p class="dim">Справжня мапа з цього ж localhost. ?debug=1 показує FPS, час до першого кадру, тайли й пам'ять. Налаштування (lite, тема, сніг) спільні з мапою — це той самий localStorage.</p>
    <div class="preview"><div class="device" style="width:${w * scale + 16}px"><div style="width:${w * scale}px;height:${h * scale}px;overflow:hidden">
      <iframe src="${src}" style="width:${w}px;height:${h}px;transform:scale(${scale});transform-origin:0 0" title="Ski map preview" allow="geolocation"></iframe></div>
      <div class="cap">${w}×${h}${scale !== 1 ? ` · масштаб ${Math.round(scale * 100)}%` : ''}</div></div></div>`;
}

/* ---------- sources ---------- */
async function timed(fn) { const t0 = performance.now(); try { const v = await fn(); return { ok: true, ms: performance.now() - t0, v }; } catch (e) { return { ok: false, ms: performance.now() - t0, e: e.message || String(e) }; } }
function srcRow(k, sub, st) {
  const cls = !st ? 'st-wait' : st.warn ? 'st-warn' : st.ok ? 'st-ok' : 'st-err';
  const text = !st ? 'перевіряю…' : st.ok ? `${st.text || 'працює'}${st.ms != null ? ` · ${fmt(st.ms)} мс` : ''}` : st.e || 'помилка';
  return `<div class="row"><div><div class="k">${k}</div><div class="dim">${sub}</div></div><div class="s ${cls}">${esc(text)}</div></div>`;
}
async function renderSources() {
  const el = $('[data-pane="sources"]'), r = state.resort;
  const center = r.view?.center || [(state.bbox[0] + state.bbox[2]) / 2, (state.bbox[1] + state.bbox[3]) / 2];
  const rows = {
    token: ['MAPBOX_TOKEN', 'config.js з .env (serve.py) або секрет Actions', TOKEN ? { ok: true, text: `є · ${TOKEN.slice(0, 3)}… · ${TOKEN.length} симв.` } : { ok: false, e: 'немає — додати в .env' }],
    mapbox: ['Mapbox API', 'TileJSON супутника, перевіряє токен і URL', null],
    dem: ['Рельєф Mapbox', 'тайли висот для перевірок і таблиць', DEM.status === 'wait' ? null : DEM.status === 'err' ? { ok: false, e: DEM.error } : { ok: true, warn: DEM.status === 'warn', text: `${DEM.source} · ${DEM.count - DEM.failed}/${DEM.count} тайлів`, ms: DEM.ms }],
    meteo: ['Open-Meteo', 'погода і прогноз у мапі', null],
    data: ['Дані курорту', `${state.file.url} · OSM через scripts/osm_pistes.py`, { ok: true, text: `${kb(state.file.bytes)} · ${Object.entries(state.kinds).map(([k, v]) => `${k} ${v}`).join(', ')}${state.file.modified ? ` · змінено ${new Date(state.file.modified).toLocaleString('uk-UA')}` : ''}`, ms: state.file.ms }],
    overpass: ['Overpass API', 'звідки оновлюються дані OSM', null],
  };
  (r.cams || []).forEach((c, i) => (rows[`cam${i}`] = [`Вебкамера: ${c.name}`, c.img, null]));
  const draw = () => (el.innerHTML = `<div class="list">${Object.values(rows).map(([k, s, st]) => srcRow(k, esc(s), st)).join('')}</div>
    <h3>Оновити дані OSM</h3><p class="dim">Команда з <span class="mono">scripts/osm_pistes.py</span> (межі курорту: ${state.bbox.map((v) => v.toFixed(3)).join(', ')}):</p>
    <pre class="mono" style="white-space:pre-wrap;background:var(--card);padding:10px;border-radius:8px;border:1px solid var(--line)">${esc(`QUERY='[out:json][timeout:90];(way["piste:type"](${state.bbox[1].toFixed(3)},${state.bbox[0].toFixed(3)},${state.bbox[3].toFixed(3)},${state.bbox[2].toFixed(3)});way["aerialway"](${state.bbox[1].toFixed(3)},${state.bbox[0].toFixed(3)},${state.bbox[3].toFixed(3)},${state.bbox[2].toFixed(3)});node["aerialway"="station"](${state.bbox[1].toFixed(3)},${state.bbox[0].toFixed(3)},${state.bbox[3].toFixed(3)},${state.bbox[2].toFixed(3)});way["landuse"="winter_sports"](${state.bbox[1].toFixed(3)},${state.bbox[0].toFixed(3)},${state.bbox[3].toFixed(3)},${state.bbox[2].toFixed(3)}););out tags geom;'
curl -s -A "ski-map" https://overpass-api.de/api/interpreter --data-urlencode "data=$QUERY" > raw.json
python3 scripts/osm_pistes.py raw.json ski-map/${r.file.replace('./', '')}`)}</pre>`);
  draw();
  const set = (k, st) => { rows[k][2] = st; draw(); };
  const jobs = [
    TOKEN && timed(async () => { const res = await fetch(`https://api.mapbox.com/v4/mapbox.satellite.json?access_token=${TOKEN}`); if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 401 || res.status === 403 ? ' — токен не приймається для цього URL' : ''}`); }).then((s) => set('mapbox', s)),
    timed(async () => { const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${center[1]}&longitude=${center[0]}&current=temperature_2m,snow_depth`); if (!res.ok) throw new Error(`HTTP ${res.status}`); const j = await res.json(); return `${j.current.temperature_2m}° · сніг ${j.current.snow_depth ?? '–'} м`; }).then((s) => set('meteo', { ...s, text: s.v })),
    timed(async () => { const res = await fetch('https://overpass-api.de/api/status'); if (!res.ok) throw new Error(`HTTP ${res.status}`); const t = await res.text(); const m = t.match(/(\d+) slots available now/); return m ? `${m[1]} слоти вільні` : t.split('\n')[3] || 'відповідає'; }).then((s) => set('overpass', { ...s, text: s.v, warn: s.ok && /^0 /.test(s.v || '') })),
    ...(r.cams || []).map((c, i) => timed(() => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(`${im.naturalWidth}×${im.naturalHeight}`); im.onerror = () => no(new Error('картинка не завантажилась')); im.src = `${c.img}?v=${Date.now()}`; })).then((s) => set(`cam${i}`, { ...s, text: s.v }))),
  ];
  await Promise.all(jobs.filter(Boolean));
}

/* ---------- build and cache ---------- */
async function renderBuild() {
  const el = $('[data-pane="build"]');
  el.innerHTML = '<p class="dim">Рахую…</p>';
  const swText = await fetch(new URL('sw.js', MAP_URL), { cache: 'no-store' }).then((r) => r.text()).catch(() => '');
  const version = swText.match(/const CACHE = '([^']+)'/)?.[1];
  const shell = [...(swText.match(/const SHELL = \[([\s\S]*?)\];/)?.[1] || '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const libs = [...(swText.match(/const MAPBOX_LIB = \[([\s\S]*?)\];/)?.[1] || '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const files = await Promise.all([...shell, ...libs].map(async (f) => {
    const u = new URL(f, MAP_URL);
    try { const res = await fetch(u, { cache: 'no-store' }); const b = await res.arrayBuffer(); return { f: f === './' ? './ (index)' : f.replace(/^https:\/\/api\.mapbox\.com\//, ''), bytes: b.byteLength, ok: res.ok }; } catch { return { f, bytes: null, ok: false }; }
  }));
  files.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
  const total = files.reduce((a, f) => a + (f.bytes || 0), 0), max = files[0]?.bytes || 1;

  let swInfo = 'Service worker не підтримується';
  let caches2 = [];
  if ('serviceWorker' in navigator) {
    const regs = await navigator.serviceWorker.getRegistrations();
    swInfo = regs.length ? regs.map((r) => `${new URL(r.scope).pathname} · ${r.active ? r.active.state : 'не активний'}${r.waiting ? ' · є новий, чекає' : ''}`).join('<br>') : 'не зареєстрований (відкрийте мапу один раз)';
  }
  if (window.caches) caches2 = await Promise.all((await caches.keys()).map(async (k) => ({ k, n: (await (await caches.open(k)).keys()).length })));

  const ls = Object.keys(localStorage).filter((k) => k.startsWith('ski-map')).sort().map((k) => ({ k, v: localStorage.getItem(k) }));
  el.innerHTML = `<h3>Файли застосунку (з sw.js → SHELL)</h3>
    <p class="dim">Разом ${kb(total)} без стиснення. Розміри — з цього сервера, тож це те, що відправиться на Pages.</p>
    <div class="tbl-wrap" style="max-height:none"><table><tbody>${files.map((f) => `<tr><td class="mono">${esc(f.f)}${f.ok ? '' : ' <span class="flag err">немає</span>'}</td><td style="width:40%"><div style="height:8px;border-radius:4px;background:var(--accent);opacity:.7;width:${((f.bytes || 0) / max) * 100}%"></div></td><td class="num">${kb(f.bytes)}</td><td class="num dim">${fmt(((f.bytes || 0) / total) * 100)}%</td></tr>`).join('')}</tbody></table></div>
    <h3>Service worker і кеш</h3>
    <div class="list">
      <div class="row"><div><div class="k">Версія в sw.js</div><div class="dim">змінювати при кожній зміні файлів, інакше телефони тримають старе</div></div><div class="s mono">${esc(version || '?')}</div></div>
      <div class="row"><div><div class="k">Реєстрації</div></div><div class="s">${swInfo}</div></div>
      <div class="row"><div><div class="k">Кеші в браузері</div></div><div class="s mono">${caches2.map((c) => `${esc(c.k)} (${c.n})${c.k === version ? ' ✓' : c.k.startsWith('ski-map') ? ' <span class="st-warn">старий</span>' : ''}`).join('<br>') || '–'}</div></div>
      ${shell.filter((f) => !files.find((x) => x.f === f && x.ok) && f !== './').length ? `<div class="row"><div class="k st-err">У SHELL є файли, яких немає</div><div class="s mono">${shell.filter((f) => files.find((x) => x.f === f && !x.ok)).join(', ')}</div></div>` : ''}
    </div>
    <div class="bar" style="margin-top:8px"><button data-clear-sw>Видалити кеші й зняти service worker</button></div>
    <h3>Налаштування мапи (localStorage)</h3>
    <div class="tbl-wrap" style="max-height:none"><table><tbody>${ls.map((x) => `<tr><td class="mono">${esc(x.k)}</td><td class="mono dim">${esc(x.v.length > 60 ? `${x.v.slice(0, 60)}… (${kb(x.v.length)})` : x.v)}</td><td class="num"><button data-ls-del="${esc(x.k)}">×</button></td></tr>`).join('') || '<tr><td class="dim">порожньо</td></tr>'}</tbody></table></div>
    <div class="bar" style="margin-top:8px"><button data-ls-clear>Скинути всі налаштування мапи</button></div>`;
}

/* ---------- shell ---------- */
function renderHeader() {
  const r = state.resort;
  $('[data-resorts]').innerHTML = RESORTS.map((x) => `<button data-resort="${x.id}" aria-pressed="${x.id === r.id}">${esc(x.name)}</button>`).join('');
  const q = r.id !== RESORTS[0].id ? `?resort=${r.id}` : '';
  const c = r.view?.center || [(state.bbox?.[0] + state.bbox?.[2]) / 2, (state.bbox?.[1] + state.bbox?.[3]) / 2];
  $('[data-links]').innerHTML = `<a href="${MAP_URL.pathname}${q}" target="_blank">Мапа ↗</a><a href="${MAP_URL.pathname}${q}${q ? '&' : '?'}debug=1" target="_blank">Мапа ?debug=1 ↗</a>`
    + (state.bbox ? `<a href="https://www.openstreetmap.org/edit#map=15/${c[1].toFixed(4)}/${c[0].toFixed(4)}" target="_blank">Редагувати OSM ↗</a><a href="https://www.opensnowmap.org/?zoom=14&lat=${c[1].toFixed(4)}&lon=${c[0].toFixed(4)}" target="_blank">OpenSnowMap ↗</a>` : '');
}
function showTab(t) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === t));
  document.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== t));
  if (t !== 'preview') $('[data-pane="preview"]').innerHTML = ''; // one WebGL map less while it isn't shown
  if (t === 'preview') renderPreview();
  if (t === 'sources') renderSources();
  if (t === 'build') renderBuild();
}
async function openResort(id) {
  state.sel = null;
  DEM.ready = null; DEM.status = 'wait';
  const url = new URL(location.href);
  if (id === RESORTS[0].id) url.searchParams.delete('resort'); else url.searchParams.set('resort', id);
  history.replaceState(null, '', url);
  state.resort = RESORTS.find((x) => x.id === id) || RESORTS[0];
  renderHeader();
  try { await loadResort(id); } catch (e) { $('[data-pane="checks"]').innerHTML = `<p class="st-err">Не вдалося завантажити дані: ${esc(e.message)}</p>`; return; }
  renderHeader();
  updateMap(true);
  showTab(tabNow());
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, [data-issue], [data-row], th[data-sort]');
  if (!t || e.target.closest('a')) return;
  const d = t.dataset;
  if (d.tab) { location.hash = d.tab; }
  else if (d.resort) openResort(d.resort);
  else if (d.sev) { $('[data-pane="checks"]').dataset.sev = d.sev; renderChecks(); }
  else if (t.hasAttribute('data-copy-report')) { await navigator.clipboard.writeText(report()); toast('Звіт скопійовано'); }
  else if (d.issue) { const i = state.issues[+d.issue]; select(i.item, i); t.classList.add('sel'); }
  else if (d.row) { const [k, i] = d.row.split(':'); select((k === 'runs' ? state.runs : state.lifts)[+i]); }
  else if (d.sort) { const [k, key] = d.sort.split(':'); const s = state.sort[k]; state.sort[k] = [key, s[0] === key ? -s[1] : 1]; k === 'runs' ? renderRuns() : renderLifts(); }
  else if (d.csv) csv(d.csv);
  else if (d.device) { PREVIEW.device = d.device; renderPreview(); }
  else if (t.hasAttribute('data-debug')) { PREVIEW.debug = !PREVIEW.debug; renderPreview(); }
  else if (t.hasAttribute('data-lite')) { localStorage.setItem('ski-map:lite', localStorage.getItem('ski-map:lite') === 'on' ? 'off' : 'on'); renderPreview(); }
  else if (t.hasAttribute('data-reload')) renderPreview();
  else if (t.hasAttribute('data-clear-sw')) {
    for (const r of await navigator.serviceWorker?.getRegistrations?.() || []) await r.unregister();
    for (const k of await caches.keys()) await caches.delete(k);
    toast('Кеші видалено, service worker знято'); renderBuild();
  } else if (d.lsDel) { localStorage.removeItem(d.lsDel); renderBuild(); }
  else if (t.hasAttribute('data-ls-clear')) { Object.keys(localStorage).filter((k) => k.startsWith('ski-map')).forEach((k) => localStorage.removeItem(k)); toast('Налаштування скинуто'); renderBuild(); }
});
document.addEventListener('input', (e) => {
  const k = e.target.dataset?.q;
  if (!k) return;
  state.q[k] = e.target.value;
  const pos = e.target.selectionStart;
  k === 'runs' ? renderRuns() : renderLifts();
  const inp = document.querySelector(`[data-q="${k}"]`); inp.focus(); inp.setSelectionRange(pos, pos);
});
addEventListener('hashchange', () => showTab(tabNow()));

initMap();
openResort(params.get('resort') || RESORTS[0].id);
