import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { stopMap, priceAtStart, pickStopDefault, MEANINGFUL_HITS } from '../public/js/lib/stops.js';
import { MONDAY } from './helpers.js';

const H = 3600;
const mk = (rows, hours) => buildObservations(rows.map(([i, ...r]) => [MONDAY + i * H, ...r]), 'UTC', MONDAY + hours * H + 10);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('stop hit counting and how far below the stop the crossing candle closed', () => {
  const obs = mk(
    [
      [0, 100, 101, 95, 98, 10],
      [1, 98, 99, 89, 91, 10],
      [2, 91, 92, 80, 85, 10],
      [3, 85, 86, 84, 85, 10],
    ],
    4,
  );
  const m = stopMap(obs, 0.1, 2);
  assert.equal(m.all.n, 3); // entries at hours 0, 1, 2 have a full 2-hour window
  assert.equal(m.all.hits, 3);
  // Entry 0: level 90, crossing candle (hour 1) closed at 91, above the level: 0 below.
  // Entry 1: level 88.2, crossing candle (hour 2) closed at 85: 3.2 / 88.2 below.
  // Entry 2: level 81.9, crossing candle (hour 2) closed at 85: above the level, 0 below.
  near(m.all.worstBelow, 3.2 / 88.2);
  near(m.all.medianBelow, 0);
  assert.equal(m.cells[1].n, 1); // Monday 01:00 slot
  assert.equal(m.cells[1].hits, 1);
  near(m.cells[1].medianBelow, 3.2 / 88.2);
  assert.equal(m.cells[1].gapped, 0);
});

test('a deeper stop is hit less often, and the window length matters', () => {
  const obs = mk(
    [
      [0, 100, 101, 95, 98, 10],
      [1, 98, 99, 89, 91, 10],
      [2, 91, 92, 80, 85, 10],
      [3, 85, 86, 84, 85, 10],
    ],
    4,
  );
  assert.equal(stopMap(obs, 0.2, 2).all.hits, 0);
  // Entry 0 with a 3-hour window and a 20% stop reaches hour 2 (low 80 is exactly the level 80): hit.
  const m3 = stopMap(obs, 0.2, 3);
  assert.equal(m3.all.n, 2);
  assert.equal(m3.cells[0].hits, 1);
});

test('a candle that opens below the stop is a gap, counted separately', () => {
  const obs = mk(
    [
      [0, 100, 100, 99, 100, 10],
      [1, 85, 86, 80, 82, 10],
      [2, 82, 83, 81, 82, 10],
    ],
    3,
  );
  const m = stopMap(obs, 0.1, 2);
  assert.equal(m.cells[0].hits, 1);
  assert.equal(m.cells[0].gapped, 1);
  near(m.cells[0].medianBelow, (90 - 82) / 90);
});

test('an hour without trades uses the last close as the entry price, up to 24 hours back', () => {
  const obs = mk([[0, 100, 100, 100, 100, 10], [5, 70, 70, 70, 70, 10]], 6);
  assert.equal(priceAtStart(obs, 2), 100);
  assert.equal(priceAtStart(obs, 5), 70);
  const far = mk([[0, 100, 100, 100, 100, 10], [30, 70, 70, 70, 70, 10]], 31);
  assert.ok(Number.isNaN(priceAtStart(far, 26)));
  assert.equal(priceAtStart(far, 24), 100);
});

test('hits are counted once per entry even when many candles cross', () => {
  const obs = mk([[0, 100, 100, 100, 100, 1], [1, 80, 80, 70, 70, 1], [2, 70, 70, 60, 60, 1], [3, 60, 60, 50, 50, 1]], 4);
  const m = stopMap(obs, 0.1, 3);
  assert.equal(m.cells[0].hits, 1);
  assert.equal(m.cells[0].n, 1);
});

test('first view of the stop map: the tightest setting that was hit often enough', () => {
  // 30 days of hourly candles. Every 12th hour drops 8% for a while and recovers, so a 5% stop is hit often and a 10% one never.
  const rows = [];
  for (let i = 0; i < 720; i++) {
    const dip = i % 12 === 6;
    rows.push([MONDAY + i * H, 100, 100, dip ? 92 : 100, 100, 10]);
  }
  const obs = buildObservations(rows, 'UTC', MONDAY + 720 * H + 10);
  const pick = pickStopDefault(obs);
  assert.equal(pick.stop, 0.05);
  assert.equal(pick.hold, 4); // the shortest hold already reaches the minimum
  assert.ok(pick.hits >= MEANINGFUL_HITS && pick.enough);
});

test('first view of the stop map: a pool that never reaches a stop falls back to the tightest, longest setting and says there is not enough', () => {
  const rows = Array.from({ length: 400 }, (_, i) => [MONDAY + i * H, 100, 100.5, 99.5, 100, 10]);
  const obs = buildObservations(rows, 'UTC', MONDAY + 400 * H + 10);
  const pick = pickStopDefault(obs);
  assert.deepEqual([pick.stop, pick.hold, pick.enough, pick.hits], [0.05, 24, false, 0]);
});
