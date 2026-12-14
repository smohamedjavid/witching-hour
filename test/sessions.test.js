import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { sessionShares, sessionOfUtcHour } from '../public/js/lib/sessions.js';
import { MONDAY } from './helpers.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

// 10 days of hourly candles. volume: Asia 100, Europe 200, US 100 per hour. Price flat unless `fall(hourOfDay, i)` says otherwise.
function build(fall = () => 0) {
  const rows = [];
  for (let i = 0; i < 240; i++) {
    const h = i % 24;
    const v = h < 8 ? 100 : h < 16 ? 200 : 100;
    const f = fall(h, i);
    rows.push([MONDAY + i * 3600, 1, 1, 1 - f, 1 - f, v]);
  }
  return buildObservations(rows, 'UTC', MONDAY + 240 * 3600 + 10);
}

test('session boundaries are eight-hour thirds of the UTC day', () => {
  assert.equal(sessionOfUtcHour(0), 0);
  assert.equal(sessionOfUtcHour(7), 0);
  assert.equal(sessionOfUtcHour(8), 1);
  assert.equal(sessionOfUtcHour(15), 1);
  assert.equal(sessionOfUtcHour(16), 2);
  assert.equal(sessionOfUtcHour(23), 2);
});

test('volume shares add to one and follow the hours', () => {
  const r = sessionShares(build());
  near(r.rows[0].volumeShare, 0.25);
  near(r.rows[1].volumeShare, 0.5);
  near(r.rows[2].volumeShare, 0.25);
  near(r.rows.reduce((a, x) => a + x.volumeShare, 0), 1);
  assert.equal(r.rows[0].hours, 80);
});

test('the largest falls are counted by the session they happened in', () => {
  // 12 big falls, all in the US session; every other hour is flat.
  let n = 0;
  const obs = build((h) => (h >= 16 && h < 18 && n++ < 12 ? 0.2 : 0));
  const r = sessionShares(obs);
  assert.equal(r.falls, 12); // 5% of 240 traded hours = 12
  assert.equal(r.rows[2].falls, 12);
  near(r.rows[2].fallShare, 1);
  near(r.rows[0].fallShare, 0);
});

test('falls spread over sessions are shared out', () => {
  let n = 0;
  const obs = build((h) => ([3, 12, 20].includes(h) && n++ < 12 ? 0.1 : 0));
  const r = sessionShares(obs);
  assert.equal(r.falls, 12);
  assert.equal(r.rows[0].falls + r.rows[1].falls + r.rows[2].falls, 12);
  assert.ok(r.rows.every((x) => x.falls === 4));
});

test('no volume gives null', () => {
  const rows = [[MONDAY, 1, 1, 1, 1, 0], [MONDAY + 3600, 1, 1, 1, 1, 0]];
  assert.equal(sessionShares(buildObservations(rows, 'UTC', MONDAY + 5 * 3600)), null);
});
