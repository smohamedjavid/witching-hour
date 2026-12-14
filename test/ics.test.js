import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs, escapeText, foldLine } from '../public/js/lib/ics.js';

const base = {
  title: 'Thin hours for BONK',
  description: 'Quiet, from past data; not advice.\nSecond line',
  zone: 'Europe/Berlin',
  startHour: 2,
  durationHours: 3,
  firstDay: { y: 2026, m: 12, d: 16 },
  now: new Date(Date.UTC(2026, 11, 15, 9, 30, 5)),
  uid: 'abc-berlin@witching-hour',
};

test('a daily repeating event in the visitor zone', () => {
  const s = buildIcs(base);
  const lines = s.split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(lines[lines.length - 2], 'END:VCALENDAR');
  assert.equal(lines[lines.length - 1], '');
  assert.ok(lines.includes('DTSTART;TZID=Europe/Berlin:20261216T020000'));
  assert.ok(lines.includes('DTEND;TZID=Europe/Berlin:20261216T050000'));
  assert.ok(lines.includes('RRULE:FREQ=DAILY'));
  assert.ok(lines.includes('SUMMARY:Thin hours for BONK'));
  assert.ok(lines.includes('DTSTAMP:20261215T093005Z'));
  assert.ok(lines.includes('TRANSP:TRANSPARENT'));
  assert.ok(lines.includes('UID:abc-berlin@witching-hour'));
  assert.ok(s.includes('DESCRIPTION:Quiet\\, from past data\\; not advice.\\nSecond line'));
});

test('a stretch that crosses midnight ends on the next day', () => {
  const s = buildIcs({ ...base, startHour: 23 });
  assert.ok(s.includes('DTSTART;TZID=Europe/Berlin:20261216T230000'));
  assert.ok(s.includes('DTEND;TZID=Europe/Berlin:20261217T020000'));
});

test('UTC is written with a Z and no TZID', () => {
  const s = buildIcs({ ...base, zone: 'UTC' });
  assert.ok(s.includes('DTSTART:20261216T020000Z'));
  assert.ok(!s.includes('TZID'));
});

test('a stretch ending at the year end rolls the date correctly', () => {
  const s = buildIcs({ ...base, firstDay: { y: 2026, m: 12, d: 31 }, startHour: 22, durationHours: 3 });
  assert.ok(s.includes('DTEND;TZID=Europe/Berlin:20270101T010000'));
});

test('text escaping and line folding at 75 octets', () => {
  assert.equal(escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
  const long = 'DESCRIPTION:' + 'x'.repeat(200);
  const folded = foldLine(long);
  for (const part of folded.split('\r\n')) assert.ok(new TextEncoder().encode(part).length <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), long);
  // multi-byte characters are never split
  const unicode = 'SUMMARY:' + 'é'.repeat(80);
  const f2 = foldLine(unicode);
  assert.equal(f2.replace(/\r\n /g, ''), unicode);
  for (const part of f2.split('\r\n')) assert.ok(new TextEncoder().encode(part).length <= 75);
});

test('every line of the file is at most 75 octets and the file ends with CRLF', () => {
  const s = buildIcs({ ...base, description: 'word '.repeat(80) });
  for (const l of s.split('\r\n')) assert.ok(new TextEncoder().encode(l).length <= 75);
  assert.ok(s.endsWith('\r\n'));
});

test('a token name cannot start a new calendar line (lone CR, CRLF, other control characters)', () => {
  const evil = 'X\rBEGIN:VALARM\r\nTRIGGER:-PT1M\nEND:VALARM\u0000\u001b';
  assert.equal(escapeText(evil), 'X\\nBEGIN:VALARM\\nTRIGGER:-PT1M\\nEND:VALARM');
  const ics = buildIcs({ title: evil, description: evil, zone: 'UTC', startHour: 3, durationHours: 3, firstDay: { y: 2026, m: 1, d: 2 }, now: new Date(0), uid: 'a\r\nb@x' });
  const lines = ics.split('\r\n');
  assert.ok(!ics.replace(/\r\n/g, '').includes('\r'));
  assert.ok(!ics.replace(/\r\n/g, '').includes('\n'));
  assert.equal(lines.filter((l) => l.startsWith('BEGIN:VALARM')).length, 0);
});
