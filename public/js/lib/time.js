// Time zone helpers. Everything here is pure: no DOM, no globals except Intl.
// Weekday numbers run Monday = 0 to Sunday = 6. Hours are local wall-clock hours 0..23.

const formatters = new Map();

export function isValidZone(zone) {
  if (typeof zone !== 'string' || !zone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function formatterFor(zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    formatters.set(zone, f);
  }
  return f;
}

const DOW = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** Local calendar parts of a unix timestamp (seconds) in an IANA zone. */
export function localParts(tsSec, zone) {
  const parts = formatterFor(zone).formatToParts(new Date(tsSec * 1000));
  const o = {};
  for (const p of parts) o[p.type] = p.value;
  const y = +o.year;
  const m = +o.month;
  const d = +o.day;
  return {
    y,
    m,
    d,
    hour: +o.hour % 24,
    minute: +o.minute,
    dow: DOW[o.weekday],
    // Days since 1970-01-01 of the local calendar date.
    dayNum: Math.round(Date.UTC(y, m - 1, d) / 86400000),
  };
}

/** Hour-of-week slot 0..167: Monday 00:00 = 0, Sunday 23:00 = 167, in the given zone. */
export function slotOf(tsSec, zone) {
  const p = localParts(tsSec, zone);
  return p.dow * 24 + p.hour;
}

/** Identifies the local calendar week (Monday start) by the day number of its Monday. */
export function weekKeyOf(tsSec, zone) {
  const p = localParts(tsSec, zone);
  return p.dayNum - p.dow;
}

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function hourLabel(h) {
  return pad2(((h % 24) + 24) % 24) + ':00';
}

/** Offset of a zone from UTC in minutes at a given instant (positive east of Greenwich). */
export function offsetMinutes(tsSec, zone) {
  const p = localParts(tsSec, zone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hour, p.minute) / 60000;
  return Math.round(asUtc - Math.floor(tsSec / 60));
}

// Some browsers still report the old names for a few zones. Show the current name; both work in Intl.
const CURRENT_ZONE_NAME = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'Pacific/Truk': 'Pacific/Chuuk',
};

export function canonicalZone(zone) {
  const z = CURRENT_ZONE_NAME[zone] || zone;
  return z !== zone && isValidZone(z) ? z : zone;
}
