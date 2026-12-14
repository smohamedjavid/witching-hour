import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations, cellStats, hourOfDayStats, silentShare } from '../public/js/lib/hourweek.js';
import { synth, MONDAY } from './helpers.js';

test('missing hours become zero volume and no range or wick', () => {
  const t = MONDAY;
  const candles = [
    [t, 1, 1.1, 0.9, 1, 100],
    [t + 2 * 3600, 1, 1.2, 1, 1.1, 50], // hour 1 missing
    [t + 3 * 3600, 1, 1, 1, 1, 10],
  ];
  const obs = buildObservations(candles, 'UTC', t + 10 * 3600 + 5);
  // coverage ends at the last candle only if the pool went quiet; here the clock ran on, so it extends to the last complete hour
  assert.equal(obs.t0, t);
  assert.equal(obs.vol[1], 0);
  assert.ok(Number.isNaN(obs.range[1]));
  assert.ok(Number.isNaN(obs.wick[1]));
  assert.ok(Math.abs(obs.range[0] - (1.1 / 0.9 - 1)) < 1e-12);
  assert.ok(Math.abs(obs.wick[0] - 0.1) < 1e-12); // 1 - low/open = 1 - 0.9/1
  assert.equal(obs.range[3], 0);
  assert.equal(obs.n, 10); // hours 0..9 are complete at t+10h+5s
  assert.equal(obs.tradedHours, 3);
});

test('the hour in progress is dropped', () => {
  const t = MONDAY;
  const obs = buildObservations([[t, 1, 1, 1, 1, 5], [t + 3600, 1, 2, 1, 2, 99]], 'UTC', t + 3600 + 600);
  assert.equal(obs.n, 1);
  assert.equal(obs.vol[0], 5);
});

test('a pool that stopped trading ends where it stopped and is flagged stale', () => {
  const t = MONDAY;
  const obs = buildObservations([[t, 1, 1, 1, 1, 5], [t + 3600, 1, 1, 1, 1, 5]], 'UTC', t + 30 * 86400);
  assert.ok(obs.stale);
  assert.equal(obs.n, 2);
});

test('bad rows are skipped and duplicates counted once', () => {
  const t = MONDAY;
  const obs = buildObservations([[t, 1, 1, 1, 1, 5], [t, 1, 1, 1, 1, 9], [t + 3600, 'x', 1, 1, 1, 5], [t + 7200, 0, 1, 0, 1, 5]], 'UTC', t + 5 * 3600);
  assert.equal(obs.tradedHours, 1);
  assert.equal(obs.vol[0], 5);
});

test('cell counts: n counts hours with values, nTotal counts all hours in the cell', () => {
  const { rows, now } = synth(5, ({ utcHour }) => (utcHour === 3 ? null : { v: 10, range: 0.1, wick: 0.05 }));
  const obs = buildObservations(rows, 'UTC', now);
  assert.equal(obs.weeksFull, 5);
  const vol = cellStats(obs, 'volume');
  const rng = cellStats(obs, 'range');
  assert.equal(vol[3].n, 5);
  assert.equal(vol[3].nTotal, 5);
  assert.equal(vol[3].median, 0); // five silent hours: typical volume is zero
  assert.equal(rng[3].n, 0);
  assert.ok(Number.isNaN(rng[3].median));
  assert.equal(rng[4].n, 5);
  assert.ok(Math.abs(rng[4].median - 0.1) < 1e-9);
  assert.ok(Math.abs(silentShare(obs) - 1 / 24) < 0.01);
});

test('a cell with fewer than 3 values shows no median', () => {
  const { rows, now } = synth(2, () => ({ v: 1, range: 0.1, wick: 0.1 }));
  const obs = buildObservations(rows, 'UTC', now);
  assert.ok(cellStats(obs, 'volume').every((c) => Number.isNaN(c.median)));
});

test('time zone changes which hours pool together', () => {
  const { rows, now } = synth(6, ({ utcHour }) => ({ v: utcHour === 0 ? 1000 : 10, range: 0.1, wick: 0.1 }));
  const utc = cellStats(buildObservations(rows, 'UTC', now), 'volume');
  assert.equal(utc[0].median, 1000); // Monday 00:00 UTC
  const tokyo = cellStats(buildObservations(rows, 'Asia/Tokyo', now), 'volume');
  assert.equal(tokyo[9].median, 1000); // 00:00 UTC is 09:00 in Tokyo
  assert.equal(tokyo[0].median, 10);
});

test('daylight saving: a fixed UTC hour moves one local hour after the change, so the median pools both', () => {
  // 12 weeks from Monday 2026-02-16 crosses the US change on 2026-03-08.
  const start = Date.UTC(2026, 1, 16) / 1000;
  const { rows, now } = synth(12, ({ utcHour }) => ({ v: utcHour === 14 ? 1000 : 10, range: 0.1, wick: 0.1 }), 3, start);
  const ny = buildObservations(rows, 'America/New_York', now);
  const cells = cellStats(ny, 'volume');
  // 14:00 UTC is 09:00 EST before the change (3 weeks) and 10:00 EDT after (9 weeks).
  // Monday 09:00 local sits at 14:00 UTC in 3 winter weeks and 13:00 UTC in 9 summer weeks: median is the quiet value.
  assert.equal(cells[9].nTotal, 12);
  assert.equal(cells[9].median, 10);
  // Monday 10:00 local is the loud hour in 9 of 12 weeks.
  assert.equal(cells[10].median, 1000);
});

test('hour of day pools weekdays and weekends separately', () => {
  const { rows, now } = synth(6, ({ utcHour, dow }) => ({ v: dow >= 5 ? 1 : 100, range: 0.1, wick: 0.1 }));
  const obs = buildObservations(rows, 'UTC', now);
  assert.equal(hourOfDayStats(obs, 'weekday')[5].volume, 100);
  assert.equal(hourOfDayStats(obs, 'weekend')[5].volume, 1);
  assert.equal(hourOfDayStats(obs, 'weekday')[5].nTotal, 30);
});
