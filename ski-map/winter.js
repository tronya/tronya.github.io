// Winter decorations for the ski map: spruces with twinkling garlands, skiers leaving puffs of snow,
// mist drifting in the valleys, a sky with stars, moon and sun, chimney smoke over huts, New Year
// fireworks and a slow camera orbit when the map opens.
//
// Trees, garlands, huts, skiers and mist are ordinary Mapbox layers. The sky, smoke and fireworks are
// drawn on one 2D canvas over the map. Phones get fewer of everything (see BUDGET).

import { box } from './lifts3d.js';

const M = 111320; // metres per degree of latitude
const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

import { PHONE } from './perf.js';
// Skiers are off for now (they did not look good); set skiers > 0 to bring them back.
const BUDGET = PHONE
  ? { trees: 700, lit: 50, skiers: 0, huts: 8, stars: 1500, spark: 34, fps: 30, dpr: 1.5, skierMs: 80, mist: 6 }
  : { trees: 1500, lit: 140, skiers: 0, huts: 16, stars: 2600, spark: 64, fps: 60, dpr: 2, skierMs: 45, mist: 10 };

const BULB = ['#ff4d4d', '#ffd34d', '#4dd2ff', '#7dff6a', '#ff7ad9'];
const JACKET = ['#ff4d4d', '#ffd34d', '#4dd2ff', '#ff7ad9', '#7dff6a', '#ff9a3c', '#ffffff', '#b48cff'];
const GREEN = ['#1d3a29', '#21422e', '#264a33', '#2c533a'];
const SPEED = { novice: 6, easy: 8, intermediate: 11, advanced: 14, expert: 15, freeride: 12, other: 8 };

/* ---------- small geometry helpers (local metric frame) ---------- */
const off = (c, x, y) => [c[0] + x / (Math.cos(c[1] * RAD) * M), c[1] + y / M];
function ring(c, r, n = 6, rot = 0) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = rot + (i % n) * ((2 * Math.PI) / n); pts.push(off(c, Math.cos(a) * r, Math.sin(a) * r)); }
  return pts;
}
function starRing(c, r) {
  const pts = [];
  for (let i = 0; i <= 10; i++) { const a = Math.PI / 2 + (i % 10) * (Math.PI / 5), k = i % 2 ? r * 0.42 : r; pts.push(off(c, Math.cos(a) * k, Math.sin(a) * k)); }
  return pts;
}
const solid = (coords, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [coords] } });
const pt = (c, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: c } });
// A glow is a very short line with round caps: lines are draped on the terrain, so buildings hide them
// (a circle layer is drawn over 3D buildings and the light shone through them).
const glowPt = (c, props) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: [c, [c[0] + 1e-5, c[1]]] } });
const fc = (features = []) => ({ type: 'FeatureCollection', features });

function seeded(str) {
  let h = 1779033703;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function measure(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    cum.push(cum[i - 1] + Math.hypot((b[0] - a[0]) * Math.cos(a[1] * RAD), b[1] - a[1]) * M);
  }
  return { path, cum, length: cum[cum.length - 1] };
}
function along(l, d) {
  d = clamp(d, 0, l.length);
  let lo = 1, hi = l.cum.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (l.cum[m] < d) lo = m + 1; else hi = m; }
  const i = lo, t = (d - l.cum[i - 1]) / (l.cum[i] - l.cum[i - 1] || 1), a = l.path[i - 1], b = l.path[i];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/* ---------- sun and moon (low precision, plenty for decoration) ---------- */
function altAz(ra, dec, lng, lat, d) {
  const ha = (280.16 + 360.9856235 * d) * RAD + lng * RAD - ra, la = lat * RAD;
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(dec) * Math.cos(la)) + Math.PI; // from north, clockwise
  return { alt: alt / RAD, az: (az / RAD) % 360 };
}
function eclToEq(lon, lat, d) {
  const e = (23.439 - 3.6e-7 * d) * RAD;
  return { ra: Math.atan2(Math.sin(lon) * Math.cos(e) - Math.tan(lat) * Math.sin(e), Math.cos(lon)), dec: Math.asin(Math.sin(lat) * Math.cos(e) + Math.cos(lat) * Math.sin(e) * Math.sin(lon)) };
}
function sky(lng, lat, date = new Date()) {
  const d = date / 864e5 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const sunLon = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const s = eclToEq(sunLon, 0, d);
  const L = (218.316 + 13.176396 * d) * RAD, Mm = (134.963 + 13.064993 * d) * RAD, F = (93.272 + 13.22935 * d) * RAD;
  const moonLon = L + 6.289 * RAD * Math.sin(Mm), moonLat = 5.128 * RAD * Math.sin(F);
  const m = eclToEq(moonLon, moonLat, d);
  const elong = Math.acos(Math.cos(moonLon - sunLon) * Math.cos(moonLat));
  const waxing = Math.sin(moonLon - sunLon) > 0;
  return { sun: altAz(s.ra, s.dec, lng, lat, d), moon: altAz(m.ra, m.dec, lng, lat, d), lit: (1 - Math.cos(elong)) / 2, waxing };
}

// Kyiv wall-clock time, for the New Year fireworks.
const kyivFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' });
function newYearNight(date = new Date()) {
  const p = Object.fromEntries(kyivFmt.formatToParts(date).map((x) => [x.type, +x.value]));
  return (p.month === 12 && p.day === 31 && p.hour >= 20) || (p.month === 1 && p.day === 1 && p.hour < 3);
}

