// Route planner over a resort's runs and lifts (the GeoJSON from scripts/osm_pistes.py).
// Runs go downhill in the direction OpenStreetMap draws them; lifts only go from their
// first point (bottom) to their last (top). Short walks link points that are close together.

const M_PER_DEG = 111320;
const RANK = { novice: 0, easy: 1, intermediate: 2, advanced: 3, expert: 3 };
const SKI_SPEED = { novice: 4, easy: 6, intermediate: 8, advanced: 9, expert: 9, freeride: 6 }; // m/s, average incl. turns
const LIFT_SPEED = { gondola: 5, chair_lift: 4.5, mixed_lift: 5, drag_lift: 3, 't-bar': 3, platter: 3, magic_carpet: 1, rope_tow: 2 };
const LIFT_WAIT = 180; // s, average queue
const WALK = { radius: 60, speed: 0.4, penalty: 90 }; // m, m/s (slow: often uphill in boots), s per walk

function dist(a, b) {
  const kx = Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * kx, b[1] - a[1]) * M_PER_DEG;
}

export function buildGraph(data) {
  const nodes = []; // [lng, lat]
  const index = new Map(); // rounded coordinate -> node id
  const edges = []; // per node: [{ to, cost, len, kind, ref }]
  const owner = []; // node id -> Set of item refs that pass through it
  const idOf = (c, ref) => {
    const k = `${c[0].toFixed(5)},${c[1].toFixed(5)}`;
    let id = index.get(k);
    if (id === undefined) { id = nodes.length; nodes.push(c); edges.push([]); owner.push(new Set()); index.set(k, id); }
    owner[id].add(ref);
    return id;
  };
  const items = []; // the runs and lifts, for step names
  for (const f of data.features) {
    const p = f.properties;
    if (f.geometry.type !== 'LineString') continue;
    const cs = f.geometry.coordinates;
    if (p.kind === 'piste' && (p.piste_type || 'downhill') === 'downhill') {
      const item = { kind: 'piste', name: p.label ? `Run ${p.label}${p.name && p.name !== p.label ? ` · ${p.name}` : ''}` : p.name || (p.ref ? `Run ${p.ref}` : null), diff: p.diff || p.difficulty || 'other' };
      const ref = items.push(item) - 1;
      const speed = SKI_SPEED[item.diff] || 6;
      for (let i = 1; i < cs.length; i++) {
        const a = idOf(cs[i - 1], ref), b = idOf(cs[i], ref), len = dist(cs[i - 1], cs[i]);
        edges[a].push({ to: b, cost: len / speed, len, kind: 'piste', ref });
      }
    } else if (p.kind === 'lift' && cs.length >= 2) {
      const type = p.lift_type || 'chair_lift';
      const n = p.name || p.ref;
      const item = { kind: 'lift', name: !n ? null : /^\d+\w?$/.test(n) ? `Lift ${n}` : n, type };
      const ref = items.push(item) - 1;
      let len = 0;
      for (let i = 1; i < cs.length; i++) len += dist(cs[i - 1], cs[i]);
      const a = idOf(cs[0], ref), b = idOf(cs[cs.length - 1], ref);
      edges[a].push({ to: b, cost: LIFT_WAIT + len / (LIFT_SPEED[type] || 4), len, kind: 'lift', ref });
    }
  }
  // Walk links between nearby points (grid hash, ~radius cells).
  const cell = WALK.radius / M_PER_DEG;
  const grid = new Map();
  nodes.forEach((c, i) => {
    const k = `${Math.floor(c[0] / cell)},${Math.floor(c[1] / cell)}`;
    (grid.get(k) || grid.set(k, []).get(k)).push(i);
  });
  nodes.forEach((c, i) => {
    const gx = Math.floor(c[0] / cell), gy = Math.floor(c[1] / cell);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of grid.get(`${gx + dx},${gy + dy}`) || []) {
        // Walk only to a different run or lift, never back up along the same one.
        if (j === i || [...owner[i]].some((r) => owner[j].has(r))) continue;
        const d = dist(c, nodes[j]);
        if (d <= WALK.radius) edges[i].push({ to: j, cost: WALK.penalty + d / WALK.speed, len: d, kind: 'walk' });
      }
    }
  });
  return { nodes, edges, items };
}

export function nearestNode(g, at, maxM = 400) {
  let best = -1, bd = Infinity;
  g.nodes.forEach((c, i) => {
    if (!g.edges[i].length) return;
    const d = dist(c, at);
    if (d < bd) { bd = d; best = i; }
  });
  return bd <= maxM ? best : -1;
}

// maxDiff: 'easy' | 'intermediate' | 'advanced'. Runs above it (and unrated or freeride runs below 'advanced') are skipped.
// `to` is one node or several (e.g. every start of a run): the route goes to the cheapest one to reach.
export function findRoute(g, from, to, maxDiff = 'advanced') {
  const targets = new Set([].concat(to));
  const limit = RANK[maxDiff] ?? 3;
  const allowed = (e) => {
    if (e.kind !== 'piste') return true;
    const r = RANK[g.items[e.ref].diff];
    return r === undefined ? limit >= 3 : r <= limit;
  };
  const n = g.nodes.length;
  const cost = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), via = new Array(n);
  const heap = [[0, from]];
  cost[from] = 0;
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  let end = -1;
  while (heap.length) {
    const [c, u] = pop();
    if (c > cost[u]) continue;
    if (targets.has(u)) { end = u; break; }
    for (const e of g.edges[u]) {
      if (!allowed(e)) continue;
      const nc = c + e.cost;
      if (nc < cost[e.to]) { cost[e.to] = nc; prev[e.to] = u; via[e.to] = e; push([nc, e.to]); }
    }
  }
  if (end < 0) return null;
  const path = [];
  for (let v = end; v !== from; v = prev[v]) path.push({ node: v, edge: via[v] });
  path.reverse();
  // Merge consecutive edges of the same run or lift into steps.
  const steps = [];
  const coords = [g.nodes[from]];
  for (const { node, edge } of path) {
    const before = coords[coords.length - 1];
    coords.push(g.nodes[node]);
    const last = steps[steps.length - 1];
    if (last && last.kind === edge.kind && last.ref === edge.ref) { last.len += edge.len; last.time += edge.cost; last.coords.push(g.nodes[node]); }
    else steps.push({ kind: edge.kind, ref: edge.ref, len: edge.len, time: edge.cost, coords: [before, g.nodes[node]] });
  }
  // Drop tiny walks between pieces of the same thing; label steps.
  const out = steps.filter((s) => !(s.kind === 'walk' && s.len < 8)).map((s) => ({ ...s, item: s.ref != null ? g.items[s.ref] : null }));
  return { end, time: cost[end], len: out.reduce((a, s) => a + s.len, 0), steps: out, coords };
}
