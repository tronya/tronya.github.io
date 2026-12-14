// Performance helpers: a frame-rate meter for the lite mode, and a small debug overlay (open the page with ?debug=1)
// that shows FPS, time to the first drawn map, map tiles loaded and JS memory, so speed can be measured on a phone.

export const PHONE = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;
export const DEBUG = new URLSearchParams(location.search).has('debug');

// Average frames per second over the last `windowMs`, from the app's own requestAnimationFrame loop.
export function createFpsMeter(windowMs = 4000) {
  const times = [];
  return {
    tick(now) {
      times.push(now);
      while (times.length && now - times[0] > windowMs) times.shift();
    },
    get fps() { return times.length > 1 ? ((times.length - 1) * 1000) / (times[times.length - 1] - times[0]) : 0; },
    get full() { return times.length > 1 && times[times.length - 1] - times[0] > windowMs * 0.9; },
    reset() { times.length = 0; },
  };
}

// Lite mode: when the phone can't keep up, call onSlow once. It waits until the opening orbit is over,
// then needs `samples` checks in a row below `minFps` while the map is still (moving the map is allowed to be slow).
export function watchSlow({ meter, isBusy, minFps = 24, samples = 3, onSlow }) {
  let low = 0, done = false;
  const id = setInterval(() => {
    if (done || document.hidden) return;
    if (isBusy() || !meter.full) { low = 0; return; }
    low = meter.fps < minFps ? low + 1 : 0;
    if (low >= samples) { done = true; clearInterval(id); onSlow(meter.fps); }
  }, 2000);
}

export function createDebugOverlay(map, meter) {
  if (!DEBUG) return null;
  const el = document.createElement('div');
  el.className = 'glass perf';
  document.body.append(el);
  const t0 = performance.now();
  // 'idle' never comes while cabins and snow keep the map drawing, so "loaded" is the first moment all tiles in view are in.
  const BASE = new Set(['sat', 'dem', 'shade', 'streets']), seen = new Set();
  let firstMap = null, idle = null, frames = 0;
  map?.once('render', () => (firstMap = performance.now() - t0));
  map?.on('data', (e) => { if (e.tile && BASE.has(e.sourceId)) seen.add(`${e.sourceId}/${e.tile.tileID?.key ?? e.tile.uid}`); });
  map?.on('render', () => { frames++; if (idle == null && seen.size && map.areTilesLoaded()) idle = performance.now() - t0; });
  let lastFrames = 0, lastT = performance.now();
  const ms = (v) => (v == null ? '…' : `${(v / 1000).toFixed(1)} s`);
  setInterval(() => {
    const now = performance.now(), mapFps = ((frames - lastFrames) * 1000) / (now - lastT);
    lastFrames = frames; lastT = now;
    const mem = performance.memory ? `${Math.round(performance.memory.usedJSHeapSize / 1e6)} MB` : '–';
    el.textContent = `FPS ${meter.fps.toFixed(0)} · map draws ${mapFps.toFixed(0)}/s\nfirst map ${ms(firstMap)} · tiles in ${ms(idle)}\ntiles ${seen.size} · JS ${mem} · dpr ${devicePixelRatio}${PHONE ? ' · phone' : ''}`;
  }, 1000);
  return el;
}