/* ---------- sprites for the canvas ---------- */
function sprite(size, stops) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'), gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) gr.addColorStop(o, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}
const PUFF_DAY = sprite(64, [[0, 'rgba(225,229,234,1)'], [0.5, 'rgba(215,220,226,.55)'], [1, 'rgba(210,215,222,0)']]);
const PUFF_NIGHT = sprite(64, [[0, 'rgba(150,158,172,1)'], [0.5, 'rgba(130,138,152,.5)'], [1, 'rgba(120,128,140,0)']]);
const WARM = sprite(64, [[0, 'rgba(255,200,110,.9)'], [0.4, 'rgba(255,170,80,.35)'], [1, 'rgba(255,150,60,0)']]);
const GLOW_SUN = sprite(256, [[0, 'rgba(255,250,230,1)'], [0.08, 'rgba(255,240,200,.95)'], [0.2, 'rgba(255,214,150,.35)'], [0.55, 'rgba(255,190,120,.08)'], [1, 'rgba(255,180,110,0)']]);
const GLOW_MOON = sprite(128, [[0, 'rgba(200,215,255,.35)'], [0.4, 'rgba(170,190,240,.12)'], [1, 'rgba(150,170,230,0)']]);
// Clouds: each sprite is a heap of soft puffs, domed in the middle with a flat base, lit from above
// (bright tops, grey-blue undersides), so they read as cumulus and not as round blots.
function cloudSprite(night, seed) {
  let x = seed * 9301 + 49297;
  const r01 = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const W = 320, H = 140, base = H * 0.78;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const n = 26 + Math.floor(r01() * 14);
  for (let i = 0; i < n; i++) {
    const u = 0.12 + r01() * 0.76;                       // across the cloud
    const dome = Math.sin(u * Math.PI) ** 1.4;            // taller in the middle
    const r = (10 + r01() * 16) * (0.6 + dome * 0.9);
    const cx = u * W, cy = base - r * 0.55 - dome * r01() * H * 0.42;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, 'rgba(255,255,255,.55)');
    gr.addColorStop(0.55, 'rgba(255,255,255,.32)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.fill();
  }
  // Light from above: colour the white puffs with a top-to-bottom gradient.
  g.globalCompositeOperation = 'source-atop';
  const sh = g.createLinearGradient(0, 0, 0, base + 10);
  if (night) { sh.addColorStop(0, 'rgb(112,122,146)'); sh.addColorStop(1, 'rgb(46,52,68)'); }
  else { sh.addColorStop(0, 'rgb(252,252,250)'); sh.addColorStop(0.55, 'rgb(226,230,236)'); sh.addColorStop(1, 'rgb(150,160,178)'); }
  g.fillStyle = sh;
  g.fillRect(0, 0, W, H);
  // Soften the flat base so it fades into haze.
  g.globalCompositeOperation = 'destination-out';
  const fade = g.createLinearGradient(0, base - 14, 0, base + 8);
  fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = fade;
  g.fillRect(0, base - 14, W, H - base + 14);
  return c;
}
const CLOUDS_DAY = Array.from({ length: 6 }, (_, i) => cloudSprite(false, i + 1));
const CLOUDS_NIGHT = Array.from({ length: 6 }, (_, i) => cloudSprite(true, i + 1));
function moonSprite(lit, waxing) {
  const s = 64, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d'), r = s / 2 - 2;
  g.fillStyle = '#eef2ff';
  g.beginPath(); g.arc(s / 2, s / 2, r, 0, 2 * Math.PI); g.fill();
  // Shadow: a disc shifted sideways; the lit fraction sets how far.
  g.globalCompositeOperation = 'destination-out';
  const k = (1 - lit) * 2; // 0 = full, 2 = new
  if (k > 0.04) {
    g.beginPath();
    g.ellipse(s / 2 + (waxing ? -1 : 1) * (2 - k) * r, s / 2, r, r, 0, 0, 2 * Math.PI);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = 'rgba(30,40,70,.18)'; // a few maria
  for (const [x, y, rr] of [[-0.25, -0.2, 0.22], [0.2, 0.15, 0.18], [-0.05, 0.35, 0.12]]) { g.beginPath(); g.arc(s / 2 + x * r, s / 2 + y * r, rr * r, 0, 2 * Math.PI); g.fill(); }
  g.globalCompositeOperation = 'destination-in';
  g.beginPath(); g.arc(s / 2, s / 2, r, 0, 2 * Math.PI); g.fill();
  return c;
}

// Point in polygon ring, and "within d metres of a polyline" (all in local metres).
function pip(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function near(p, pts, d) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1];
    const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    if (Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < d) return true;
  }
  return false;
}

/* ---------- placing trees ---------- */
// Spruces grow in bands along the runs, never on a run or under a lift.
function placeTrees(features, lifts, seed, n) {
  const rnd = seeded(seed);
  const lines = features.filter((f) => (f.properties.kind === 'piste' || f.properties.kind === 'lift') && f.geometry.type === 'LineString');
  const pistes = lines.filter((f) => f.properties.kind === 'piste');
  if (!pistes.length) return { trees: [], o: [0, 0] };
  const all = lines.flatMap((f) => f.geometry.coordinates);
  const o = [all.reduce((a, c) => a + c[0], 0) / all.length, all.reduce((a, c) => a + c[1], 0) / all.length];
  const kx = Math.cos(o[1] * RAD) * M;
  const xy = (c) => [(c[0] - o[0]) * kx, (c[1] - o[1]) * M];
  const ll = (p) => [o[0] + p[0] / kx, o[1] + p[1] / M];

  // Segments in a 40 m grid, for "how far is the nearest run or lift".
  const CELL = 40, grid = new Map(), segs = [];
  const key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
  for (const f of lines) {
    const cs = f.geometry.coordinates.map(xy);
    for (let i = 1; i < cs.length; i++) {
      const s = [cs[i - 1], cs[i]], id = segs.push(s) - 1;
      const len = Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]), steps = Math.ceil(len / 20);
      const seen = new Set();
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, x = s[0][0] + (s[1][0] - s[0][0]) * t, y = s[0][1] + (s[1][1] - s[0][1]) * t;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const kk = key(x + dx * CELL, y + dy * CELL);
          if (seen.has(kk)) continue;
          seen.add(kk);
          (grid.get(kk) || grid.set(kk, []).get(kk)).push(id);
        }
      }
    }
  }
  const clearance = (p) => {
    let best = Infinity;
    for (const id of grid.get(key(p[0], p[1])) || []) {
      const [a, b] = segs[id], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      best = Math.min(best, Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]));
    }
    return best;
  };

  const near = new Map(), NC = 9, nk = (p) => `${Math.floor(p[0] / NC)},${Math.floor(p[1] / NC)}`;
  const crowded = (p) => {
    const cx = Math.floor(p[0] / NC), cy = Math.floor(p[1] / NC);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of near.get(`${cx + dx},${cy + dy}`) || []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 6) return true;
    return false;
  };

  // Rows of spruces along both edges of every run, in small clumps, never on another run or lift.
  // Spacing stretches so the whole resort fits the budget. Water, roads and buildings are cleared later (prune).
  const runsXY = pistes.map((f) => f.geometry.coordinates.map(xy));
  let total = 0;
  for (const cs of runsXY) for (let i = 1; i < cs.length; i++) total += Math.hypot(cs[i][0] - cs[i - 1][0], cs[i][1] - cs[i - 1][1]);
  const step = Math.max(9, (total * 2) / n); // more spots than needed: some fall on other runs and are skipped
  let trees = [];
  for (const cs of runsXY) {
    const half = 15 + rnd() * 8; // how far the run's edge is from its centre line
    for (const side of [-1, 1]) {
      let next = rnd() * step;
      for (let i = 1; i < cs.length; i++) {
        const a = cs[i - 1], b = cs[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, nx = -uy * side, ny = ux * side;
        for (; next < len; next += step * (0.7 + rnd() * 0.6)) {
          const bx = a[0] + ux * next, by = a[1] + uy * next, clump = 1 + (rnd() < 0.55) + (rnd() < 0.25);
          for (let k = 0; k < clump; k++) {
            const d = half + 2 + k * (4.5 + rnd() * 3) + rnd() * 3, sh = (rnd() - 0.5) * 7;
            const p = [bx + nx * d + ux * sh, by + ny * d + uy * sh];
            if (clearance(p) < half - 1 || crowded(p)) continue;
            (near.get(nk(p)) || near.set(nk(p), []).get(nk(p))).push(p);
            trees.push({ c: ll(p), h: 14 + rnd() * 11, rot: rnd() * Math.PI, shade: Math.floor(rnd() * GREEN.length) });
          }
        }
        next -= len;
      }
    }
  }
  if (trees.length > n) { const keep = n / trees.length; trees = trees.filter(() => rnd() < keep); }

  // The big decorated tree near the bottom of the longest lift.
  const longest = [...lifts].sort((a, b) => b.geo.length - a.geo.length)[0];
  let big = null;
  if (longest) {
    const base = xy(longest.geo.path[0]), next = xy(longest.geo.path[1] || longest.geo.path[0]);
    const len = Math.hypot(next[0] - base[0], next[1] - base[1]) || 1, ux = (next[0] - base[0]) / len, uy = (next[1] - base[1]) / len;
    for (const d of [45, 60, 80, 100, 130]) for (const side of [1, -1]) {
      if (big) break;
      const p = [base[0] - ux * 20 - uy * side * d, base[1] - uy * 20 + ux * side * d];
      if (clearance(p) >= 16) big = { c: ll(p), h: 34, rot: 0, shade: 2, big: true };
    }
  }
  return { trees, big, o, kx };
}

