// 3D lifts and lamps for the ski map, drawn with Mapbox's own layers (no WebGL code of ours):
// pylons, crossbars, chairs and lamp posts are tiny fill-extrusions standing on the terrain,
// and cables are lines lifted off the ground with line-z-offset, sagging between pylons.

const M_PER_DEG = 111320;

// Cable height above ground and pylon spacing by lift type. Types not listed stay flat on the map.
export const LIFT_3D = {
  gondola: { h: 18, gap: 220, cabin: [2.4, 2.4, 2.6], color: '#d9d9d4' },
  mixed_lift: { h: 15, gap: 180, cabin: [2.2, 2.2, 2.4], color: '#d9d9d4' },
  chair_lift: { h: 11, gap: 120, cabin: [1.2, 2.6, 1.3], color: '#e8e4d8' },
  drag_lift: { h: 6, gap: 90, cabin: null },
  't-bar': { h: 6, gap: 90, cabin: null },
  platter: { h: 5, gap: 80, cabin: null },
  rope_tow: { h: 1.5, gap: 40, cabin: null },
};

// Local metric frame around a point: offset in metres east (x) / north (y) to lng/lat.
function offset(c, x, y) {
  const kx = Math.cos((c[1] * Math.PI) / 180) * M_PER_DEG;
  return [c[0] + x / kx, c[1] + y / M_PER_DEG];
}
function heading(a, b) {
  const kx = Math.cos((a[1] * Math.PI) / 180);
  const dx = (b[0] - a[0]) * kx, dy = b[1] - a[1];
  const n = Math.hypot(dx, dy) || 1;
  return [dx / n, dy / n]; // unit vector along the line (east, north)
}
// Rectangle centred on c, `along` metres in the direction u and `across` metres across it.
export function box(c, u, along, across, props) {
  const v = [-u[1], u[0]];
  const pts = [[1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]].map(([s, t]) =>
    offset(c, (u[0] * along * s + v[0] * across * t) / 2, (u[1] * along * s + v[1] * across * t) / 2));
  return { type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [pts] } };
}

// Pylons along a lift (both ends plus evenly spaced towers) and the cable spans between them.
export function liftParts(l) {
  const spec = LIFT_3D[l.type];
  if (!spec) return { solids: [], spans: [] };
  const n = Math.max(1, Math.round(l.geo.length / spec.gap));
  const at = [];
  for (let i = 0; i <= n; i++) at.push((i / n) * l.geo.length);
  const solids = [], spans = [];
  const pos = at.map((d) => l.pointAt(d));
  pos.forEach((c, i) => {
    const u = heading(pos[Math.max(0, i - 1)], pos[Math.min(pos.length - 1, i + 1)]);
    const end = i === 0 || i === pos.length - 1;
    const h = end ? spec.h * 0.7 : spec.h + 1;
    solids.push(box(c, u, end ? 6 : 1.2, end ? 8 : 1.2, { base: 0, height: h, color: end ? '#5b5f66' : '#8c9097' }));
    if (!end && spec.h >= 5) solids.push(box(c, u, 0.6, 5, { base: spec.h + 0.4, height: spec.h + 1, color: '#8c9097' })); // crossbar
  });
  for (let i = 1; i < pos.length; i++) {
    const sag = Math.min(4, (at[i] - at[i - 1]) / 50);
    spans.push({ type: 'Feature', properties: { h: spec.h, sag }, geometry: { type: 'LineString', coordinates: densify(pos[i - 1], pos[i], 8) } });
  }
  return { solids, spans };
}
// Elevated lines follow line-progress, so give each span a few points to bend through.
function densify(a, b, k) {
  const out = [];
  for (let i = 0; i <= k; i++) out.push([a[0] + ((b[0] - a[0]) * i) / k, a[1] + ((b[1] - a[1]) * i) / k]);
  return out;
}

// A chair or gondola hanging under the cable at distance s along the lift.
export function cabinParts(l, s, hold) {
  const spec = LIFT_3D[l.type];
  if (!spec || !spec.cabin) return [];
  const d = s % l.geo.length;
  const c = l.pointAt(d), u = heading(l.pointAt(Math.max(0, d - 5)), l.pointAt(Math.min(l.geo.length, d + 5)));
  const [along, across, tall] = spec.cabin;
  const sag = Math.min(4, spec.gap / 50) * 0.5;
  const top = spec.h - sag;
  const color = hold ? '#e5352b' : spec.color;
  return [
    box(c, u, 0.15, 0.15, { base: top - 1.6, height: top, color: '#8c9097' }), // hanger
    box(c, u, along, across, { base: top - 1.6 - tall, height: top - 1.6, color }),
  ];
}

// Lamp posts every ~45 m along lit runs, set a few metres to the side of the run.
export function lampParts(features) {
  const out = [];
  for (const f of features) {
    const p = f.properties;
    if (p.kind !== 'piste' || !(p.lit === true || p.lit === 'true') || f.geometry.type !== 'LineString') continue;
    const cs = f.geometry.coordinates;
    let next = 20; // metres until the next lamp
    for (let i = 1; i < cs.length; i++) {
      const a = cs[i - 1], b = cs[i], u = heading(a, b);
      const kx = Math.cos((a[1] * Math.PI) / 180);
      const len = Math.hypot((b[0] - a[0]) * kx, b[1] - a[1]) * M_PER_DEG;
      let d = next;
      for (; d < len; d += 45) {
        const t = d / len, c = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const side = offset(c, -u[1] * 14, u[0] * 14);
        out.push(box(side, u, 0.35, 0.35, { base: 0, height: 9, part: 'pole' }));
        out.push(box(side, u, 0.9, 0.6, { base: 8.7, height: 9.2, part: 'head' }));
        // Pool of light on the snow: a very short line (round caps make it a disc). Lines are draped on the
        // terrain, so buildings hide them; a circle layer would shine through buildings.
        out.push({ type: 'Feature', properties: { part: 'light' }, geometry: { type: 'LineString', coordinates: [side, [side[0] + 1e-5, side[1]]] } });
      }
      next = d - len;
    }
  }
  return out;
}
