// Bukovel scene: real pistes and lifts from OpenStreetMap (bukovel/pistes.geojson, ODbL),
// with simulated lift queues, wind holds and skier counts on top.

export const BUKOVEL_VIEW = { center: [24.396, 48.361], zoom: 13.2, pitch: 60, bearing: 160 };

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

export function createResort(ctx) {
  const { map, $, rand, clamp, fmt, measure, pointAt, drawChart, mapboxgl } = ctx;
  let data = null, ready = false, active = false;
  const lifts = [];
  const cabins = [];
  const hiddenDiff = new Set();
  const openItems = new Set();
  const firstSeen = {};
  const actions = {}; // liftKey -> time an action was taken

  const diffOf = (p) => (DIFF[p.difficulty] ? (p.difficulty === 'expert' ? 'advanced' : p.difficulty) : p.piste_type === 'downhill' ? 'other' : null);
  const liftName = (l) => { const n = l.name || l.ref; return !n ? `Lift ${l.key}` : /^\d+\w?$/.test(n) ? `Lift ${n}` : n; };

  async function load() {
    if (data) return data;
    const res = await fetch('../bukovel/pistes.geojson');
    if (!res.ok) throw new Error(`pistes.geojson: HTTP ${res.status}`);
    data = await res.json();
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
    return data;
  }

  function cabinGeo() {
    return {
      type: 'FeatureCollection',
      features: cabins.map((c) => ({ type: 'Feature', properties: { hold: c.lift.hold }, geometry: { type: 'Point', coordinates: pointAt(c.lift.geo, c.s % c.lift.geo.length) } })),
    };
  }

  function addLayers() {
    map.addSource('bk', { type: 'geojson', data, attribution: 'Pistes © OpenStreetMap contributors (ODbL)' });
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
  function flyToLift(l) {
    const mid = pointAt(l.geo, l.geo.length / 2);
    map.flyTo({ center: mid, zoom: 14.6, duration: 1400 });
    popup(mid, liftPopup(l));
  }

  /* ---------- panels ---------- */
  function renderLegend() {
    const count = {};
    for (const f of data?.features || []) if (f.properties.kind === 'piste') count[f.properties.diff] = (count[f.properties.diff] || 0) + 1;
    $('[data-lines]').innerHTML = LEGEND.filter((d) => count[d]).map((d) => `<button data-diff="${d}" aria-pressed="${!hiddenDiff.has(d)}"><span class="sw" style="border-color:${DIFF[d].color}"></span><b>${count[d]}</b><span class="l">${DIFF[d].label} runs</span></button>`).join('')
      + `<button data-diff="lift" aria-pressed="${!hiddenDiff.has('lift')}"><span class="sw dash" style="border-color:${LIFT_COLOR}"></span><b>${lifts.length}</b><span class="l">Lifts</span></button>`;
  }
  function applyFilter() {
    const shown = LEGEND.filter((d) => !hiddenDiff.has(d));
    const f = ['all', ['==', ['get', 'kind'], 'piste'], ['in', ['get', 'diff'], ['literal', shown]]];
    for (const id of ['bk-piste-glow', 'bk-piste']) map.setFilter(id, f);
    map.setFilter('bk-piste-case', ['all', f, ['==', ['get', 'diff'], 'advanced']]);
    for (const id of ['bk-lift', 'bk-lift-label', 'bk-cabin', 'bk-station']) map.setLayoutProperty(id, 'visibility', hiddenDiff.has('lift') ? 'none' : 'visible');
  }

  function ago(key) {
    firstSeen[key] ??= Date.now() - rand(1, 5) * 60000;
    const m = Math.round((Date.now() - firstSeen[key]) / 60000);
    return m < 1 ? 'just now' : `${m}m ago`;
  }
  const chev = '<svg class="chev" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"/></svg>';

  function renderWarnings() {
    const queues = lifts.filter((l) => !l.hold && l.queue > 12).sort((a, b) => b.queue - a.queue);
    const holds = lifts.filter((l) => l.hold || l.wind > (WIND_LIMIT[l.type] || 99) - 2.5).sort((a, b) => b.wind - a.wind);
    for (const k of Object.keys(firstSeen)) if (!queues.some((l) => `q:${l.key}` === k) && !holds.some((l) => `w:${l.key}` === k)) delete firstSeen[k];
    if (!openItems.size && queues[0]) openItems.add(`q:${queues[0].key}`);
    $('[data-warn-count]').textContent = queues.length + holds.length;
    $('[data-sec1]').textContent = 'Lift Queues';
    $('[data-sec2]').textContent = 'Weather Holds';
    $('[data-cap-sum]').textContent = queues.length ? `(${queues.length} lift${queues.length > 1 ? 's' : ''})` : '';
    $('[data-dev-sum]').textContent = holds.length ? `(wind)` : '';
    $('[data-cap]').innerHTML = queues.length ? queues.map((l, i) => {
      const k = `q:${l.key}`, done = actions[k];
      const alt = lifts.filter((x) => x !== l && !x.hold && x.queue < 6 && x.type === l.type).sort((a, b) => a.queue - b.queue)[0];
      return `<div class="item${openItems.has(k) ? ' open' : ''}" data-key="${k}">
        <button data-open><span class="n">${i + 1}</span><span class="t">${liftName(l)}: ~${Math.round(l.queue)} min queue<span class="ago">${ago(k)}</span></span>${chev}</button>
        <div class="more">~${Math.round(l.queue * 22)} skiers waiting at the bottom station
          ${alt ? `<div class="st"><b data-lift="${alt.key}">${liftName(alt)}</b>${Math.round(alt.queue)} min queue nearby</div>` : ''}
          <div class="rec">✧<div><b>Recommend</b>${alt ? `Redirect skiers to ${liftName(alt)} on the app and signs` : 'Open the second loading lane'}<br>
          <button data-bk-act="${k}" ${done ? 'disabled' : ''}>${done ? 'Done' : 'Apply'}</button> <button data-lift="${l.key}">Show on map</button></div></div>
        </div></div>`;
    }).join('') : '<div class="empty">No long queues right now.</div>';
    $('[data-dev]').innerHTML = holds.length ? holds.map((l, i) => {
      const k = `w:${l.key}`;
      return `<div class="item${openItems.has(k) ? ' open' : ''}" data-key="${k}">
        <button data-open><span class="n">${i + 1}</span><span class="t">${liftName(l)} ${l.hold ? 'stopped: wind hold' : 'close to wind limit'}<span class="ago">${ago(k)}</span></span>${chev}</button>
        <div class="more">Gusts ${l.wind.toFixed(1)} m/s at the top, limit ${WIND_LIMIT[l.type]} m/s
          <div class="rec">✧<div><b>Recommend</b>${l.hold ? 'Announce the closure and close the runs it serves' : 'Slow the lift down and watch the anemometer'}<br><button data-lift="${l.key}">Show on map</button></div></div>
        </div></div>`;
    }).join('') : '<div class="empty">All lifts within wind limits.</div>';
  }

  function renderPerf() {
    $('[data-perf-title]').textContent = 'Queue by lift';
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
    $('[data-vol-title]').textContent = 'Skiers on the Mountain';
    $('[data-vol-sub]').textContent = 'lift rides per hour';
    $('[data-vol-unit]').textContent = 'now';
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
      const relief = Object.keys(actions).some((k) => k === `q:${l.key}` && Date.now() - actions[k] < 45000);
      l.queue = l.hold ? 0 : clamp(l.queue + rand(-1.2, 1.3) + (relief ? -2.5 : 0) + (l.queue > 18 ? -2 : 0), 0, 25);
      l.hist.push(l.queue); l.hist.shift();
    }
    for (const k of Object.keys(actions)) if (Date.now() - actions[k] > 90000) delete actions[k];
    skiers = clamp(skiers + rand(-60, 75), 9000, 26000);
    const cur = buckets[buckets.length - 1];
    cur.pts.push(cur.base * rand(0.85, 1.15));
    if (cur.pts.length >= 40) {
      cur.done = true; buckets.shift();
      const h = (cur.h + 1) % 24, base = profile(h);
      buckets.push({ h, base, pts: [base], lastWeek: base * rand(0.9, 1.1), done: false });
    }
  }

  /* ---------- events (only while this scene is active) ---------- */
  $('[data-lines]').addEventListener('click', (e) => {
    const b = active && e.target.closest('button[data-diff]');
    if (!b) return;
    const d = b.dataset.diff;
    hiddenDiff.has(d) ? hiddenDiff.delete(d) : hiddenDiff.add(d);
    b.setAttribute('aria-pressed', String(!hiddenDiff.has(d)));
    if (ready) applyFilter();
  });
  $('[data-warn]').addEventListener('click', (e) => {
    if (!active) return;
    const t = e.target;
    const lift = t.closest('[data-lift]');
    const act = t.closest('[data-bk-act]');
    const item = t.closest('.item');
    if (act) { actions[act.dataset.bkAct] = Date.now(); renderWarnings(); }
    else if (lift) { const l = lifts.find((x) => String(x.key) === lift.dataset.lift); if (l && ready) flyToLift(l); }
    else if (t.closest('[data-open]') && item) {
      const k = item.dataset.key;
      openItems.has(k) ? openItems.delete(k) : openItems.add(k);
      item.classList.toggle('open');
    }
  });

  let lastData = 0;
  return {
    view: BUKOVEL_VIEW,
    async enter() {
      active = true;
      $('[data-lines]').innerHTML = '<span class="l" style="padding:8px 10px">Loading pistes…</span>';
      try { await load(); } catch (err) { $('[data-lines]').innerHTML = `<span class="l" style="padding:8px 10px">Could not load pistes: ${err.message}</span>`; return; }
      if (!active) return;
      if (map && !ready) addLayers();
      if (map) for (const id of ['bk-piste-glow', 'bk-piste-case', 'bk-piste', 'bk-lift', 'bk-station', 'bk-lift-label', 'bk-cabin']) map.setLayoutProperty(id, 'visibility', 'visible');
      if (map) applyFilter();
      renderLegend();
      this.tick();
    },
    leave() {
      active = false;
      if (map && ready) for (const id of ['bk-piste-glow', 'bk-piste-case', 'bk-piste', 'bk-lift', 'bk-station', 'bk-lift-label', 'bk-cabin']) map.setLayoutProperty(id, 'visibility', 'none');
    },
    tick() {
      if (!data) return;
      step();
      renderWarnings();
      renderPerf();
      renderVolume();
    },
    frame(dt, now) {
      if (!ready) return;
      for (const c of cabins) if (!c.lift.hold) c.s += (LIFT_SPEED[c.lift.type] || 4) * 6 * dt;
      if (now - lastData > 50) { map.getSource('bk-cabins').setData(cabinGeo()); lastData = now; }
    },
  };
}
