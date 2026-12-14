import test from 'node:test';
import assert from 'node:assert/strict';
import { localParts, slotOf, weekKeyOf, isValidZone, offsetMinutes, hourLabel } from '../public/js/lib/time.js';

const ts = (iso) => Date.parse(iso) / 1000;

test('UTC slot: Monday 00:00 is 0, Sunday 23:00 is 167', () => {
  assert.equal(slotOf(ts('2026-01-05T00:00:00Z'), 'UTC'), 0);
  assert.equal(slotOf(ts('2026-01-11T23:00:00Z'), 'UTC'), 167);
  assert.equal(slotOf(ts('2026-01-07T13:30:00Z'), 'UTC'), 2 * 24 + 13);
});

test('a zone east of UTC moves the weekday across midnight', () => {
  // Sunday 22:00 UTC is Monday 07:00 in Tokyo.
  assert.equal(slotOf(ts('2026-01-04T22:00:00Z'), 'Asia/Tokyo'), 7);
  assert.equal(slotOf(ts('2026-01-04T22:00:00Z'), 'UTC'), 6 * 24 + 22);
  // Monday 01:00 UTC is Sunday 20:00 in New York (winter, UTC-5).
  assert.equal(slotOf(ts('2026-01-05T01:00:00Z'), 'America/New_York'), 6 * 24 + 20);
});

test('half-hour zones keep the hour', () => {
  // India is UTC+5:30: 00:00 UTC Monday is 05:30 Monday.
  assert.equal(localParts(ts('2026-01-05T00:00:00Z'), 'Asia/Kolkata').hour, 5);
  assert.equal(offsetMinutes(ts('2026-01-05T00:00:00Z'), 'Asia/Kolkata'), 330);
});

test('spring forward: New York skips local hour 02:00 on 2026-03-08', () => {
  const hours = [];
  for (let h = 4; h <= 9; h++) hours.push(localParts(ts('2026-03-08T00:00:00Z') + h * 3600, 'America/New_York').hour);
  // 04:00Z=23:00 Sat, 05Z=00, 06Z=01, 07Z=03 (02 skipped), 08Z=04, 09Z=05
  assert.deepEqual(hours, [23, 0, 1, 3, 4, 5]);
  assert.equal(slotOf(ts('2026-03-08T07:00:00Z'), 'America/New_York'), 6 * 24 + 3); // Sunday 03:00
});

test('fall back: local hour 01:00 happens twice on 2026-11-01 and both land in the same slot', () => {
  const a = localParts(ts('2026-11-01T05:00:00Z'), 'America/New_York');
  const b = localParts(ts('2026-11-01T06:00:00Z'), 'America/New_York');
  assert.equal(a.hour, 1);
  assert.equal(b.hour, 1);
  assert.equal(slotOf(ts('2026-11-01T05:00:00Z'), 'America/New_York'), 6 * 24 + 1);
  assert.equal(slotOf(ts('2026-11-01T06:00:00Z'), 'America/New_York'), 6 * 24 + 1);
});

test('the same instant is a different hour of week after the clocks change', () => {
  // 12:00 UTC is 07:00 in New York in January and 08:00 in July.
  assert.equal(localParts(ts('2026-01-14T12:00:00Z'), 'America/New_York').hour, 7);
  assert.equal(localParts(ts('2026-07-15T12:00:00Z'), 'America/New_York').hour, 8);
});

test('week key: Sunday night and Monday morning are different weeks, and DST weeks stay whole', () => {
  const k1 = weekKeyOf(ts('2026-03-08T12:00:00Z'), 'America/New_York'); // Sunday
  const k2 = weekKeyOf(ts('2026-03-09T12:00:00Z'), 'America/New_York'); // Monday
  assert.equal(k2 - k1, 7);
  assert.equal(weekKeyOf(ts('2026-03-02T05:00:00Z'), 'America/New_York'), k1); // Monday 00:00 EST belongs to the same week as Sunday after
});

test('zone validation and labels', () => {
  assert.ok(isValidZone('Europe/Berlin'));
  assert.ok(!isValidZone('Mars/Olympus'));
  assert.ok(!isValidZone(''));
  assert.equal(hourLabel(4), '04:00');
  assert.equal(hourLabel(24), '00:00');
});
