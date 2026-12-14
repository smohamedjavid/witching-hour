import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { overnightMoves } from '../public/js/lib/overnight.js';
import { MONDAY } from './helpers.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

// Price steps at the first hour after bedtime (23:00 UTC). multipliers[d] applies to night d.
function nights(mults, days = 6) {
  const rows = [];
  let level = 100;
  for (let i = 0; i < days * 24; i++) {
    const day = Math.floor(i / 24);
    const h = i % 24;
    // After 23:00 of day d, the level moves by mults[d]; the new level applies from hour 24d+24.
    const o = level;
    let c = level;
    if (h === 23 && day < mults.length) {
      c = level * (1 + mults[day]);
    }
    rows.push([MONDAY + i * 3600, o, Math.max(o, c), Math.min(o, c), c, 10]);
    level = c;
  }
  return rows;
}

test('overnight moves: median, worst, share of nights down more than 10 percent', () => {
  const m = [-0.2, 0.05, -0.12, 0.01, 0.03];
  const obs = buildObservations(nights(m), 'UTC', MONDAY + 6 * 24 * 3600 + 10);
  const r = overnightMoves(obs, 23, 7);
  assert.equal(r.nights, 5);
  near(r.median, 0.01);
  near(r.worst, -0.2);
  near(r.best, 0.05);
  assert.equal(r.downCount, 2);
  near(r.shareDown10, 0.4);
  assert.equal(r.worstStart, MONDAY + 23 * 3600);
  near(r.medianDip, -0.0, 1); // sanity: dip is never above the move
  for (let i = 0; i < r.moves.length; i++) assert.ok(r.moves[i] <= 0.05 + 1e-12);
});

test('exactly -10 percent is not "down more than 10 percent"', () => {
  const obs = buildObservations(nights([-0.1, 0.0, 0.0, 0.0, 0.0]), 'UTC', MONDAY + 6 * 24 * 3600 + 10);
  const r = overnightMoves(obs, 23, 7);
  assert.equal(r.downCount, 0);
});

test('bed time equal to wake time gives no answer', () => {
  const obs = buildObservations(nights([0, 0, 0, 0, 0]), 'UTC', MONDAY + 6 * 24 * 3600 + 10);
  assert.equal(overnightMoves(obs, 7, 7), null);
});

test('a night that has not ended in the data is not counted', () => {
  const rows = nights([0.1, 0.1], 2);
  const obs = buildObservations(rows, 'UTC', MONDAY + 2 * 24 * 3600 + 10);
  // Two days of data: the night from day 0 23:00 to day 1 07:00 is complete; the one from day 1 23:00 has no morning yet.
  assert.equal(overnightMoves(obs, 23, 7).nights, 1);
});

test('time zone shifts which UTC hours are the night', () => {
  const m = [-0.3, 0, 0, 0, 0];
  const obs = buildObservations(nights(m), 'Asia/Tokyo', MONDAY + 6 * 24 * 3600 + 10);
  // 23:00 UTC is 08:00 in Tokyo: bed at 08:00 local, wake at 16:00 local covers that drop.
  const r = overnightMoves(obs, 8, 16);
  near(r.worst, -0.3);
});
