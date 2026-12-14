// Run numbers, shared by the map (app.js) and the dashboard (dashboard/), so both show the same number for a run.
// Every run gets a number to find and follow it by. The resort's own number (OSM ref, or a short name like "E")
// where OpenStreetMap has it, written in Latin letters; otherwise "#1", "#2"... in OSM id order (stable between visits).
// Runs that OSM maps as an area (a closed outline) become a faint fill: as a line the outline looked like 2–3 parallel runs.
const LATIN = { А: 'A', В: 'B', С: 'C', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', Т: 'T', Х: 'X', І: 'I' };
export const latin = (s) => String(s).trim().replace(/[АВСЕКМНОРТХІ]/g, (c) => LATIN[c]);
export const osmNum = (f) => parseInt(String(f.properties.osm_id || '').split('/')[1], 10) || 0;

export function numberRuns(d) {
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
    p.ownNumber = !!code;
  }
}
