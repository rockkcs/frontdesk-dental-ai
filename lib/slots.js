// Demo booking slots, worked out from the clinic's opening hours. No real calendar.
// Every day, time and break is read from the clinic data, so it works for any clinic file.

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_SHORT = { mon: 'monday', tue: 'tuesday', tues: 'tuesday', wed: 'wednesday', thu: 'thursday', thur: 'thursday', thurs: 'thursday', fri: 'friday', sat: 'saturday', sun: 'sunday' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// The clinic's time zone, as hours from UTC. India by default; a clinic file can set clinic.utc_offset_hours.
let TZ = 5.5;
function setTz(data) {
  const v = data && data.clinic && data.clinic.utc_offset_hours;
  TZ = v !== undefined && v !== null && v !== '' && isFinite(Number(v)) ? Number(v) : 5.5;
}
// A Date whose UTC fields show the clinic's local date and time.
function localNow() { return new Date(Date.now() + TZ * 3600 * 1000); }
function dateAfter(days) { const d = localNow(); d.setUTCDate(d.getUTCDate() + days); return d; }
function dayIndex(d) { return (d.getUTCDay() + 6) % 7; } // monday = 0
function dayName(d) { return DAYS[dayIndex(d)]; }
function cap(s) { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); }
function longDate(d) { return `${cap(dayName(d))}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; }
function isoDate(d) { return d.toISOString().slice(0, 10); }

function toMinutes(h, m, ap) {
  h = Number(h); m = Number(m || 0);
  ap = String(ap || '').toLowerCase().replace(/\./g, '');
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return h * 60 + m;
}
function fmtTime(mins) {
  let h = Math.floor(mins / 60);
  const m = mins % 60;
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

// "9:00 am to 8:00 pm" -> [[540, 1200]]
function ranges(text) {
  const out = [];
  const re = /(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\s*(?:to|-|–|till|until)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/gi;
  let m;
  while ((m = re.exec(String(text)))) out.push([toMinutes(m[1], m[2], m[3]), toMinutes(m[4], m[5], m[6])]);
  return out;
}

// What the clinic file says about one day of the week.
function dayInfo(day, data) {
  const E = require('./engine');
  const entries = Object.entries((data && data.hours) || {})
    .map(([k, v]) => ({ label: E.labelOf(k), value: E.asText(v), days: E.daysCovered(k) }))
    .filter((e) => e.days.size && e.days.has(day));
  if (!entries.length) return null;
  const e = entries[0];
  const v = e.value.toLowerCase();
  const r = ranges(e.value);
  return { label: e.label, value: e.value, ranges: r, closed: /\bclosed\b/.test(v) && !r.length, emergencyOnly: /emergenc/.test(v) };
}

// Breaks (like a lunch break) to keep slots out of.
function breaks(data) {
  const E = require('./engine');
  return Object.entries((data && data.hours) || {})
    .filter(([k]) => /lunch|break/i.test(k) && !E.daysCovered(k).size)
    .flatMap(([, v]) => ranges(E.asText(v)));
}

// Which day the patient asked for: days from today, or null.
function askedDayOffset(text) {
  const s = String(text).toLowerCase();
  if (/\bday after tomorrow\b/.test(s)) return 2;
  if (/\b(today|tonight)\b/.test(s)) return 0;
  if (/\btomorrow\b/.test(s)) return 1;
  const m = s.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/);
  if (!m) return null;
  const want = DAYS.indexOf(DAY_SHORT[m[1]] || m[1]);
  return (want - dayIndex(localNow()) + 7) % 7;
}

// Which time or part of the day the patient asked for.
function askedTime(text) {
  const s = String(text).toLowerCase();
  let mins = null;
  const tm = s.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/) || s.match(/\b(\d{1,2})[:.](\d{2})\b/) || s.match(/\bat\s+(\d{1,2})\b/) || s.match(/\b(\d{1,2})\s*o'?clock\b/) || s.match(/(\d{1,2})\s*(?:बजे|గంటలకు|గంటలు)/);
  if (tm) {
    const h = Number(tm[1]);
    let ap = tm[3];
    if (!ap) ap = h >= 13 ? '' : h >= 8 && h <= 11 ? 'am' : 'pm'; // "at 6" means 6 pm at a clinic
    if (h <= 24) mins = toMinutes(h, tm[2], ap);
  }
  const p = s.match(/\b(morning|afternoon|evening|night)\b/);
  return { mins, part: p ? p[1] : null };
}

const WINDOWS = { morning: [0, 720], afternoon: [720, 1020], evening: [1020, 1440], night: [1140, 1440] };

// Up to 3 start times on one day, as minutes after midnight.
function slotsOn(d, info, data, want, isToday) {
  if (!info || info.closed || info.emergencyOnly || !info.ranges.length) return [];
  const brk = breaks(data);
  const now = localNow();
  const earliest = isToday ? now.getUTCHours() * 60 + now.getUTCMinutes() + 60 : -1;
  let c = [];
  for (const [a, b] of info.ranges) for (let t = a; t <= b - 60; t += 30) c.push(t);
  c = c.filter((t) => t >= earliest && !brk.some(([x, y]) => t < y && t + 30 > x));
  if (!c.length) return [];
  if (want.mins != null) {
    return c.slice().sort((x, y) => Math.abs(x - want.mins) - Math.abs(y - want.mins) || x - y).slice(0, 3).sort((x, y) => x - y);
  }
  if (want.part && WINDOWS[want.part]) {
    const [lo, hi] = WINDOWS[want.part];
    const inside = c.filter((t) => t >= lo && t < hi);
    if (inside.length) {
      const hourly = inside.filter((t) => t % 60 === 0);
      return (hourly.length >= 3 ? hourly : inside).slice(0, 3);
    }
  }
  // No time asked: one in the morning side, one in the middle, one later in the day.
  const pool = c.filter((t) => t % 60 === 0).length >= 3 ? c.filter((t) => t % 60 === 0) : c;
  if (pool.length <= 3) return pool;
  const idx = [Math.min(1, pool.length - 1), Math.floor(pool.length / 2), pool.length - 2];
  return [...new Set(idx)].map((i) => pool[i]).sort((x, y) => x - y);
}

// The slots to offer for a message like "book me tomorrow evening".
// If that day is closed, emergencies only, or full, the next open day is offered instead.
function offerSlots(text, data) {
  const off = askedDayOffset(text);
  const want = askedTime(text);
  const tries = off == null ? [0, 1, 2, 3, 4, 5, 6, 7] : [off, ...[1, 2, 3, 4, 5, 6, 7].map((k) => off + k)];
  for (const o of tries) {
    const d = dateAfter(o);
    const info = dayInfo(dayName(d), data);
    const times = slotsOn(d, info, data, want, o === 0);
    if (times.length) {
      return {
        date: isoDate(d),
        label: longDate(d),
        slots: times.map((t) => ({ time: fmtTime(t), mins: t })),
        moved: off != null && o !== off,
        asked: off != null ? { label: longDate(dateAfter(off)), info: dayInfo(dayName(dateAfter(off)), data) } : null
      };
    }
  }
  return null;
}

// Which of the offered slots the patient picked: 0, 1, 2, or -1.
function pickSlot(raw, slots) {
  if (!slots || !slots.length) return -1;
  const s = String(raw).toLowerCase().trim();
  let m = s.match(/^\s*(?:option|slot|number|no\.?|#)?\s*([1-9])\s*[.)]?\s*(?:please|pls)?\s*$/) || s.match(/\b(?:option|slot|number|no\.?)\s*([1-9])\b/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= slots.length) return Number(m[1]) - 1;
  if (/\b(first|1st)\b/.test(s)) return 0;
  if (/\b(second|2nd)\b/.test(s) && slots.length > 1) return 1;
  if (/\b(third|3rd)\b/.test(s) && slots.length > 2) return 2;
  if (/\b(last one|the last|last slot|last option)\b/.test(s)) return slots.length - 1;
  const t = askedTime(s).mins;
  if (t != null) {
    const i = slots.findIndex((x) => x.mins === t);
    if (i >= 0) return i;
  }
  // a bare hour like "6" or "6 please"
  m = s.match(/^\s*(\d{1,2})\s*(?:please|pls)?\s*$/);
  if (m) {
    const h = Number(m[1]);
    const i = slots.findIndex((x) => Math.floor(x.mins / 60) % 12 === h % 12 && x.mins % 60 === 0);
    if (i >= 0) return i;
  }
  return -1;
}

function getTz() { return TZ; }

module.exports = { setTz, getTz, localNow, dateAfter, dayName, longDate, offerSlots, pickSlot, askedDayOffset, askedTime, fmtTime, ranges, dayInfo };