// One spruce: trunk and stacked tiers with snow on each, plus a star and bulbs if it is decorated.
// With the spruce model, a tree is one point for the model layer; bulbs and the star are placed on its
// cone (the model is about 0.67 of its height wide at the bottom of the crown, narrowing to the tip).
function modelTreeParts(t, pts, out, bulbs, glows, idx) {
  const { c, h } = t;
  pts.push(pt(c, { h, rot: (t.rot * 180) / Math.PI }));
  if (!bulbs) return;
  const tiers = t.big ? 6 : 4, size = t.big ? 1.6 : 1.2;
  for (let k = 0; k < tiers; k++) {
    const y = 0.2 + (k / tiers) * 0.68, rr = 0.33 * h * (1 - (y - 0.12) / 0.92), count = (t.big ? 11 : 7) - k;
    for (let j = 0; j < count; j++) {
      const a = t.rot + k * 0.7 + (j * 2 * Math.PI) / count, hb = y * h;
      const p = off(c, Math.cos(a) * rr, Math.sin(a) * rr);
      bulbs.push(solid(ring(p, size / 2, 4, a), { base: hb, height: hb + size, color: BULB[(j + k * 2 + idx) % BULB.length], ph: (j + k + idx) % 3 }));
    }
  }
  const s = t.big ? 4 : 2;
  out.push(solid(starRing(c, s), { base: h * 0.98, height: h * 0.98 + s * 0.5, color: '#ffd34d' }));
  glows.push(glowPt(c, { color: BULB[idx % BULB.length], ph: idx % 3, r: t.big ? 38 : 16 }));
}

function treeParts(t, out, bulbs, glows, idx) {
  const { c, h } = t, r = h * (t.big ? 0.27 : 0.22), tiers = t.big ? 6 : PHONE ? 3 : 4;
  out.push(solid(ring(c, r * 0.12, 6, t.rot), { base: 0, height: h * 0.16, color: '#3d2c20' }));
  for (let k = 0; k < tiers; k++) {
    const f = k / tiers, rr = r * (1 - f * 0.78), base = h * (0.13 + f * 0.66), top = k === tiers - 1 ? h : base + h * 0.27;
    out.push(solid(ring(c, rr, 7, t.rot + k * 0.5), { base, height: top, color: GREEN[(t.shade + k) % GREEN.length] }));
    out.push(solid(ring(c, rr * 0.62, 7, t.rot + k * 0.5 + 0.2), { base: top, height: top + (t.big ? 0.9 : 0.5), color: '#e4eaef' }));
    if (!bulbs) continue;
    const count = (t.big ? 10 : 6) - k, size = t.big ? 1.8 : 1.5;
    for (let j = 0; j < count; j++) {
      const a = t.rot + k * 0.7 + (j * 2 * Math.PI) / count, hb = base + h * 0.04;
      const bc = [c[0], c[1]], p = off(bc, Math.cos(a) * rr * 0.98, Math.sin(a) * rr * 0.98);
      bulbs.push(solid(ring(p, size / 2, 4, a), { base: hb, height: hb + size, color: BULB[(j + k * 2 + idx) % BULB.length], ph: (j + k + idx) % 3 }));
    }
  }
  if (bulbs) {
    const s = t.big ? 4 : 2;
    out.push(solid(starRing(c, s), { base: h + 0.3, height: h + 0.3 + s * 0.5, color: '#ffd34d' }));
    glows.push(glowPt(c, { color: BULB[idx % BULB.length], ph: idx % 3, r: t.big ? 38 : 16 }));
  }
}

// A skier (two skis, legs, jacket, helmet) or a snowboarder (board, body turned sideways), facing u.
const FIG = 3.2; // larger than life, so a person is a few pixels tall at the zoom where they show
const GEAR = ['#1b1d22', '#e8e8e4', '#2a64d8', '#d83a2a', '#f2c230'];
const HELMET = ['#111317', '#f4f4f0', '#d83a2a', '#2a64d8'];
function figureParts(c, u, sk, out) {
  const v = [-u[1], u[0]], S = FIG;
  const at = (a, b) => off(c, (u[0] * a + v[0] * b) * S, (u[1] * a + v[1] * b) * S);
  const part = (p, dir, along, across, z0, z1, color) => out.push(box(p, dir, along * S, across * S, { base: z0 * S, height: z1 * S, color }));
  if (sk.board) {
    part(c, u, 1.5, 0.3, 0, 0.07, sk.gear);
    part(c, u, 0.5, 0.26, 0.07, 0.8, '#262a31');
    part(at(0, 0.03), u, 0.42, 0.3, 0.8, 1.45, sk.color);
    part(at(0, 0.03), u, 0.25, 0.25, 1.45, 1.75, sk.helmet);
  } else {
    part(at(0, 0.16), u, 1.7, 0.11, 0, 0.06, sk.gear);
    part(at(0, -0.16), u, 1.7, 0.11, 0, 0.06, sk.gear);
    part(at(-0.05, 0), u, 0.3, 0.42, 0.06, 0.8, '#262a31');
    part(at(0.06, 0), u, 0.34, 0.52, 0.8, 1.42, sk.color);
    part(at(0.1, 0), u, 0.25, 0.25, 1.42, 1.72, sk.helmet);
  }
}

// A small wooden hut with a snowy roof and a chimney; smoke comes out at `smoke` metres.
function hutParts(c, rot, out) {
  const box = (cx, cy, w, d, base, height, color) => {
    const v = [[1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]].map(([s, t]) => {
      const x = cx + (s * w) / 2, y = cy + (t * d) / 2;
      return off(c, x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot));
    });
    out.push(solid(v, { base, height, color }));
  };
  box(0, 0, 10, 7, 0, 3.6, '#6b4a32');
  box(0, 0, 11, 8, 3.6, 4.3, '#dfe5ea');
  box(0, 0, 8, 5.4, 4.3, 5.1, '#e8edf1');
  box(0, 0, 4.6, 2.6, 5.1, 5.8, '#eef2f5');
  box(2.8, 1.6, 0.9, 0.9, 0, 7.2, '#4a4644');
  const k = off(c, 2.8 * Math.cos(rot) - 1.6 * Math.sin(rot), 2.8 * Math.sin(rot) + 1.6 * Math.cos(rot));
  return { c: k, top: 7.4 };
}

