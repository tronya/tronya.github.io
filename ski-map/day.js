// "My day": records your GPS track on the slopes and counts runs, lifts, downhill distance,
// vertical and top speed. Days stay in this browser (localStorage), one per date.
// ?sim in the URL replays a made-up day (a lift up, a run down, again and again) so the panel
// can be checked away from the mountain; a simulated day is never saved.
import { T, TN, LOCALE } from './i18n.js';

const KEY = 'ski-map:days';
const KEEP_DAYS = 60;
const MIN_STEP_M = 6;      // ignore GPS jitter smaller than this
const MAX_ACC_M = 35;      // ignore fixes less accurate than this
const HYST_M = 25;         // climb or drop this much to count as a new lift or run
const GAP_S = 120;         // a longer gap breaks the track (pause, tunnel, phone in pocket)
const MAX_KMH = 130;

const M_PER_DEG = 111320;
export function dist(a, b) {
  const kx = Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * kx, b[1] - a[1]) * M_PER_DEG;
}
const eleOf = (p) => (p.e ?? p.a ?? null);

// Stats for a list of points { x: lng, y: lat, e: terrain m, a: GPS altitude m, t: ms, v: m/s, b: breaks the line }.
export function analyze(points) {
  const s = { runs: 0, lifts: 0, downhill: 0, vertical: 0, topSpeed: 0, start: null, end: null, moving: 0 };
  if (!points.length) return s;
  s.start = points[0].t;
  s.end = points[points.length - 1].t;
  let state = null, hi = null, lo = null, runTop = null, prev = null;
  for (const p of points) {
    const e = eleOf(p);
    if (e != null) {
      if (hi == null) { hi = lo = runTop = e; }
      if (state !== 'up' && e - lo > HYST_M) { if (state === 'down') s.vertical += runTop - lo; state = 'up'; s.lifts++; hi = e; }
      else if (state !== 'down' && hi - e > HYST_M) { state = 'down'; s.runs++; runTop = hi; lo = e; }
      if (state === 'up') hi = Math.max(hi, e); else if (state === 'down') lo = Math.min(lo, e); else { hi = Math.max(hi, e); lo = Math.min(lo, e); }
    }
    if (prev && !p.b) {
      const dt = (p.t - prev.t) / 1000;
      if (dt > 0 && dt <= GAP_S) {
        const d = dist([prev.x, prev.y], [p.x, p.y]);
        s.moving += dt;
        if (state === 'down') {
          s.downhill += d;
          const v = p.v != null && p.v >= 0 ? p.v : dt >= 2 ? d / dt : 0;
          if (v * 3.6 <= MAX_KMH) s.topSpeed = Math.max(s.topSpeed, v);
        }
      }
    }
    prev = p;
  }
  if (state === 'down') s.vertical += runTop - lo;
  return s;
}

// Track as a MultiLineString, split where the recording paused.
function trackGeo(points) {
  const lines = [];
  let cur = null, prev = null;
  for (const p of points) {
    if (!cur || p.b || (prev && (p.t - prev.t) / 1000 > GAP_S)) { cur = []; lines.push(cur); }
    cur.push([p.x, p.y]);
    prev = p;
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines.filter((l) => l.length > 1) } };
}

