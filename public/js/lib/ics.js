// Builds an .ics calendar file: one repeating daily event for the pool's quietest stretch.
// The event is written in the visitor's own time zone (TZID), so the phone shows it at the right clock time every day,
// including after clocks change.

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function escapeText(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|[\r\n]/g, '\\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/** Fold a content line at 75 octets, continuing lines with CRLF + one space (RFC 5545 section 3.1). */
export function foldLine(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > limit) {
      parts.push(cur);
      cur = '';
      bytes = 0;
      limit = 74; // the leading space of a continuation line counts too
    }
    cur += ch;
    bytes += b;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

function stamp(d) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
}

/**
 * opts: {
 *   title, description, zone,
 *   startHour (0..23), durationHours,
 *   firstDay: { y, m, d } the local calendar date of the first occurrence,
 *   now: Date used for DTSTAMP, uid: string
 * }
 */
export function buildIcs(opts) {
  const { title, description, zone, startHour, durationHours, firstDay, now, uid } = opts;
  // Local wall-clock times are written as plain numbers; date arithmetic is done on a UTC calendar so it cannot shift.
  const start = new Date(Date.UTC(firstDay.y, firstDay.m - 1, firstDay.d, startHour, 0, 0));
  const end = new Date(start.getTime() + durationHours * 3600 * 1000);
  const utc = zone === 'UTC';
  const dt = (d) => stamp(d) + (utc ? 'Z' : '');
  const prop = (name) => (utc ? name : `${name};TZID=${zone}`);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Witching Hour//Thin hours//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escapeText(title),
    'BEGIN:VEVENT',
    'UID:' + escapeText(uid),
    'DTSTAMP:' + stamp(now) + 'Z',
    `${prop('DTSTART')}:${dt(start)}`,
    `${prop('DTEND')}:${dt(end)}`,
    'RRULE:FREQ=DAILY',
    'SUMMARY:' + escapeText(title),
    'DESCRIPTION:' + escapeText(description),
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