/* ---------- the module ---------- */
export function createWinter(map) {
  const url = new URLSearchParams(location.search);
  const forceFireworks = url.has('fireworks');
  let enabled = true, night = false, weather = null, installed = false;
  let resort = null; // { id, data, lifts, view }
  let lat = 48.4;

  // State built per resort.
  let treeFeats = [], hutFeats = [], huts = [], runs = [], skiers = [], mist = [], fwBase = null;
  let needValleys = false, needHuts = false, tries = 0, lastTry = 0;

  // Canvas over the map for sky, smoke and fireworks.
  const cv = document.createElement('canvas');
  cv.className = 'winter-fx';
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
  map.getContainer().insertBefore(cv, map.getCanvasContainer().nextSibling); // above the map, below popups and controls
  const g = cv.getContext('2d');
  let dpr = 1, W = 0, H = 0, drewLast = false;
  function resize() {
    const r = map.getCanvas().getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, BUDGET.dpr);
    W = r.width; H = r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  }
  resize();
  map.on('resize', resize);
  map.on('moveend', () => { if (!intro) pruneSoon = true; }); // new streets tiles may show more water, roads or buildings

  const rnd = Math.random;
  // Only a low strip of sky is ever on screen (the map tilts at most 85°), so stars crowd near the horizon.
  const stars = Array.from({ length: BUDGET.stars }, () => ({ az: rnd() * 360, alt: 0.3 + rnd() ** 1.4 * 30, s: 0.5 + rnd() ** 3 * 1.4, a: 0.35 + rnd() * 0.65, w: 1 + rnd() * 3, ph: rnd() * 6.3, blue: rnd() < 0.3 }));
  const clouds = Array.from({ length: 40 }, (_, i) => ({ az: rnd() * 360, alt: 0.4 + rnd() * 4, w: 5 + rnd() * 9, h: 0.4 + rnd() * 0.12, on: rnd(), v: i % 6, a: 0.75 + rnd() * 0.25 }));
  let moonImg = null, moonKey = '';

  const mpp = (z) => (40075016.686 * Math.cos(lat * RAD)) / (512 * 2 ** z); // metres per pixel at zoom z
  const metres = (prop, k = 1) => ['interpolate', ['exponential', 2], ['zoom'], 8, ['/', ['*', k, ['get', prop]], mpp(8)], 20, ['/', ['*', k, ['get', prop]], mpp(20)]];

  const puff = (px) => ['*', px, ['+', 0.6, ['*', 1.6, ['get', 'a']]]]; // puffs grow as they age

  /* ----- layers ----- */
  function install(before) {
    if (installed) return;
    installed = true;
    map.addSource('xm-trees', { type: 'geojson', data: fc() });
    map.addSource('xm-bulbs', { type: 'geojson', data: fc() });
    map.addSource('xm-glow', { type: 'geojson', data: fc() });
    map.addSource('xm-skiers', { type: 'geojson', data: fc() });
    map.addSource('xm-mist', { type: 'geojson', data: fc() });
    map.addSource('xm-skier3d', { type: 'geojson', data: fc() });
    map.addLayer({ id: 'xm-mist', type: 'circle', source: 'xm-mist', paint: { 'circle-radius': metres('r'), 'circle-color': '#dfe6ee', 'circle-blur': 1, 'circle-opacity': ['get', 'o'], 'circle-pitch-alignment': 'map' } }, 'bk-area');
    for (let k = 0; k < 3; k++) map.addLayer({ id: `xm-glow-${k}`, type: 'line', source: 'xm-glow', minzoom: 13, filter: ['==', ['get', 'ph'], k], layout: { visibility: 'none', 'line-cap': 'round' }, paint: { 'line-width': metres('r', 2), 'line-blur': metres('r'), 'line-color': ['get', 'color'], 'line-opacity': 0.5 } }, before); // draped line, so buildings hide it (see glowPt)
    map.addLayer({ id: 'xm-puff', type: 'circle', source: 'xm-skiers', minzoom: 12.5, filter: ['==', ['get', 'k'], 'p'], paint: { 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 12.5, puff(1.4), 15, puff(4), 18, puff(18)], 'circle-color': '#f4f7fa', 'circle-blur': 0.9, 'circle-opacity': ['*', 0.75, ['-', 1, ['get', 'a']]], 'circle-pitch-alignment': 'map' } }, before);
    map.addLayer({ id: 'xm-skier', type: 'circle', source: 'xm-skiers', minzoom: 12.5, filter: ['==', ['get', 'k'], 's'], paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12.5, 1.3, 15, 2.6, 18, 6], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#0c0d10', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 13, 0.5, 17, 1.5], 'circle-pitch-alignment': 'map', 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 14.6, 1, 15.2, 0], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 14.6, 1, 15.2, 0] } }, before);
    // Close up, skiers and snowboarders become little 3D figures (a bit larger than life so they read).
    map.addLayer({ id: 'xm-skier-3d', type: 'fill-extrusion', source: 'xm-skier3d', minzoom: 14.6, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-vertical-gradient': false } }, before);
    map.addSource('xm-tree-pts', { type: 'geojson', data: fc() });
    if (useModel) {
      // Snowy spruce, ~2.4k triangles: ski-map/models/spruce.glb (1 unit tall, scaled to each tree's height).
      map.addModel('xm-spruce', new URL('./models/spruce.glb', import.meta.url).href);
      map.addLayer({ id: 'xm-tree-model', type: 'model', source: 'xm-tree-pts', minzoom: 12.5, layout: { 'model-id': 'xm-spruce' }, paint: {
        'model-scale': ['interpolate', ['linear'], ['get', 'h'], 1, ['literal', [1, 1, 1]], 60, ['literal', [60, 60, 60]]],
        'model-rotation': ['interpolate', ['linear'], ['get', 'rot'], 0, ['literal', [0, 0, 0]], 360, ['literal', [0, 0, 360]]],
        'model-type': 'common-3d', 'model-cast-shadows': false, 'model-receive-shadows': false,
        'model-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.2, 1],
      } }, before);
    }
    map.addLayer({ id: 'xm-tree', type: 'fill-extrusion', source: 'xm-trees', minzoom: 12.5, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.2, 1] } }, before);
    for (let k = 0; k < 3; k++) map.addLayer({ id: `xm-bulb-${k}`, type: 'fill-extrusion', source: 'xm-bulbs', minzoom: 14.5, filter: ['==', ['get', 'ph'], k], paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-vertical-gradient': false } }, before);
    // Invisible: makes sure the restaurant and cafe points of the streets tiles are loaded for the huts.
    map.addLayer({ id: 'xm-bld', type: 'fill', source: 'streets', 'source-layer': 'building', paint: { 'fill-opacity': 0 } }, before);
    map.addLayer({ id: 'xm-poi', type: 'circle', source: 'streets', 'source-layer': 'poi_label', filter: ['==', ['get', 'class'], 'food_and_drink'], paint: { 'circle-radius': 1, 'circle-opacity': 0 } }, before);
    pushResort();
    applyNight();
    applyEnabled();
  }

  function pushResort() {
    if (!installed || !resort) return;
    map.getSource('xm-trees').setData(fc([...treeFeats, ...hutFeats]));
    map.getSource('xm-tree-pts').setData(fc(treePts));
    map.getSource('xm-bulbs').setData(fc(bulbFeats));
    map.getSource('xm-glow').setData(fc(glowFeats));
    map.getSource('xm-skiers').setData(fc());
    map.getSource('xm-mist').setData(fc());
  }

  /* ----- per-resort build ----- */
  let treePts = [];
  const useModel = typeof map.addModel === 'function';
  let bulbFeats = [], glowFeats = [], allTrees = [], frame0 = null, pruneUntil = 0, lastPrune = 0, pruneSoon = false;
  function buildTrees() {
    treeFeats = []; bulbFeats = []; glowFeats = []; treePts = [];
    allTrees.forEach((t, i) => {
      if (t.gone) return;
      if (useModel) modelTreeParts(t, treePts, treeFeats, t.lit ? bulbFeats : null, t.lit ? glowFeats : null, i);
      else treeParts(t, treeFeats, t.lit ? bulbFeats : null, t.lit ? glowFeats : null, i);
    });
    if (!installed) return;
    map.getSource('xm-tree-pts').setData(fc(treePts));
    map.getSource('xm-trees').setData(fc([...treeFeats, ...hutFeats]));
    map.getSource('xm-bulbs').setData(fc(bulbFeats));
    map.getSource('xm-glow').setData(fc(glowFeats));
  }

  // Take out trees that landed in water, on a road or in a building, using the streets tiles loaded so far.
  // Runs as a job sliced into a few milliseconds per frame, so it never freezes the page; features already
  // checked are remembered and skipped next time.
  let job = null, seenFeat = new Set();
  const PRUNE_LAYERS = [
    ['water', null],
    ['building', null],
    ['road', ['!', ['match', ['get', 'class'], ['path', 'pedestrian', 'track', 'ferry'], true, false]]],
  ];
  function startPrune() {
    if (!frame0 || !allTrees.length) return;
    const { o, kx } = frame0, xy = (c) => [(c[0] - o[0]) * kx, (c[1] - o[1]) * M];
    const CELL = 60, grid = new Map();
    for (const t of allTrees) {
      if (t.gone) continue;
      t.xy ??= xy(t.c);
      const k = `${Math.floor(t.xy[0] / CELL)},${Math.floor(t.xy[1] / CELL)}`;
      (grid.get(k) || grid.set(k, []).get(k)).push(t);
    }
    job = { xy, CELL, grid, layer: 0, feats: [], i: 0, removed: 0 };
  }
  function stepPrune(budgetMs) {
    const t0 = performance.now(), j = job, { xy, CELL, grid } = j;
    const inBox = (x0, y0, x1, y1, fn) => {
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let k = Math.floor(y0 / CELL); k <= Math.floor(y1 / CELL); k++) for (const t of grid.get(`${i},${k}`) || []) if (!t.gone) fn(t);
    };
    const drop = (t) => { t.gone = true; j.removed++; };
    while (performance.now() - t0 < budgetMs) {
      if (j.i >= j.feats.length) {
        if (j.layer >= PRUNE_LAYERS.length) { job = null; if (j.removed) buildTrees(); return; }
        const [name, filter] = PRUNE_LAYERS[j.layer++];
        try { j.feats = map.querySourceFeatures('streets', filter ? { sourceLayer: name, filter } : { sourceLayer: name }); } catch { j.feats = []; }
        j.name = name; j.i = 0;
        return; // the query itself took this frame's time
      }
      const f = j.feats[j.i++], g = f.geometry, type = g.type;
      if (f.id != null) {
        const key = `${j.name}:${f.id}:${g.coordinates.length}`;
        if (seenFeat.has(key)) continue;
        seenFeat.add(key);
      }
      if (type === 'Polygon' || type === 'MultiPolygon') {
        for (const poly of type === 'Polygon' ? [g.coordinates] : g.coordinates) {
          const outer = poly[0];
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const c of outer) { const p = xy(c); x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
          const pad = j.name === 'building' ? 4 : 2;
          let rings = null;
          inBox(x0 - pad, y0 - pad, x1 + pad, y1 + pad, (t) => {
            rings ??= poly.map((r) => r.map(xy));
            if (rings.reduce((inside, r) => (pip(t.xy, r) ? !inside : inside), false)) drop(t);
            else if (pad > 2 && near(t.xy, rings[0], pad)) drop(t);
          });
        }
      } else if (type === 'LineString' || type === 'MultiLineString') {
        for (const line of type === 'LineString' ? [g.coordinates] : g.coordinates) {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          const pts = line.map(xy);
          for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
          inBox(x0 - 8, y0 - 8, x1 + 8, y1 + 8, (t) => near(t.xy, pts, 7) && drop(t));
        }
      }
    }
  }

  function setResort(r) {
    resort = r;
    const pts = r.data.features.flatMap((f) => (f.geometry.type === 'LineString' ? f.geometry.coordinates : []));
    lat = pts.length ? pts.reduce((a, c) => a + c[1], 0) / pts.length : r.view.center[1];
    const { trees, big, o, kx: okx } = placeTrees(r.data.features, r.lifts, r.id, BUDGET.trees);
    frame0 = { o, kx: okx };

    // Decorate the trees nearest to lift bottoms and lit runs.
    const anchors = r.lifts.map((l) => l.geo.path[0]);
    for (const f of r.data.features) if (f.properties.kind === 'piste' && (f.properties.lit === true || f.properties.lit === 'true') && f.geometry.type === 'LineString') f.geometry.coordinates.forEach((c, i) => i % 3 === 0 && anchors.push(c));
    const kx = Math.cos(lat * RAD) * M;
    const score = (c) => anchors.reduce((m, a) => Math.min(m, Math.hypot((c[0] - a[0]) * kx, (c[1] - a[1]) * M)), Infinity);
    const ranked = trees.map((t, i) => [score(t.c), i]).sort((a, b) => a[0] - b[0]).slice(0, BUDGET.lit);
    for (const [, i] of ranked) trees[i].lit = true;
    if (big) { big.lit = true; trees.push(big); }
    allTrees = trees;
    pruneUntil = performance.now() + 60e3; lastPrune = 0; job = null; seenFeat = new Set();
    buildTrees();

    // Runs the skiers use: real downhill runs long enough to ride.
    runs = r.data.features.filter((f) => f.properties.kind === 'piste' && f.geometry.type === 'LineString' && (!f.properties.piste_type || f.properties.piste_type === 'downhill'))
      .map((f) => ({ ...measure(f.geometry.coordinates), diff: f.properties.difficulty || 'other', lit: f.properties.lit === true || f.properties.lit === 'true', open: f.properties.open !== false, dir: 0 }))
      .filter((l) => l.length > 120);
    skiers = [];

    // Fireworks go up over the lift bottoms.
    const bases = r.lifts.map((l) => l.geo.path[0]);
    fwBase = bases.length ? [bases.reduce((a, c) => a + c[0], 0) / bases.length, bases.reduce((a, c) => a + c[1], 0) / bases.length] : r.view.center;
    rockets.length = 0;

    huts = []; hutFeats = []; mist = [];
    needValleys = needHuts = true; tries = 0; lastTry = 0;
    pushResort();
  }

  // Mist sits in the lowest ground around the resort. Needs terrain tiles, so it is retried until they are in.
  function findValleys() {
    const pts = resort.data.features.flatMap((f) => (f.geometry.type === 'LineString' ? f.geometry.coordinates : []));
    if (!pts.length) return true;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const px = (x1 - x0) * 0.3, py = (y1 - y0) * 0.3, N = 12, samples = [];
    let miss = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const c = [x0 - px + ((x1 - x0 + 2 * px) * i) / (N - 1), y0 - py + ((y1 - y0 + 2 * py) * j) / (N - 1)];
      const e = map.getTerrain() ? map.queryTerrainElevation(c, { exaggerated: false }) : null;
      if (e == null) miss++; else samples.push({ c, e });
    }
    if (miss > N * N * 0.4 && tries < 12) return false;
    const pool = samples.length ? samples.sort((a, b) => a.e - b.e).slice(0, Math.ceil(samples.length * 0.3)) : resort.lifts.map((l) => ({ c: l.geo.path[0] }));
    const kx = Math.cos(lat * RAD) * M, rand = seeded(`${resort.id}-mist`);
    mist = [];
    for (const s of pool) {
      if (mist.length >= BUDGET.mist) break;
      if (mist.some((m) => Math.hypot((m.c[0] - s.c[0]) * kx, (m.c[1] - s.c[1]) * M) < 450)) continue;
      mist.push({ c: s.c, r: 280 + rand() * 300, ph: rand() * 6.3, sp: 0.04 + rand() * 0.05, amp: 120 + rand() * 160, o: 0.6 + rand() * 0.4 });
    }
    return true;
  }

  // Huts with smoking chimneys at restaurants and cafes from the map's own points of interest,
  // or next to the lift bottoms where the map has none.
  function findHuts() {
    const pts = resort.data.features.flatMap((f) => (f.geometry.type === 'LineString' ? f.geometry.coordinates : []));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const box = [Math.min(...xs) - 0.008, Math.max(...xs) + 0.008, Math.min(...ys) - 0.006, Math.max(...ys) + 0.006];
    let found = [];
    try {
      found = map.querySourceFeatures('streets', { sourceLayer: 'poi_label', filter: ['==', ['get', 'class'], 'food_and_drink'] })
        .map((f) => f.geometry.coordinates).filter((c) => c[0] > box[0] && c[0] < box[1] && c[1] > box[2] && c[1] < box[3]);
    } catch {}
    const kx = Math.cos(lat * RAD) * M, spots = [];
    for (const c of found) if (!spots.some((s) => Math.hypot((s[0] - c[0]) * kx, (s[1] - c[1]) * M) < 60)) spots.push(c);
    if (spots.length < 3 && tries < 6) return false;
    if (spots.length < 3) for (const l of resort.lifts) {
      const a = l.geo.path[0], b = l.geo.path[1] || a, len = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * M) || 1;
      const ux = ((b[0] - a[0]) * kx) / len, uy = ((b[1] - a[1]) * M) / len;
      const c = off(a, -ux * 28 + uy * 22, -uy * 28 - ux * 22);
      if (!spots.some((s) => Math.hypot((s[0] - c[0]) * kx, (s[1] - c[1]) * M) < 60)) spots.push(c);
    }
    const ctr = fwBase;
    spots.sort((p, q) => Math.hypot(p[0] - ctr[0], p[1] - ctr[1]) - Math.hypot(q[0] - ctr[0], q[1] - ctr[1]));
    const rand = seeded(`${resort.id}-huts`);
    hutFeats = [];
    huts = spots.slice(0, BUDGET.huts).map((c) => ({ ...hutParts(c, rand() * Math.PI, hutFeats), puffs: [], next: rand() }));
    map.getSource('xm-trees')?.setData(fc([...treeFeats, ...hutFeats]));
    return true;
  }

  /* ----- skiers ----- */
  function spawn(sk, first) {
    const pool = runs.filter((r) => (night ? r.lit : r.open));
    if (!pool.length) { sk.run = null; return; }
    const tot = pool.reduce((a, r) => a + r.length, 0);
    let x = Math.random() * tot, run = pool[0];
    for (const r of pool) { if ((x -= r.length) <= 0) { run = r; break; } }
    if (!run.dir) {
      // OpenStreetMap draws most runs downhill; check with the terrain when it is loaded.
      const e0 = map.queryTerrainElevation(run.path[0]), e1 = map.queryTerrainElevation(run.path[run.path.length - 1]);
      if (e0 != null && e1 != null) run.dir = e0 >= e1 ? 1 : -1;
    }
    Object.assign(sk, {
      run, s: first ? Math.random() * run.length : 0,
      v: (SPEED[run.diff] || 9) * (0.7 + Math.random() * 0.6),
      amp: 3 + Math.random() * 6, lam: 30 + Math.random() * 30, ph: Math.random() * 6.3,
      color: JACKET[Math.floor(Math.random() * JACKET.length)], trail: [], lastPuff: 0,
      board: Math.random() < 0.3, gear: GEAR[Math.floor(Math.random() * GEAR.length)], helmet: HELMET[Math.floor(Math.random() * HELMET.length)],
    });
  }
  function skierPos(sk, s = sk.s) {
    const r = sk.run, d = r.dir === -1 ? r.length - s : s;
    const p = along(r, d), q = along(r, d + (r.dir === -1 ? -4 : 4));
    const kx = Math.cos(p[1] * RAD) * M, dx = (q[0] - p[0]) * kx, dy = (q[1] - p[1]) * M, n = Math.hypot(dx, dy) || 1;
    const fade = clamp(Math.min(s / 30, (r.length - s) / 30), 0, 1);
    const lat = sk.amp * fade * Math.sin((s / sk.lam) * 2 * Math.PI + sk.ph);
    return off(p, (-dy / n) * lat, (dx / n) * lat);
  }
  let lastSk = 0, hadFigs = false;
  function updateSkiers(now, dt) {
    const want = map.getZoom() >= 12.5 ? BUDGET.skiers : 0;
    while (skiers.length < want) { const s = {}; spawn(s, true); skiers.push(s); }
    if (skiers.length > want) skiers.length = want;
    const t = now / 1000, feats = [], figs = [], close = map.getZoom() >= 14.6;
    for (const sk of skiers) {
      if (!sk.run) continue;
      sk.s += sk.v * dt;
      if (sk.s >= sk.run.length) { spawn(sk, false); if (!sk.run) continue; }
      const c = skierPos(sk);
      if (t - sk.lastPuff > 0.09) { sk.trail.push({ c, t }); sk.lastPuff = t; if (sk.trail.length > 9) sk.trail.shift(); }
      for (const p of sk.trail) { const a = (t - p.t) / 0.9; if (a < 1) feats.push(pt(p.c, { k: 'p', a })); }
      feats.push(pt(c, { k: 's', color: sk.color }));
      if (close) {
        const c2 = skierPos(sk, Math.min(sk.s + 1.5, sk.run.length)), kx = Math.cos(c[1] * RAD) * M;
        const dx = (c2[0] - c[0]) * kx, dy = (c2[1] - c[1]) * M, n = Math.hypot(dx, dy) || 1;
        figureParts(c, [dx / n, dy / n], sk, figs);
      }
    }
    if (now - lastSk > BUDGET.skierMs) {
      map.getSource('xm-skiers').setData(fc(feats));
      if (close || hadFigs) map.getSource('xm-skier3d').setData(fc(figs));
      hadFigs = close;
      lastSk = now;
    }
  }

  /* ----- mist ----- */
  let lastMist = 0;
  function updateMist(now) {
    if (now - lastMist < (PHONE ? 220 : 120) || !mist.length) return;
    lastMist = now;
    const t = now / 1000, to = weather ? ((weather.windDir + 180) % 360) * RAD : 0.8;
    const fog = weather && weather.code >= 45 && weather.code <= 48 ? 1.8 : weather && weather.code >= 3 ? 1.25 : 1;
    const base = (night ? 0.16 : 0.2) * fog;
    map.getSource('xm-mist').setData(fc(mist.map((m) => {
      const k = Math.sin(t * m.sp + m.ph) * m.amp;
      return pt(off(m.c, Math.sin(to) * k, Math.cos(to) * k), { r: m.r * (1 + 0.12 * Math.sin(t * m.sp * 1.7 + m.ph)), o: clamp(base * m.o, 0, 0.5) });
    })));
  }

  /* ----- garlands ----- */
  let lastTw = 0;
  function twinkle(now) {
    if (!night || now - lastTw < 130) return;
    lastTw = now;
    const t = now / 1000;
    for (let k = 0; k < 3; k++) {
      const o = 0.5 + 0.5 * Math.sin(t * 2.6 + k * 2.094);
      map.setPaintProperty(`xm-bulb-${k}`, 'fill-extrusion-opacity', 0.25 + 0.75 * o);
      map.setPaintProperty(`xm-glow-${k}`, 'line-opacity', 0.15 + 0.55 * o);
    }
  }

  /* ----- canvas: camera helpers ----- */
  let cam = null;
  function camera() {
    const fov = map.transform?._fov || 0.6435;
    const pitch = map.getPitch(), f = H / 2 / Math.tan(fov / 2);
    const e0 = (pitch - 90) * RAD;
    return { pitch, bearing: map.getBearing(), f, e0, ce: Math.cos(e0), se: Math.sin(e0), horizon: H / 2 - f * Math.tan((90 - pitch) * RAD), top: pitch - 90 + fov / RAD / 2 };
  }
  function skyXY(az, alt) {
    const rel = (az - cam.bearing) * RAD, a = alt * RAD;
    const dx = Math.cos(a) * Math.sin(rel), dy = Math.cos(a) * Math.cos(rel), dz = Math.sin(a);
    const zc = dy * cam.ce + dz * cam.se;
    if (zc <= 0.05) return null;
    const yc = -dy * cam.se + dz * cam.ce;
    return { x: W / 2 + (cam.f * dx) / zc, y: H / 2 - (cam.f * yc) / zc };
  }
  // Pixels per metre on the ground around c (the larger of east/north, so foreshortening doesn't shrink it).
  function anchor(c) {
    const p = map.project(c), e = map.project(off(c, 20, 0)), n = map.project(off(c, 0, 20));
    return { x: p.x, y: p.y, ppm: Math.max(Math.hypot(e.x - p.x, e.y - p.y), Math.hypot(n.x - p.x, n.y - p.y)) / 20 };
  }

  /* ----- canvas: sky ----- */
  function drawSky(now) {
    const hz = cam.horizon;
    if (hz < 6) return false;
    const fadeAt = (y) => clamp((hz - y) / Math.max(24, hz * 0.4), 0, 1);
    const c = resort.view.center, s = sky(c[0], c[1]);
    const t = now / 1000;
    const clip = (alt) => clamp(alt, 0.8, Math.max(1, cam.top - 1.2));
    if (night) {
      g.globalCompositeOperation = 'lighter';
      const half = Math.atan(W / 2 / cam.f) / RAD + 2;
      for (const st of stars) {
        if (Math.abs(((st.az - cam.bearing + 540) % 360) - 180) > half) continue;
        const p = skyXY(st.az, st.alt);
        if (!p || p.x < -2 || p.x > W + 2 || p.y < -2 || p.y > hz) continue;
        g.globalAlpha = st.a * fadeAt(p.y) * (0.65 + 0.35 * Math.sin(t * st.w + st.ph));
        g.fillStyle = st.blue ? '#cfe0ff' : '#ffffff';
        g.fillRect(p.x - st.s / 2, p.y - st.s / 2, st.s, st.s);
      }
      if (s.moon.alt > -1) {
        const key = `${s.lit.toFixed(2)}${s.waxing}`;
        if (key !== moonKey) { moonImg = moonSprite(s.lit, s.waxing); moonKey = key; }
        const p = skyXY(s.moon.az, clip(s.moon.alt + 1.5));
        if (p && p.x > -60 && p.x < W + 60) {
          const r = PHONE ? 11 : 14, f = Math.max(fadeAt(p.y), 0.35);
          g.globalAlpha = f; g.drawImage(GLOW_MOON, p.x - r * 5, p.y - r * 5, r * 10, r * 10);
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = f; g.drawImage(moonImg, p.x - r, p.y - r, r * 2, r * 2);
        }
      }
    } else if (s.sun.alt > -2) {
      const p = skyXY(s.sun.az, clip(s.sun.alt + 1));
      if (p && p.x > -W * 0.6 && p.x < W * 1.6) {
        const r = PHONE ? 70 : 95, f = Math.max(fadeAt(p.y), 0.5);
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = 0.9 * f; g.drawImage(GLOW_SUN, p.x - r, p.y - r, r * 2, r * 2);
        // Lens glints along the line from the sun through the middle of the screen.
        const dx = W / 2 - p.x, dy = H / 2 - p.y, onScreen = p.x > 0 && p.x < W ? 1 : 0.4;
        for (const [k, rr, col, a] of [[0.35, 10, '255,220,160', 0.16], [0.6, 22, '160,220,255', 0.09], [0.85, 6, '255,255,255', 0.2], [1.25, 34, '255,190,120', 0.07], [1.6, 14, '180,255,220', 0.1]]) {
          g.globalAlpha = a * onScreen * f;
          g.fillStyle = `rgb(${col})`;
          g.beginPath(); g.arc(p.x + dx * k, p.y + dy * k, rr * (PHONE ? 0.8 : 1), 0, 2 * Math.PI); g.fill();
        }
      }
    }
    // Clouds by how cloudy it really is.
    const code = weather?.code ?? 2;
    const n = code >= 45 ? 1 : code === 3 ? 0.8 : code === 2 ? 0.5 : code === 1 ? 0.2 : 0; // share of the clouds shown
    if (n) {
      g.globalCompositeOperation = 'source-over';
      const drift = (t * (weather?.wind ?? 3) * 0.04) % 360, imgs = night ? CLOUDS_NIGHT : CLOUDS_DAY;
      for (const cl of clouds) {
        if (cl.on >= n) continue;
        const p = skyXY(cl.az + drift, clip(cl.alt));
        if (!p) continue;
        const w = cam.f * Math.tan(cl.w * RAD), h = w * cl.h;
        if (p.x + w < 0 || p.x - w > W) continue;
        g.globalAlpha = cl.a * fadeAt(p.y - h * 0.3);
        g.drawImage(imgs[cl.v], p.x - w, p.y - h * 1.56, w * 2, h * 2); // the sprite's base (78% down) sits on the cloud's altitude
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    return true;
  }

  /* ----- canvas: chimney smoke ----- */
  function drawSmoke(now, dt) {
    if (!huts.length || map.getZoom() < 13.3) return false;
    const sin = Math.sin(cam.pitch * RAD), to = weather ? (weather.windDir + 180) % 360 : 60, wind = weather?.wind ?? 2;
    const sx = Math.sin((to - cam.bearing) * RAD) * Math.min(wind, 8) * 0.35;
    const img = night ? PUFF_NIGHT : PUFF_DAY;
    let drew = false;
    for (const h of huts) {
      const a = anchor(h.c);
      const vis = a.x > -80 && a.x < W + 80 && a.y > -80 && a.y < H + 120 && a.ppm > 0.12;
      h.next -= dt;
      if (vis && h.next <= 0) { h.puffs.push({ age: 0, life: 4 + Math.random() * 2, x: 0, z: 0, vz: 1.6 + Math.random() * 0.8, vx: (Math.random() - 0.5) * 0.4 }); h.next = 0.32; }
      for (const p of h.puffs) { p.age += dt; p.z += p.vz * dt; p.x += (p.vx + sx * Math.min(1, p.age / 1.5)) * dt; }
      h.puffs = h.puffs.filter((p) => p.age < p.life);
      if (!vis) continue;
      drew = true;
      if (night) {
        g.globalCompositeOperation = 'lighter';
        const r = 9 * a.ppm;
        g.globalAlpha = 0.55; g.drawImage(WARM, a.x - r, a.y - 2 * a.ppm * sin - r, r * 2, r * 2);
        g.globalCompositeOperation = 'source-over';
      }
      for (const p of h.puffs) {
        const u = p.age / p.life, r = (0.9 + u * 4.5) * a.ppm;
        if (r < 0.6) continue;
        g.globalAlpha = 0.42 * (1 - u) * Math.min(1, p.age * 4);
        g.drawImage(img, a.x + p.x * a.ppm - r, a.y - (h.top + p.z) * a.ppm * sin - r, r * 2, r * 2);
      }
    }
    g.globalAlpha = 1;
    return drew;
  }

  /* ----- canvas: fireworks ----- */
  const rockets = [], sparks = [];
  let nextRocket = 0, greeted = false;
  const fireworksOn = () => forceFireworks || newYearNight();
  function drawFireworks(now, dt) {
    if (!fireworksOn() || !fwBase) { rockets.length = sparks.length = 0; return false; }
    if (!greeted) { greeted = true; window.dispatchEvent(new CustomEvent('winter:newyear')); }
    if (now > nextRocket) {
      nextRocket = now + 500 + Math.random() * 1100;
      rockets.push({ c: off(fwBase, (Math.random() - 0.5) * 500, (Math.random() - 0.5) * 500), t: 0, T: 1.2 + Math.random() * 0.6, H: 220 + Math.random() * 140, col: BULB[Math.floor(Math.random() * BULB.length)], col2: BULB[Math.floor(Math.random() * BULB.length)] });
    }
    const sin = Math.max(0.35, Math.sin(cam.pitch * RAD));
    g.globalCompositeOperation = 'lighter';
    for (const r of rockets) {
      r.t += dt;
      const a = anchor(r.c), ppm = Math.max(a.ppm, 0.6), u = Math.min(1, r.t / r.T), h = r.H * (1 - (1 - u) ** 2);
      const x = a.x, y = a.y - h * ppm * sin;
      if (u < 1) {
        g.globalAlpha = 0.9; g.strokeStyle = '#ffe9b0'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 14); g.stroke();
      } else if (!r.done) {
        r.done = true;
        const n = BUDGET.spark, sp = 45 + Math.random() * 25;
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * 2 * Math.PI + Math.random() * 0.2, v = sp * (0.75 + Math.random() * 0.25);
          sparks.push({ x, y, vx: Math.cos(ang) * v * ppm, vy: Math.sin(ang) * v * ppm * sin, g: 9 * ppm * sin, life: 1.3 + Math.random() * 0.8, age: 0, col: i % 3 ? r.col : r.col2 });
        }
        sparks.push({ flash: true, x, y, age: 0, life: 0.25, r: sp * ppm * 1.3 });
      }
    }
    for (let i = rockets.length - 1; i >= 0; i--) if (rockets[i].done) rockets.splice(i, 1);
    for (const s of sparks) {
      s.age += dt;
      if (s.flash) {
        g.globalAlpha = 0.35 * (1 - s.age / s.life);
        g.drawImage(WARM, s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
        continue;
      }
      const drag = Math.exp(-1.6 * dt);
      s.vx *= drag; s.vy = s.vy * drag + s.g * dt;
      const px = s.x, py = s.y;
      s.x += s.vx * dt; s.y += s.vy * dt;
      const u = s.age / s.life;
      g.globalAlpha = (1 - u) * (u > 0.7 && Math.random() < 0.4 ? 0.3 : 1);
      g.strokeStyle = s.col; g.lineWidth = 2;
      g.beginPath(); g.moveTo(px, py); g.lineTo(s.x, s.y); g.stroke();
    }
    for (let i = sparks.length - 1; i >= 0; i--) if (sparks[i].age >= sparks[i].life) sparks.splice(i, 1);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    return true;
  }

  /* ----- camera orbit on open ----- */
  let intro = null;
  function startIntro(view) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const from = { zoom: view.zoom - 1.25, pitch: 81, bearing: view.bearing - 170 };
    map.jumpTo({ center: view.center, ...from });
    intro = { view, from, t0: performance.now(), D: PHONE ? 9000 : 11000 };
    const stop = () => stopIntro();
    intro.stop = stop;
    const el = map.getCanvasContainer();
    for (const ev of ['pointerdown', 'wheel', 'touchstart']) el.addEventListener(ev, stop, { passive: true, once: true });
  }
  function stopIntro() {
    if (!intro) return;
    const el = map.getCanvasContainer();
    for (const ev of ['pointerdown', 'wheel', 'touchstart']) el.removeEventListener(ev, intro.stop);
    intro = null;
  }
  const ease = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
  function stepIntro(now) {
    const { view, from, t0, D } = intro, u = clamp((now - t0) / D, 0, 1), e = ease(u);
    const tail = clamp((u - 0.62) / 0.38, 0, 1);
    map.jumpTo({ center: view.center, zoom: from.zoom + (view.zoom - from.zoom) * e, bearing: from.bearing + (view.bearing - from.bearing) * e, pitch: from.pitch + (view.pitch - from.pitch) * ease(tail) });
    if (u >= 1) stopIntro();
  }

  /* ----- main loop, called from the app's frame ----- */
  let last = 0, lastDraw = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    if (intro) stepIntro(now);
    if (!installed || !resort) return;
    if ((needValleys || needHuts) && now - lastTry > 1500) {
      lastTry = now; tries++;
      if (needValleys && findValleys()) needValleys = false;
      if (needHuts && findHuts()) needHuts = false;
    }
    // Tree clean-up waits until the camera is still (never during the opening orbit), then runs in slices.
    if (job) stepPrune(PHONE ? 3 : 5);
    else if (!intro && !map.isMoving() && map.getZoom() >= 12.8 && now - lastPrune > 4000 && (now < pruneUntil || pruneSoon)) { lastPrune = now; pruneSoon = false; startPrune(); }
    if (!enabled) return;
    updateSkiers(now, dt);
    updateMist(now);
    twinkle(now);
    if (now - lastDraw < 1000 / BUDGET.fps - 2) return;
    const cdt = Math.min(0.1, (now - (lastDraw || now)) / 1000);
    lastDraw = now;
    cam = camera();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (drewLast) g.clearRect(0, 0, W, H);
    const a = drawSky(now), b = drawSmoke(now, cdt), c = drawFireworks(now, cdt);
    drewLast = a || b || c;
  }

  /* ----- switches ----- */
  function applyNight() {
    if (!installed) return;
    for (let k = 0; k < 3; k++) {
      map.setLayoutProperty(`xm-glow-${k}`, 'visibility', night && enabled ? 'visible' : 'none');
      map.setPaintProperty(`xm-bulb-${k}`, 'fill-extrusion-opacity', 1);
    }
    map.setPaintProperty('xm-mist', 'circle-color', night ? '#7d8799' : '#dfe6ee');
    if (map.getLayer('xm-tree-model')) {
      map.setPaintProperty('xm-tree-model', 'model-color', '#1a2440');
      map.setPaintProperty('xm-tree-model', 'model-color-mix-intensity', night ? 0.55 : 0);
    }
  }
  function applyEnabled() {
    if (!installed) return;
    const v = enabled ? 'visible' : 'none';
    for (const id of ['xm-mist', 'xm-puff', 'xm-skier', 'xm-skier-3d', 'xm-tree', 'xm-bulb-0', 'xm-bulb-1', 'xm-bulb-2', 'xm-tree-model']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
    applyNight();
    cv.style.display = enabled ? '' : 'none';
    if (!enabled) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); drewLast = false; }
  }

  return {
    install, setResort, frame, startIntro, stopIntro,
    setNight(n) { if (n === night) return; night = n; skiers.length = 0; applyNight(); },
    setWeather(w) { weather = w; },
    setEnabled(on) { enabled = on; applyEnabled(); },
    get fireworks() { return fireworksOn(); },
    get introRunning() { return !!intro; },
  };
}
