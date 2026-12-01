// Day planner: week strip, day score, a timeline with an energy curve, events and tasks.
// Everything is stored in this browser (localStorage); each day is seeded with sample
// data the first time it is opened. A calendar (.ics) can be shown on top: served
// locally as ./calendar.ics by serve.py, or imported from a file with the Calendar
// button. Once a calendar is loaded, the sample items are hidden.
import { readIcs } from './ics.js';
// config.js is generated from env variables (serve.py locally, the Pages workflow on deploy)
const config = await import('../config.js').then((m) => m.default || {}, () => ({}));

const STORE_KEY = 'tronya.planner.v2';
const ICS_KEY = 'tronya.planner.ics';
const DAY_START = 6 * 60;  // timeline starts at 6 AM unless something is earlier
const DAY_END = 24 * 60;
const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const COLORS = {
  green: '#3b7a4e', blue: '#24506a', olive: '#717a22', teal: '#23605a', grey: '#3a3e3d', outline: 'transparent',
};

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const HOUR = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hour')) || 84;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- dates ----------
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); return addDays(x, -((x.getDay() + 6) % 7)); };
const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const toHHMM = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function clock(m, withAmPm = true) {
  const h = Math.floor(m / 60) % 24, mm = m % 60, h12 = h % 12 || 12;
  return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${withAmPm ? (h < 12 ? ' AM' : ' PM') : ''}`;
}
const dur = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);

// ---------- sample data ----------
// [start, minutes, kind, title, colour, note, done]
const WORKDAY_A = [
  ['07:30', 30, 'event', 'Morning run', 'olive', '5 km easy'],
  ['08:15', 30, 'event', 'Breakfast', 'blue'],
  ['09:00', 120, 'event', 'Deep work', 'green', 'Planner prototype'],
  ['11:15', 15, 'event', 'Daily Standup', 'grey'],
  ['11:45', 15, 'task', 'Reply to emails', 'teal', '', true],
  ['12:30', 45, 'event', 'Lunch', 'blue'],
  ['13:30', 90, 'event', 'Focus block', 'green', 'Particles shaders'],
  ['15:30', 30, 'event', 'UI Demo', 'grey'],
  ['16:30', 30, 'task', 'Review pull requests', 'teal'],
  ['18:00', 60, 'event', 'Dinner with family', 'outline'],
  ['19:30', 15, 'task', 'Water the plants', 'teal'],
  ['21:00', 45, 'event', 'Reading', 'outline', 'No screens'],
];
const WORKDAY_B = [
  ['08:00', 30, 'event', 'Breakfast', 'blue'],
  ['09:00', 60, 'event', 'Sprint planning', 'grey', 'Team call'],
  ['10:15', 105, 'event', 'Deep work', 'green', 'Transit map'],
  ['12:15', 45, 'event', 'Lunch', 'blue'],
  ['13:15', 15, 'task', 'Pay the bills', 'teal', '', true],
  ['14:00', 120, 'event', 'Hardware bench', 'olive', 'Raspberry Pi wiring'],
  ['16:30', 30, 'event', '1:1 call', 'outline'],
  ['17:30', 60, 'event', 'Climbing', 'olive', 'Commute included'],
  ['19:00', 45, 'event', 'Dinner', 'blue'],
  ['20:30', 30, 'task', 'Write weekly notes', 'teal'],
];
const WORKDAY_C = [
  ['08:00', 30, 'event', 'Breakfast', 'blue'],
  ['08:45', 15, 'task', 'Plan the day', 'teal', '', true],
  ['09:30', 150, 'event', 'Deep work', 'green', 'Rover terrain'],
  ['12:15', 45, 'event', 'Lunch & walk', 'blue'],
  ['13:30', 90, 'event', 'Deep work', 'green', 'Okko eye animations'],
  ['15:30', 30, 'event', 'UI Demo', 'grey'],
  ['16:15', 30, 'event', 'Pre workout lunch', 'blue'],
  ['17:00', 15, 'event', 'Daily Standup', 'grey'],
  ['17:30', 75, 'event', 'Resistance Training', 'olive', 'Commute included'],
  ['19:15', 30, 'task', 'Book flight tickets', 'teal', '', true],
  ['20:00', 15, 'task', 'Order protein', 'teal'],
  ['20:30', 15, 'task', 'Order vitamin D', 'teal', '', true],
  ['21:00', 45, 'event', 'Project discussion', 'outline'],
  ['22:15', 30, 'task', 'Update table', 'grey'],
];
const SATURDAY = [
  ['09:30', 45, 'event', 'Slow breakfast', 'blue'],
  ['10:30', 120, 'event', 'Hike', 'olive', 'Bring water'],
  ['13:00', 60, 'event', 'Lunch out', 'blue'],
  ['15:00', 15, 'task', 'Groceries list', 'teal'],
  ['16:00', 90, 'event', 'Side project', 'green', 'Just for fun'],
  ['19:00', 120, 'event', 'Movie night', 'outline'],
];
const SUNDAY = [
  ['10:00', 60, 'event', 'Brunch', 'blue'],
  ['11:30', 15, 'task', 'Weekly review', 'teal'],
  ['12:00', 90, 'event', 'Long walk', 'olive'],
  ['15:00', 60, 'event', 'Call parents', 'outline'],
  ['17:00', 30, 'task', 'Meal prep list', 'teal'],
  ['18:00', 90, 'event', 'Meal prep', 'green'],
  ['21:00', 30, 'event', 'Plan next week', 'grey'],
];
const TEMPLATES = [WORKDAY_A, WORKDAY_B, WORKDAY_C, WORKDAY_A, WORKDAY_B, SATURDAY, SUNDAY];

let seq = 0;
const newId = () => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function seed(date) {
  const past = keyOf(date) < keyOf(new Date());
  return TEMPLATES[(date.getDay() + 6) % 7].map(([s, d, kind, title, color, note = '', done = false]) => ({
    id: newId(), kind, title, color, note, start: toMin(s), dur: d, done: kind === 'task' && (done || past), sample: true,
  }));
}

// ---------- state ----------
function load() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || { days: {} }; } catch { return { days: {} }; }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* private mode: keep in memory */ }
}
const state = load();
state.days ||= {};
let selected = new Date(); selected.setHours(0, 0, 0, 0);
let weekStart = mondayOf(selected);

function itemsOf(date) {
  const k = keyOf(date);
  if (!state.days[k]) { state.days[k] = seed(date); save(); }
  return state.days[k];
}
const isToday = (d) => keyOf(d) === keyOf(new Date());

// ---------- calendar (.ics) ----------
// texts: every loaded calendar; personal: true when one of them is yours (not only holidays)
const cal = { texts: [], personal: false, byDay: new Map(), allDay: new Map(), from: 0, to: 0 };
function buildCalendar(around) {
  cal.byDay.clear(); cal.allDay.clear();
  if (!cal.texts.length) return;
  const from = addDays(mondayOf(around), -63), to = addDays(mondayOf(around), 70);
  cal.from = +from; cal.to = +to;
  let occ = [];
  for (const t of cal.texts) {
    try { occ = occ.concat(readIcs(t, from, to)); } catch (err) { console.warn('Calendar could not be read', err); }
  }
  const add = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
  for (const o of occ) {
    if (o.allDay) {
      // all-day dates are calendar dates: walk them without time zones
      for (let d = new Date(o.start); d < o.end; d = addDays(d, 1)) {
        const list = cal.allDay.get(keyOf(d));
        if (!list?.includes(o.title)) add(cal.allDay, keyOf(d), o.title);
      }
      continue;
    }
    // split anything that crosses midnight into one piece per day
    for (let day = new Date(o.start.getFullYear(), o.start.getMonth(), o.start.getDate()); day < o.end; day = addDays(day, 1)) {
      const s = Math.max(+o.start, +day), e = Math.min(+o.end, +addDays(day, 1));
      const start = Math.round((s - +day) / 60000), len = Math.max(15, Math.round((e - s) / 60000));
      add(cal.byDay, keyOf(day), {
        id: `cal:${o.uid}:${+o.start}:${keyOf(day)}`, kind: 'cal', title: o.title, note: o.location,
        start: Math.min(start, 24 * 60 - 15), dur: Math.min(len, 24 * 60 - start), color: 'cal',
      });
    }
  }
}
function calFor(date) {
  if (cal.texts.length && (+date < cal.from || +date >= cal.to)) buildCalendar(date);
  return cal.byDay.get(keyOf(date)) || [];
}
// Everything shown on a day: your own items (samples hidden once a calendar is in) + calendar events.
function dayItems(date) {
  const own = itemsOf(date);
  return cal.personal ? [...own.filter((i) => !i.sample), ...calFor(date)] : [...own, ...calFor(date)];
}
function setCalendars(texts, personal) {
  cal.texts = texts.filter((t) => /BEGIN:VCALENDAR/.test(t));
  cal.personal = personal && cal.texts.length > 0;
  cal.from = cal.to = 0;
  buildCalendar(selected);
  const btn = $('.cal-btn');
  btn.classList.toggle('on', cal.personal);
  btn.title = cal.personal ? 'Calendars connected' : 'Show events from your calendars';
  render();
}

// ---------- icons ----------
const ICONS = {
  meal: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 1-3 3.5-3 7h3v11" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  move: '<circle cx="12" cy="4.5" r="2" fill="currentColor"/><path d="M6 10l6-2 6 2M12 8v6l-3 7M12 14l3 7" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  talk: '<path d="M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-4 4v-4H6a2 2 0 0 1-2-2z" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linejoin="round"/>',
  plane: '<path d="M3 13l18-7-7 18-2.5-7.5z" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linejoin="round"/>',
  focus: '<circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.8" fill="none"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
};
function iconFor(title) {
  const t = title.toLowerCase();
  if (/breakfast|brunch|lunch|dinner|meal|snack/.test(t)) return 'meal';
  if (/train|gym|run|climb|hike|walk|yoga|swim|bike/.test(t)) return 'move';
  if (/flight|trip|travel/.test(t)) return 'plane';
  if (/call|1:1|standup|discussion|planning|demo|meeting|sync/.test(t)) return 'talk';
  if (/deep work|focus/.test(t)) return 'focus';
  return null;
}
const svgIcon = (name, size = 18) => `<svg class="ico" viewBox="0 0 24 24" width="${size}" height="${size}">${ICONS[name]}</svg>`;
const CHECK = '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SWAP = '<svg viewBox="0 0 24 24" width="13" height="13"><path d="M4 8h13l-3-3M20 16H7l3 3" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const COFFEE = '<svg viewBox="0 0 24 24" width="12" height="12"><path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 4h-2" stroke="currentColor" stroke-width="2" fill="none"/></svg>';

// ---------- energy curve and score ----------
const BASE_ENERGY = [[0, .1], [6, .15], [8, .45], [10, .78], [12, .7], [14, .38], [15.5, .45], [17.5, .78], [19.5, .62], [21.5, .4], [23, .2], [24, .12]];
function energyAt(min, items) {
  const h = min / 60;
  let i = BASE_ENERGY.findIndex(([x]) => x > h);
  if (i <= 0) i = BASE_ENERGY.length - 1;
  const [x0, y0] = BASE_ENERGY[i - 1], [x1, y1] = BASE_ENERGY[i];
  let e = y0 + (y1 - y0) * ((h - x0) / (x1 - x0 || 1));
  for (const it of items) {
    const mid = it.start + it.dur / 2;
    const w = Math.max(40, it.dur / 1.5);
    const g = Math.exp(-((min - mid) ** 2) / (2 * w * w));
    if (it.color === 'olive') e += .22 * g;            // movement lifts energy
    else if (iconFor(it.title) === 'meal') e -= .08 * g; // food coma
    else if (it.color === 'green') e -= .06 * g;        // deep work drains a bit
  }
  return clamp(e, .04, .98);
}

function dayStats(items) {
  const sorted = [...items].sort((a, b) => a.start - b.start);
  const tasks = items.filter((i) => i.kind === 'task');
  const done = tasks.filter((t) => t.done).length;
  let busy = 0, rest = 0, end = -1;
  for (const it of sorted) {
    if (end >= 0 && it.start > end) rest += it.start - end;
    busy += it.dur;
    end = Math.max(end, it.start + it.dur);
  }
  const span = sorted.length ? end - sorted[0].start : 0;
  const taskScore = tasks.length ? done / tasks.length : 0.5;
  const restScore = span ? clamp(rest / span / 0.3, 0, 1) : 0;
  const load = clamp(1 - Math.abs(busy / 60 - 8) / 8, 0, 1);
  const score = items.length ? Math.round(100 * (0.55 * taskScore + 0.25 * restScore + 0.2 * load)) : 0;
  return { tasks: tasks.length, done, busy, rest, score, events: items.length - tasks.length };
}

// ---------- rendering ----------
const weekEl = $('.week'), lane = $('.lane'), labels = $('.labels'), curve = $('.curve');

function renderWeek() {
  const today = keyOf(new Date());
  let html = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(weekStart, i), k = keyOf(d);
    const cls = ['day', k === keyOf(selected) && 'sel', k === today && 'today'].filter(Boolean).join(' ');
    const count = (state.days[k] || []).filter((i) => !cal.personal || !i.sample).length + (cal.byDay.get(k) || []).length;
    const n = Math.min(4, Math.ceil(count / 4));
    html += `<button type="button" class="${cls}" data-date="${k}" aria-pressed="${k === keyOf(selected)}"
      aria-label="${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}">
      <b>${DOW[i]}</b><span>${d.getDate()}</span><span class="pips">${'<i></i>'.repeat(n)}</span></button>`;
  }
  weekEl.innerHTML = html;
  const last = addDays(weekStart, 6);
  const fmt = (d, o) => d.toLocaleDateString('en-GB', o);
  $('.month').textContent = weekStart.getMonth() === last.getMonth()
    ? fmt(weekStart, { month: 'long', year: 'numeric' })
    : `${fmt(weekStart, { month: 'short' })} – ${fmt(last, { month: 'short', year: 'numeric' })}`;
  $('.today-btn').disabled = isToday(selected);
}

function renderScore(stats, allDay = []) {
  const C = 2 * Math.PI * 18;
  $('.ring-fg').style.strokeDashoffset = String(C * (1 - stats.score / 100));
  $('.score-num').textContent = stats.score;
  $('.score').title = `Day score ${stats.score}: tasks done ${stats.done}/${stats.tasks}, rest ${dur(stats.rest)}, planned ${dur(stats.busy)}`;
  $('.summary').innerHTML = `
    <span><strong>${stats.events}</strong> events · ${dur(stats.busy)}</span>
    <span>Tasks <strong>${stats.done}/${stats.tasks}</strong></span>
    <span>Rest <strong>${dur(stats.rest)}</strong></span>
    ${allDay.map((t) => `<span class="allday">${esc(t)}</span>`).join('')}`;
}

// Assigns side-by-side columns to overlapping items.
function layoutColumns(sorted) {
  const out = new Map();
  let cluster = [], clusterEnd = -1;
  const flush = () => {
    const cols = [];
    for (const it of cluster) {
      let c = cols.findIndex((end) => end <= it.start);
      if (c < 0) { c = cols.length; cols.push(0); }
      cols[c] = it.start + it.dur;
      out.set(it.id, { col: c });
    }
    for (const it of cluster) out.get(it.id).cols = cols.length;
    cluster = [];
  };
  for (const it of sorted) {
    if (it.start >= clusterEnd && cluster.length) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.start + it.dur);
  }
  if (cluster.length) flush();
  return out;
}

function smoothPath(pts) {
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

function render() {
  const items = dayItems(selected);
  const sorted = [...items].sort((a, b) => a.start - b.start || b.dur - a.dur);
  const H = HOUR(), ppm = H / 60;
  const from = Math.min(DAY_START, ...sorted.map((i) => Math.floor(i.start / 60) * 60));
  const to = Math.max(DAY_END, ...sorted.map((i) => Math.ceil((i.start + i.dur) / 60) * 60));
  const y = (m) => (m - from) * ppm;
  const total = y(to) + 24;
  const today = isToday(selected), now = nowMin();

  renderWeek();
  const stats = dayStats(items);
  renderScore(stats, cal.allDay.get(keyOf(selected)) || []);
  $('.timeline').style.height = `${total + 12}px`;

  // energy curve
  const gutterW = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gutter')) || 64;
  const pts = [];
  for (let m = from; m <= to; m += 15) pts.push([4 + energyAt(m, items) * (gutterW - 16), y(m)]);
  const d = smoothPath(pts);
  const cut = today ? clamp(y(now), 0, total) : (keyOf(selected) < keyOf(new Date()) ? total : 0);
  curve.setAttribute('height', total);
  curve.setAttribute('viewBox', `0 0 ${gutterW} ${total}`);
  curve.innerHTML = `
    <defs>
      <linearGradient id="eg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${total}">
        <stop offset="0" stop-color="#5ee08a"/><stop offset=".45" stop-color="#d6f27a"/>
        <stop offset=".7" stop-color="#5ee08a"/><stop offset="1" stop-color="#2f9e63"/>
      </linearGradient>
      <filter id="eglow" x="-50%" y="-5%" width="200%" height="110%"><feGaussianBlur stdDeviation="3.5"/></filter>
      <clipPath id="past"><rect x="-20" y="-20" width="${gutterW + 40}" height="${cut + 20}"/></clipPath>
      <clipPath id="future"><rect x="-20" y="${cut}" width="${gutterW + 40}" height="${total - cut + 20}"/></clipPath>
    </defs>
    <g clip-path="url(#future)" opacity=".32"><path d="${d}" stroke="url(#eg)" stroke-width="2" fill="none"/></g>
    <g clip-path="url(#past)">
      <path d="${d}" stroke="url(#eg)" stroke-width="6" fill="none" filter="url(#eglow)" opacity=".7"/>
      <path d="${d}" stroke="url(#eg)" stroke-width="2.2" fill="none"/>
    </g>`;

  // labels: hours, off-hour start chips, now
  const chips = sorted.filter((i) => i.start % 60).map((i) => i.start);
  const marks = [...new Set(chips)];
  let lab = '';
  for (let m = from; m <= to; m += 60) {
    const near = marks.some((c) => Math.abs(y(c) - y(m)) < 22) || (today && Math.abs(y(now) - y(m)) < 18);
    const h = (m / 60) % 24;
    lab += `<div class="hour${near ? ' faded' : ''}" style="top:${y(m)}px">${h % 12 || 12}<small>${h < 12 ? 'AM' : 'PM'}</small></div>`;
  }
  for (const c of marks) {
    const rising = energyAt(c + 30, items) > energyAt(c - 30, items);
    lab += `<div class="hour chip${rising ? ' up' : ''}" style="top:${y(c)}px">${clock(c, false)}<span class="arr">${rising ? '↗' : '↙'}</span></div>`;
  }
  if (today && now >= from && now <= to) lab += `<div class="hour now" style="top:${y(now)}px">${clock(now, false)}</div>`;
  labels.innerHTML = lab;

  // lane: buffers, items, now line
  let html = '';
  if (!sorted.length) html += '<div class="empty">Nothing planned. Tap <b>+</b> to add an event or a task.</div>';
  let end = null;
  for (const it of sorted) {
    if (end !== null && it.start - end >= 10) {
      const gap = it.start - end, top = y(end) + 2, h = y(it.start) - y(end) - 4;
      const label = gap >= 90 ? `Free time · ${dur(gap)}` : 'Buffer & rest zone';
      html += `<div class="buffer" style="top:${top}px;height:${h}px">${h >= 14 ? COFFEE + label : ''}</div>`;
    }
    end = Math.max(end ?? 0, it.start + it.dur);
  }
  const cols = layoutColumns(sorted);
  for (const it of sorted) {
    const { col, cols: n } = cols.get(it.id);
    const top = y(it.start) + 2, h = Math.max(it.kind === 'task' ? 26 : 20, it.dur * ppm - 4);
    const size = h < 34 ? 'compact' : h < 58 ? 'mid' : h < 76 && it.note ? 'short' : '';
    const pos = `top:${top}px;height:${h}px;left:calc(${(col / n) * 100}% + ${col ? 3 : 0}px);right:calc(${((n - col - 1) / n) * 100}% + ${col < n - 1 ? 3 : 0}px)`;
    const time = `${clock(it.start, false)} – ${clock(it.start + it.dur)}`;
    const note = it.note ? `<div class="n">${/commute/i.test(it.note) ? SWAP : ''}${esc(it.note)}</div>` : '';
    if (it.kind === 'task') {
      html += `<div class="item task c-${it.color} ${size}${it.done ? ' done' : ''}" style="${pos}" data-id="${it.id}" role="button" tabindex="0" aria-label="${esc(it.title)}, ${time}">
        <div class="body"><div class="t">${esc(it.title)}</div>${note}<div class="time">${time}</div></div>
        ${size === 'compact' ? `<button type="button" class="hint" data-act="toggle">${it.done ? '✓ Completed' : 'Tap to complete'}</button>`
          : `<button type="button" class="check" data-act="toggle" aria-pressed="${it.done}" aria-label="${it.done ? 'Mark not done' : 'Mark done'}">${CHECK}</button>`}
      </div>`;
    } else {
      const ic = iconFor(it.title);
      const ro = it.kind === 'cal';
      html += `<div class="item event${ro ? ' cal' : ''} c-${it.color} ${size}" style="${pos}" data-id="${esc(it.id)}" ${ro ? '' : 'role="button" tabindex="0"'} aria-label="${esc(it.title)}, ${time}${ro ? ', from your calendar' : ''}">
        <div class="body"><div class="t">${esc(it.title)}</div>${note}<div class="time">${time}</div></div>
        ${ic && size !== 'compact' && n === 1 ? svgIcon(ic) : ''}
      </div>`;
    }
  }
  if (today && now >= from && now <= to) html += `<div class="nowline" style="top:${y(now)}px"></div>`;
  lane.innerHTML = html;
  render.yOf = y;
}

function scrollToFocus(smooth) {
  const items = dayItems(selected);
  if (!items.length && !isToday(selected)) { scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' }); return; }
  const target = isToday(selected) ? nowMin() - 60 : Math.min(...items.map((i) => i.start), 9 * 60) - 30;
  const top = $('.timeline').getBoundingClientRect().top + scrollY + render.yOf(Math.max(target, 0)) - $('.bar').offsetHeight - 8;
  scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
}

function select(date, { scroll = true } = {}) {
  selected = new Date(date); selected.setHours(0, 0, 0, 0);
  weekStart = mondayOf(selected);
  render();
  if (scroll) scrollToFocus(true);
}

// ---------- interactions ----------
weekEl.addEventListener('click', (e) => {
  const b = e.target.closest('.day');
  if (b && !weekEl.dataset.swiped) select(new Date(`${b.dataset.date}T00:00`));
});
let swipeX = null;
weekEl.addEventListener('pointerdown', (e) => { swipeX = e.clientX; delete weekEl.dataset.swiped; });
weekEl.addEventListener('pointerup', (e) => {
  if (swipeX === null) return;
  const dx = e.clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 40) { weekEl.dataset.swiped = '1'; select(addDays(selected, dx < 0 ? 7 : -7)); }
});
document.querySelectorAll('.chev').forEach((b) => b.addEventListener('click', () => select(addDays(selected, 7 * Number(b.dataset.week)))));
$('.today-btn').addEventListener('click', () => select(new Date()));
$('.score').addEventListener('click', () => scrollToFocus(true));

function findItem(id) { return itemsOf(selected).find((i) => i.id === id); }
lane.addEventListener('click', (e) => {
  const el = e.target.closest('.item');
  if (!el) return;
  const it = findItem(el.dataset.id);
  if (!it) return; // calendar events are read-only
  if (e.target.closest('[data-act="toggle"]')) {
    it.done = !it.done; save(); render();
    return;
  }
  openSheet(it);
});
lane.addEventListener('keydown', (e) => {
  const it = e.target.classList.contains('item') && findItem(e.target.dataset.id);
  if ((e.key === 'Enter' || e.key === ' ') && it) { e.preventDefault(); openSheet(it); }
});

// ---------- sheet ----------
const sheet = $('.sheet'), scrim = $('.scrim');
const f = sheet.elements;
let editing = null, colorTouched = false;
const swatchBox = $('.swatches');
swatchBox.innerHTML = Object.keys(COLORS).map((c) => `<button type="button" class="swatch c-${c}" data-color="${c}" role="radio" aria-checked="false" aria-label="${c}"></button>`).join('');
const setColor = (c) => swatchBox.querySelectorAll('.swatch').forEach((s) => s.setAttribute('aria-checked', String(s.dataset.color === c)));
const getColor = () => swatchBox.querySelector('[aria-checked="true"]')?.dataset.color || 'green';
swatchBox.addEventListener('click', (e) => { const s = e.target.closest('.swatch'); if (s) { setColor(s.dataset.color); colorTouched = true; } });
sheet.addEventListener('change', (e) => {
  if (e.target.name === 'kind' && !colorTouched) setColor(f.kind.value === 'task' ? 'teal' : 'green');
  checkClash();
});
sheet.addEventListener('input', checkClash);

function firstFreeSlot(items, from, len) {
  let t = from;
  for (const it of [...items].sort((a, b) => a.start - b.start)) {
    if (it.start + it.dur <= t) continue;
    if (it.start >= t + len) break;
    t = it.start + it.dur;
  }
  return Math.min(t, 23 * 60 + 30);
}

function checkClash() {
  const p = sheet.querySelector('.clash');
  if (!f.start.value) { p.hidden = true; return; }
  const s = toMin(f.start.value), e = s + Number(f.dur.value);
  const hit = dayItems(selected).filter((i) => i !== editing && i.start < e && i.start + i.dur > s);
  p.hidden = !hit.length;
  p.textContent = hit.length ? `Overlaps with ${hit.map((i) => i.title).join(', ')}. It will sit side by side.` : '';
}

function openSheet(item) {
  editing = item || null;
  colorTouched = !!item;
  const items = dayItems(selected);
  const base = isToday(selected) ? Math.ceil((nowMin() + 1) / 15) * 15 : 9 * 60;
  sheet.querySelector('.sheet-title').textContent = item ? (item.kind === 'task' ? 'Edit task' : 'Edit event') : `New on ${selected.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`;
  f.kind.value = item?.kind || 'event';
  f.title.value = item?.title || '';
  f.note.value = item?.note || '';
  f.start.value = toHHMM(item ? item.start : firstFreeSlot(items, base, 30));
  f.dur.value = String(item?.dur || 30);
  if (![...f.dur.options].some((o) => o.value === f.dur.value)) f.dur.add(new Option(dur(item.dur), item.dur, true, true));
  setColor(item?.color || 'green');
  sheet.querySelector('[data-act="delete"]').hidden = !item;
  checkClash();
  scrim.hidden = false; sheet.hidden = false;
  setTimeout(() => f.title.focus({ preventScroll: true }), 50);
}
function closeSheet() { sheet.hidden = true; scrim.hidden = true; editing = null; }

$('.fab').addEventListener('click', () => openSheet(null));
scrim.addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });
sheet.querySelector('[data-act="cancel"]').addEventListener('click', closeSheet);
sheet.querySelector('[data-act="delete"]').addEventListener('click', () => {
  const items = itemsOf(selected);
  items.splice(items.indexOf(editing), 1);
  save(); closeSheet(); render();
});
sheet.addEventListener('submit', (e) => {
  e.preventDefault();
  const data = {
    kind: f.kind.value, title: f.title.value.trim(), note: f.note.value.trim(),
    start: toMin(f.start.value), dur: Number(f.dur.value), color: getColor(),
  };
  if (!data.title) return;
  data.dur = Math.min(data.dur, 24 * 60 - data.start);
  if (editing) Object.assign(editing, data);
  else itemsOf(selected).push({ id: newId(), done: false, ...data });
  save(); closeSheet(); render();
});

// ---------- calendar settings ----------
// Calendar addresses live only in this browser (localStorage), together with the last
// good copy of each. Google doesn't let a web page download a calendar (CORS), so the
// page asks the local server (serve.py) to fetch it. Ukrainian public holidays are on by
// default: the deploy saves them next to the page as holidays.ics.
const CALS_KEY = 'tronya.planner.calendars';      // [{ id, url?, name, text, at }]
const HOLIDAYS_OFF_KEY = 'tronya.planner.holidaysOff';
const HOLIDAYS_URL = config.HOLIDAYS_ICS_URL || '';  // from the HOLIDAYS_ICS_URL env variable
const store = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const calSheet = $('.cal-sheet'), calStatus = $('.cal-status'), calList = $('.cal-list');
const isIcs = (t) => /BEGIN:VCALENDAR/.test(t);
let cals = [];
try { cals = JSON.parse(store.get(CALS_KEY) || '[]'); } catch { cals = []; }
// one-time move from the single-calendar version
{
  const oldUrl = store.get('tronya.planner.icsUrl'), oldText = store.get(ICS_KEY);
  if (!cals.length && (oldUrl || oldText)) cals.push({ id: newId(), url: oldUrl, name: '', text: oldText, at: 0 });
  store.del('tronya.planner.icsUrl'); store.del(ICS_KEY);
}
let holidays = { text: '', on: store.get(HOLIDAYS_OFF_KEY) !== '1' };

function saveCals() {
  if (store.set(CALS_KEY, JSON.stringify(cals))) return true;
  // too big for localStorage: keep the addresses, drop the cached copies
  return store.set(CALS_KEY, JSON.stringify(cals.map((c) => ({ ...c, text: c.url ? '' : c.text }))));
}
function nameOf(c, text = c.text) {
  const m = text && text.match(/^X-WR-CALNAME:(.*)$/m);
  if (m && m[1].trim()) return m[1].trim();
  if (c.name) return c.name;
  const g = c.url && c.url.match(/\/ical\/([^/]+)\//);
  return g ? decodeURIComponent(g[1]) : 'Calendar';
}

async function fetchIcs(url) {
  for (const u of [url, `calendar.ics?src=${encodeURIComponent(url)}`]) {
    try {
      const r = await fetch(u, { cache: 'no-store' });
      const t = r.ok ? await r.text() : '';
      if (isIcs(t)) return t;
    } catch { /* CORS or no local server: try the next way */ }
  }
  return '';
}

function setStatus(msg, kind = '') { calStatus.textContent = msg; calStatus.dataset.kind = kind; }
function apply() {
  const texts = cals.map((c) => c.text).filter(Boolean);
  setCalendars(holidays.on && holidays.text ? [...texts, holidays.text] : texts, texts.length > 0);
  renderCalList();
}

async function refreshCalendars() {
  let failed = 0;
  await Promise.all(cals.filter((c) => c.url).map(async (c) => {
    const t = await fetchIcs(c.url);
    if (t) { c.text = t; c.at = Date.now(); c.name = nameOf(c, t); c.error = false; } else { failed++; c.error = true; }
  }));
  if (holidays.on && !holidays.text) {
    try {
      const r = await fetch('holidays.ics');
      const t = r.ok ? await r.text() : '';
      holidays.text = isIcs(t) ? t : HOLIDAYS_URL ? await fetchIcs(HOLIDAYS_URL) : '';
    } catch { holidays.text = HOLIDAYS_URL ? await fetchIcs(HOLIDAYS_URL) : ''; }
  }
  saveCals();
  apply();
  if (failed) setStatus('Some calendars could not be refreshed. Google blocks this from a web page: open the planner through serve.py to update them.', 'warn');
  return !failed;
}

// ---------- calendar sheet ----------
function renderCalList() {
  const rows = cals.map((c) => `
    <li><span class="dot${c.text ? '' : ' off'}"></span>
      <span class="cal-name">${esc(nameOf(c))}<small>${c.url ? (c.error && !c.text ? 'Not loaded yet' : c.at ? `Updated ${new Date(c.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'Saved copy') : 'Imported file'}</small></span>
      <button type="button" class="x" data-remove="${c.id}" aria-label="Remove ${esc(nameOf(c))}">×</button></li>`);
  rows.push(`
    <li><span class="dot hol${holidays.on && holidays.text ? '' : ' off'}"></span>
      <span class="cal-name">Ukrainian holidays<small>${holidays.on ? (holidays.text ? 'Shown as day labels' : 'Not loaded') : 'Hidden'}</small></span>
      <button type="button" class="x toggle" data-holidays aria-label="${holidays.on ? 'Hide' : 'Show'} holidays">${holidays.on ? '×' : '+'}</button></li>`);
  calList.innerHTML = rows.join('');
}
function openCal() { calSheet.elements.url.value = ''; renderCalList(); scrim.hidden = false; calSheet.hidden = false; }
function closeCal() { calSheet.hidden = true; scrim.hidden = true; }
$('.cal-btn').addEventListener('click', openCal);
scrim.addEventListener('click', closeCal);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !calSheet.hidden) closeCal(); });
calSheet.querySelector('[data-act="close"]').addEventListener('click', closeCal);
calList.addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-remove]');
  if (rm) { cals = cals.filter((c) => c.id !== rm.dataset.remove); saveCals(); apply(); setStatus('Removed from this browser.'); return; }
  if (e.target.closest('[data-holidays]')) {
    holidays.on = !holidays.on;
    if (holidays.on) store.del(HOLIDAYS_OFF_KEY); else store.set(HOLIDAYS_OFF_KEY, '1');
    if (holidays.on && !holidays.text) await refreshCalendars(); else apply();
  }
});
calSheet.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = calSheet.elements.url.value.trim().replace(/^webcal:/i, 'https:');
  if (!/^https:\/\//i.test(url)) { setStatus('Paste the https address that ends in .ics.', 'warn'); return; }
  if (cals.some((c) => c.url === url)) { setStatus('That calendar is already connected.', 'warn'); return; }
  setStatus('Loading…');
  const text = await fetchIcs(url);
  if (!text) { setStatus('Could not download it. Google blocks this from a web page: open the planner through serve.py, or import an .ics file.', 'warn'); return; }
  const c = { id: newId(), url, name: '', text, at: Date.now() };
  c.name = nameOf(c);
  cals.push(c);
  if (!saveCals()) setStatus('Too big to keep a copy: it will reload from the address each time.', 'warn');
  else setStatus(`Connected: ${c.name}.`, 'ok');
  calSheet.elements.url.value = '';
  apply();
  scrollToFocus(true);
});
const fileIn = calSheet.querySelector('.cal-file');
calSheet.querySelector('[data-act="file"]').addEventListener('click', () => fileIn.click());
fileIn.addEventListener('change', async () => {
  const file = fileIn.files[0];
  fileIn.value = '';
  if (!file) return;
  const text = await file.text();
  if (!isIcs(text)) { setStatus('That file is not a calendar (.ics).', 'warn'); return; }
  const c = { id: newId(), url: '', name: file.name.replace(/\.ics$/i, ''), text, at: Date.now() };
  cals.push(c);
  if (!saveCals()) setStatus('Too big to remember: it will show until you reload.', 'warn');
  else setStatus(`Imported ${nameOf(c)}.`, 'ok');
  apply();
});

// ---------- boot ----------
render();
requestAnimationFrame(() => scrollToFocus(false));
apply(); // saved copies first, then fresh ones
refreshCalendars().then(() => { if (cal.personal) requestAnimationFrame(() => scrollToFocus(false)); });
setInterval(() => { if (cals.some((c) => c.url) && sheet.hidden && calSheet.hidden) refreshCalendars(); }, 5 * 60_000);
setInterval(() => { if (isToday(selected) && sheet.hidden) render(); }, 60_000);
