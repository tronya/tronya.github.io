// Minimal iCalendar (.ics) reader for the planner: VEVENTs with time zones, all-day
// events, RRULE (DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, COUNT, UNTIL, BYDAY,
// BYMONTHDAY), EXDATE and moved instances (RECURRENCE-ID). Enough for a Google
// Calendar export; not a full RFC 5545 implementation.

const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function unescape(v) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}
function parseLine(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const [name, ...params] = line.slice(0, i).split(';');
  const p = {};
  for (const kv of params) { const [k, v] = kv.split('='); p[k.toUpperCase()] = (v || '').replace(/^"|"$/g, ''); }
  return { name: name.toUpperCase(), params: p, value: line.slice(i + 1) };
}

// Offset (ms) of a time zone at a UTC instant.
const fmtCache = new Map();
function tzOffset(t, tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
}
// Wall time {y,mo,d,h,mi,s} in zone tz ('' = browser local, 'UTC') → Date.
function wallToDate(w, tz) {
  if (tz === 'UTC') return new Date(Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s));
  if (tz) {
    try {
      const guess = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
      let t = guess - tzOffset(guess, tz);
      const o2 = tzOffset(t, tz);
      t = guess - o2;
      return new Date(t);
    } catch { /* unknown zone name: fall back to local */ }
  }
  return new Date(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
}

function parseDate(prop) {
  const v = prop.value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const allDay = prop.params.VALUE === 'DATE' || !m[4];
  const w = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
  const tz = allDay ? '' : m[7] ? 'UTC' : prop.params.TZID || '';
  return { w, tz, allDay };
}

function parseDuration(v) {
  const m = v.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const ms = ((+m[2] || 0) * 7 * 86400 + (+m[3] || 0) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

// Plain calendar-date helpers on {y, mo, d} (no time zones involved).
const dayNum = (w) => Math.floor(Date.UTC(w.y, w.mo - 1, w.d) / 86400000);
const fromDayNum = (n) => { const d = new Date(n * 86400000); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() }; };
const weekday = (n) => (n + 4) % 7; // 1970-01-01 was a Thursday
const daysInMonth = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();

function parseRule(v) {
  const r = Object.fromEntries(v.split(';').map((kv) => kv.split('=')));
  return {
    freq: r.FREQ, interval: Math.max(1, +r.INTERVAL || 1), count: r.COUNT ? +r.COUNT : Infinity,
    until: r.UNTIL ? parseDate({ value: r.UNTIL, params: {} }) : null,
    byday: r.BYDAY ? r.BYDAY.split(',').map((s) => { const m = s.match(/^([+-]?\d+)?(\w\w)$/); return { n: m[1] ? +m[1] : 0, wd: WD[m[2]] }; }) : null,
    bymonthday: r.BYMONTHDAY ? r.BYMONTHDAY.split(',').map(Number) : null,
    bymonth: r.BYMONTH ? r.BYMONTH.split(',').map(Number) : null,
  };
}

// Does calendar day n match the rule, given the series start day s?
function matches(rule, n, s, start) {
  const c = fromDayNum(n);
  if (rule.bymonth && !rule.bymonth.includes(c.mo)) return false;
  switch (rule.freq) {
    case 'DAILY':
      return (n - s) % rule.interval === 0 && (!rule.byday || rule.byday.some((b) => b.wd === weekday(n)));
    case 'WEEKLY': {
      const wk = (x) => Math.floor((x - ((weekday(x) + 6) % 7)) / 7); // Monday-based week index
      if ((wk(n) - wk(s)) % rule.interval !== 0) return false;
      return rule.byday ? rule.byday.some((b) => b.wd === weekday(n)) : weekday(n) === weekday(s);
    }
    case 'MONTHLY':
    case 'YEARLY': {
      const months = (c.y - start.y) * 12 + (c.mo - start.mo);
      if (rule.freq === 'MONTHLY' && months % rule.interval !== 0) return false;
      if (rule.freq === 'YEARLY' && ((c.y - start.y) % rule.interval !== 0 || (!rule.bymonth && c.mo !== start.mo))) return false;
      if (rule.bymonthday) {
        const dim = daysInMonth(c.y, c.mo);
        return rule.bymonthday.some((d) => (d > 0 ? d : dim + d + 1) === c.d);
      }
      if (rule.byday) {
        const dim = daysInMonth(c.y, c.mo);
        return rule.byday.some((b) => {
          if (b.wd !== weekday(n)) return false;
          if (!b.n) return true;
          const ord = Math.ceil(c.d / 7), back = -Math.ceil((dim - c.d + 1) / 7);
          return b.n === ord || b.n === back;
        });
      }
      return c.d === start.d;
    }
    default:
      return n === s;
  }
}

/**
 * Parses .ics text and returns occurrences that touch [from, to) as
 * { uid, title, location, start: Date, end: Date, allDay }.
 */
export function readIcs(text, from, to) {
  const lines = unfold(text);
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur?.start) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'SUMMARY') cur.title = unescape(p.value);
    else if (p.name === 'LOCATION') cur.location = unescape(p.value);
    else if (p.name === 'UID') cur.uid = p.value;
    else if (p.name === 'STATUS') cur.status = p.value.toUpperCase();
    else if (p.name === 'DTSTART') cur.start = parseDate(p);
    else if (p.name === 'DTEND') cur.end = parseDate(p);
    else if (p.name === 'DURATION') cur.duration = parseDuration(p.value);
    else if (p.name === 'RRULE') cur.rrule = parseRule(p.value);
    else if (p.name === 'RECURRENCE-ID') cur.recurrenceId = parseDate(p);
    else if (p.name === 'EXDATE') for (const v of p.value.split(',')) { const d = parseDate({ value: v, params: p.params }); if (d) cur.exdates.push(d); }
  }

  const toDate = (pd) => wallToDate(pd.w, pd.tz);
  // Moved or cancelled instances of a series, keyed by uid + original start instant.
  const overridden = new Set(events.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${+toDate(e.recurrenceId)}`));
  const out = [];
  const lo = +from, hi = +to;

  for (const e of events) {
    if (e.status === 'CANCELLED' && !e.recurrenceId) continue;
    const s0 = toDate(e.start);
    const len = e.end ? +toDate(e.end) - +s0 : e.duration || (e.start.allDay ? 86400000 : 0);
    const push = (start) => {
      const end = new Date(+start + Math.max(len, 0));
      if (+end <= lo || +start >= hi) return;
      if (e.status === 'CANCELLED') return;
      out.push({ uid: e.uid || '', title: e.title || '(no title)', location: e.location || '', start, end, allDay: e.start.allDay });
    };
    if (!e.rrule || e.recurrenceId) { push(s0); continue; }

    const ex = new Set(e.exdates.map((d) => +toDate(d)));
    const sDay = dayNum(e.start.w);
    const until = e.rrule.until ? +toDate(e.rrule.until) : Infinity;
    const lastDay = Math.floor((hi + 2 * 86400000) / 86400000);
    let count = 0;
    for (let n = sDay; n <= lastDay && count < e.rrule.count; n++) {
      if (!matches(e.rrule, n, sDay, e.start.w)) continue;
      const start = wallToDate({ ...fromDayNum(n), h: e.start.w.h, mi: e.start.w.mi, s: e.start.w.s }, e.start.tz);
      if (+start > until) break;
      count++;
      if (ex.has(+start) || overridden.has(`${e.uid}|${+start}`)) continue;
      if (+start + len > lo) push(start);
    }
  }
  return out;
}