/* ---------- storage ---------- */
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function loadDays() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function saveDays(days) {
  const keys = Object.keys(days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[k];
  try { localStorage.setItem(KEY, JSON.stringify(days)); } catch { /* full or private mode: keep it in memory */ }
}

/* ---------- formatting ---------- */
const km = (m) => (m >= 1000 ? T('{n} km', { n: (m / 1000).toFixed(1) }) : T('{n} m', { n: Math.round(m) }));
const hm = (s) => { const m = Math.round(s / 60); return m >= 60 ? T('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 }) : T('{m} min', { m }); };
const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
const dayName = (k) => { const [y, m, d] = k.split('-').map(Number); return k === dayKey() ? T('Today') : dayFmt.format(new Date(y, m - 1, d)); };

function elevationSVG(points) {
  const pts = points.filter((p) => eleOf(p) != null);
  if (pts.length < 3) return '';
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
  const es = pts.map(eleOf), lo = Math.min(...es), hi = Math.max(...es), span = Math.max(hi - lo, 20);
  const W = 280, H = 46;
  const step = Math.max(1, Math.floor(pts.length / 300));
  const xy = [];
  for (let i = 0; i < pts.length; i += step) xy.push(`${(((pts[i].t - t0) / (t1 - t0 || 1)) * W).toFixed(1)},${(H - 3 - ((es[i] - lo) / span) * (H - 8)).toFixed(1)}`);
  return `<svg class="day-prof" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="${T('Elevation through the day')}">
    <polygon points="0,${H} ${xy.join(' ')} ${W},${H}" fill="var(--track)" opacity=".16"/>
    <polyline points="${xy.join(' ')}" fill="none" stroke="var(--track)" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>
    <div class="day-range"><span>${T('{n} m', { n: Math.round(lo) })}</span><span>${T('{n} m', { n: Math.round(hi) })}</span></div>`;
}

/* ---------- the feature ---------- */
// map: the Mapbox map; el: the panel; btn: its toolbar button; resort(): current resort id;
// toast(msg); simRoute(): [lng, lat][] for the simulated day, or null.
export function createDay({ map, el, btn, resort, toast, simRoute, onOpen, beforeMove }) {
  const SIM = new URLSearchParams(location.search).has('sim');
  const days = SIM ? {} : loadDays();
  let viewing = dayKey();
  let recording = false, watchId = null, simTimer = null, wake = null, lastFix = null, breakNext = true;
  let installed = false, confirmDelete = false;

  const today = () => (days[dayKey()] ??= { resort: resort(), points: [] });
  const shown = () => days[viewing] || { points: [] };

  function install(before) {
    if (installed || !map) return;
    map.addSource('day', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addSource('day-me', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'day-glow', type: 'line', source: 'day', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff5fd2', 'line-width': 10, 'line-blur': 6, 'line-opacity': 0.35 } }, before);
    map.addLayer({ id: 'day-line', type: 'line', source: 'day', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff8be0', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 16, 4] } }, before);
    map.addLayer({ id: 'day-me', type: 'circle', source: 'day-me', paint: { 'circle-radius': 7, 'circle-color': '#fff', 'circle-stroke-color': '#ff5fd2', 'circle-stroke-width': 3, 'circle-pitch-alignment': 'map' } });
    installed = true;
    draw();
  }

  function draw() {
    if (!installed) return;
    const pts = shown().points;
    map.getSource('day').setData({ type: 'FeatureCollection', features: pts.length > 1 ? [trackGeo(pts)] : [] });
    const me = recording && viewing === dayKey() && lastFix ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lastFix.x, lastFix.y] } }] : [];
    map.getSource('day-me').setData({ type: 'FeatureCollection', features: me });
  }

  // Terrain heights for points recorded before the 3D tiles there had loaded.
  function backfill(pts) {
    if (!map?.getTerrain()) return;
    for (const p of pts) if (p.e == null) { const e = map.queryTerrainElevation([p.x, p.y], { exaggerated: false }); if (e != null) p.e = Math.round(e); }
  }

  function render() {
    if (el.hidden) return;
    const day = shown(), pts = day.points;
    backfill(pts);
    const s = analyze(pts);
    const isToday = viewing === dayKey();
    const acc = lastFix?.acc != null ? ` · GPS ±${Math.round(lastFix.acc)} m` : '';
    const status = isToday
      ? recording ? `<span class="rec"></span>${T('Recording')}${SIM ? T(' a simulated day') : ''}${acc}` : pts.length ? T('Paused') : T('Press Start when you get to the slope.')
      : `${dayName(viewing)}${day.resort ? ` · ${T(day.resort[0].toUpperCase() + day.resort.slice(1))}` : ''}`;
    let others = Object.keys(days).filter((k) => days[k].points.length > 1).sort().reverse();
    if (others.length === 1 && others[0] === viewing) others = []; // no list for just the day on screen
    const parts = {
      status,
      stats: `
        <div><b>${km(s.downhill)}</b><span>${T('downhill')}</span></div>
        <div><b>${T('{n} m', { n: Math.round(s.vertical) })}</b><span>${T('vertical')}</span></div>
        <div><b>${s.runs}</b><span>${TN(s.runs, 'run')}</span></div>
        <div><b>${s.lifts}</b><span>${TN(s.lifts, 'lift')}</span></div>
        <div><b>${Math.round(s.topSpeed * 3.6)} ${T('km/h')}</b><span>${T('top speed')}</span></div>
        <div><b>${s.start ? hm((s.end - s.start) / 1000) : T('{m} min', { m: 0 })}</b><span>${T('on the slope')}</span></div>`,
      prof: elevationSVG(pts),
      btns: `
        ${isToday ? `<button class="main" data-day-act="${recording ? 'pause' : 'start'}">${recording ? T('Pause') : pts.length ? T('Resume') : T('Start')}</button>` : `<button data-day-act="today">${T('Back to today')}</button>`}
        ${pts.length > 1 ? `<button data-day-act="fit">${T('Show track')}</button>` : ''}
        ${pts.length && !recording ? `<button data-day-act="delete">${confirmDelete ? T('Tap again to delete') : T('Delete')}</button>` : ''}`,
      note: isToday && recording ? T('Keep this page open: the screen stays on while recording, and a locked phone stops the GPS.') : '',
      list: others.length ? `<div class="day-list-h">${T('Days')}</div>${others.map((k) => {
        const st = analyze(days[k].points);
        return `<button data-day="${k}" aria-pressed="${k === viewing}"><span>${dayName(k)}</span><span>${km(st.downhill)} · ${st.runs} ${TN(st.runs, 'run')}</span></button>`;
      }).join('')}` : '',
    };
    // Only the parts that changed are replaced, so a button under the finger survives a GPS update.
    if (!el.firstElementChild) {
      el.innerHTML = `<div class="route-head"><span>${T('My day')}</span><button data-day-act="close" title="${T('Close')}">✕</button></div>
        <p class="day-status" data-slot="status"></p><div class="day-stats" data-slot="stats"></div><div data-slot="prof"></div>
        <div class="day-btns" data-slot="btns"></div><p class="day-note" data-slot="note"></p><div class="day-list" data-slot="list"></div>`;
    }
    for (const [k, html] of Object.entries(parts)) {
      const slot = el.querySelector(`[data-slot="${k}"]`);
      if (slot._html !== html) { slot.innerHTML = html; slot._html = html; }
      slot.hidden = !html;
    }
  }

  /* recording */
  function addFix(x, y, alt, acc, v, t) {
    if (acc != null && acc > MAX_ACC_M) { lastFix = { ...(lastFix || { x, y }), acc }; render(); return; }
    const day = today();
    const prev = day.points[day.points.length - 1];
    lastFix = { x, y, acc };
    if (prev && !breakNext && dist([prev.x, prev.y], [x, y]) < MIN_STEP_M) { draw(); return; }
    const e = map?.getTerrain() ? map.queryTerrainElevation([x, y], { exaggerated: false }) : null;
    const p = { x: +x.toFixed(6), y: +y.toFixed(6), t, e: e != null ? Math.round(e) : null, a: alt != null ? Math.round(alt) : null };
    if (v != null && v >= 0) p.v = +v.toFixed(1);
    if (breakNext) { p.b = 1; breakNext = false; }
    day.points.push(p);
    if (!SIM) saveDays(days);
    draw();
    render();
  }

  async function keepAwake() {
    try { if (recording && 'wakeLock' in navigator && document.visibilityState === 'visible' && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => (wake = null)); } } catch { /* not allowed: fine */ }
  }
  document.addEventListener('visibilitychange', keepAwake);

  function start() {
    viewing = dayKey();
    breakNext = true;
    if (SIM) return startSim();
    if (!('geolocation' in navigator)) { toast(T('This browser has no GPS access.')); return; }
    recording = true;
    watchId = navigator.geolocation.watchPosition(
      (pos) => { const c = pos.coords; addFix(c.longitude, c.latitude, c.altitude, c.accuracy, c.speed, pos.timestamp); },
      (err) => { toast(err.code === 1 ? T('Location is blocked for this site. Allow it in the browser settings.') : T('Waiting for GPS…')); if (err.code === 1) stop(); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
    );
    keepAwake();
    btn.setAttribute('aria-pressed', 'true');
    btn.classList.add('recording');
    render();
  }
  function stop() {
    recording = false;
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    clearInterval(simTimer);
    simTimer = null;
    wake?.release().catch(() => {});
    wake = null;
    btn.classList.remove('recording');
    btn.setAttribute('aria-pressed', String(!el.hidden));
    draw();
    render();
  }

  // A made-up day: up the lift (path up to cutAt), down the runs, round and round, 2 s per GPS fix.
  function startSim() {
    const path = simRoute?.();
    if (!path) { toast(T('The resort is still loading. Try again in a moment.')); return; }
    const cum = [0];
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + dist(path[k - 1], path[k]));
    const total = cum[cum.length - 1], top = cum[path.cutAt];
    recording = true;
    btn.classList.add('recording');
    let s = 0, k = 1, t = Date.now();
    simTimer = setInterval(() => {
      for (let n = 0; n < 3; n++) {
        s += (s < top ? 5 : 9 + Math.random() * 7) * 2;
        if (s >= total) { s = 0; k = 1; }
        const up = s < top, v = up ? 5 : 9 + Math.random() * 7;
        while (k < cum.length - 1 && cum[k] < s) k++;
        const a = path[k - 1], b = path[k], f = (s - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
        t += 2000;
        // Made-up GPS altitude (used only where the 3D terrain has no height): 400 m up the lift, 400 m down the runs.
        const alt = up ? 900 + (s / top) * 400 : 1300 - ((s - top) / (total - top || 1)) * 400;
        addFix(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, alt, 5, v, t);
      }
    }, 120);
    render();
  }

  function fit() {
    const pts = shown().points;
    if (pts.length < 2 || !map) return;
    beforeMove?.(); // stop the opening orbit, or it turns the camera away again
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: { top: 120, bottom: 120, left: 60, right: 380 > innerWidth / 2 ? 60 : 380 }, maxZoom: 15.5, duration: 1200 });
  }

  function open() {
    el.hidden = false;
    btn.setAttribute('aria-pressed', 'true');
    onOpen?.();
    render();
    draw();
  }
  function close() {
    el.hidden = true;
    if (!recording) btn.setAttribute('aria-pressed', 'false');
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.dayAct;
    if (b.dataset.day) { viewing = b.dataset.day; draw(); render(); fit(); }
    else if (act === 'close') close();
    else if (act === 'start') start();
    else if (act === 'pause') stop();
    else if (act === 'fit') fit();
    else if (act === 'today') { viewing = dayKey(); draw(); render(); }
    else if (act === 'delete') {
      if (!confirmDelete) { confirmDelete = true; render(); setTimeout(() => { confirmDelete = false; render(); }, 3000); return; }
      confirmDelete = false;
      delete days[viewing];
      if (!SIM) saveDays(days);
      viewing = dayKey();
      draw(); render();
    }
  });

  return { install, open, close, toggle: () => (el.hidden ? open() : close()), isOpen: () => !el.hidden };
}
