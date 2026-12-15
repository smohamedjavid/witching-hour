import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { outOfSample, spearman, ranks, splitIndex, MIN_OOS_WEEKS } from '../public/js/lib/oos.js';
import { combine } from '../public/js/lib/verdict.js';
import { analyzeMeasure } from '../public/js/lib/analyze.js';
import { synth, lognormal } from './helpers.js';

const obsFor = (weeks, fn, seed = 7) => {
  const { rows, now } = synth(weeks, fn, seed);
  return buildObservations(rows, 'UTC', now);
};
const plantedFn = ({ utcHour, dow, rand }) => {
  // quiet nights, busy US afternoon, quieter weekends
  const base = utcHour >= 1 && utcHour <= 6 ? 400 : utcHour >= 13 && utcHour <= 17 ? 6000 : 1500;
  return { v: base * (dow >= 5 ? 0.6 : 1) * lognormal(rand, 0.5), range: 0.01, wick: 0.005 };
};
const noiseFn = ({ rand }) => ({ v: 1000 * lognormal(rand, 0.7), range: 0.01, wick: 0.005 });

test('ranks give ties their average rank, and spearman is 1, -1 or in between', () => {
  assert.deepEqual([...ranks([10, 20, 20, 30])], [1, 2.5, 2.5, 4]);
  assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
  assert.equal(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.ok(Number.isNaN(spearman([1, 1, 1, 1], [1, 2, 3, 4])));
  assert.ok(Number.isNaN(spearman([1, 2], [1, 2])));
  const r = spearman([1, 2, 3, 4, 5], [2, 1, 4, 3, 5]);
  assert.ok(r > 0.7 && r < 1);
});

test('a planted weekly pattern holds', () => {
  const obs = obsFor(24, plantedFn);
  const r = outOfSample(obs, 'volume', { shuffles: 500, seed: 3 });
  assert.equal(r.status, 'ok');
  assert.ok(r.rho > 0.8, `rho ${r.rho}`);
  assert.equal(r.held, true);
  assert.ok(r.p <= 0.01);
  assert.ok(r.threshold < r.rho);
  assert.equal(r.weeksEarly + r.weeksLate, 24);
});

test('a pattern in the first half only does not hold in the second', () => {
  const obs = obsFor(24, (a) => (a.week < 12 ? plantedFn(a) : noiseFn(a)));
  const r = outOfSample(obs, 'volume', { shuffles: 500, seed: 3 });
  assert.equal(r.status, 'ok');
  assert.equal(r.held, false);
});

test('pure noise holds in about the stated 5 percent of runs, never in most', () => {
  let held = 0;
  const runs = 60;
  for (let i = 0; i < runs; i++) {
    const obs = obsFor(16, noiseFn, 100 + i);
    const r = outOfSample(obs, 'volume', { shuffles: 200, seed: i + 1 });
    assert.equal(r.status, 'ok');
    if (r.held) held++;
  }
  // 5% of 60 is 3; a fair test passes 10 or more of 60 less than 1 time in 500
  assert.ok(held <= 9, `held in ${held} of ${runs} noise runs`);
});

test('the same inputs and seed give the same answer', () => {
  const obs = obsFor(16, noiseFn, 5);
  const a = outOfSample(obs, 'volume', { shuffles: 100, seed: 9 });
  const b = outOfSample(obs, 'volume', { shuffles: 100, seed: 9 });
  assert.deepEqual(a, b);
});

test('fewer than 8 full weeks gives no verdict, and says why', () => {
  const obs = obsFor(MIN_OOS_WEEKS - 1, plantedFn);
  const r = outOfSample(obs, 'volume', { shuffles: 50 });
  assert.equal(r.status, 'insufficient');
  assert.equal(r.reason, 'weeks');
  assert.equal(r.held, undefined);
  assert.equal(outOfSample(buildObservations([], 'UTC', 0), 'volume').status, 'insufficient');
});

test('the split falls on a week boundary near the middle', () => {
  const obs = obsFor(20, noiseFn);
  const s = splitIndex(obs);
  assert.ok(obs.weekStart.includes(s));
  assert.ok(Math.abs(s - obs.n / 2) <= 168);
});

test('range and wick work too, and a pool with no variation in one half is not called held', () => {
  const obs = obsFor(16, (a) => ({ v: 1000, range: 0.01, wick: 0.005 }));
  const r = outOfSample(obs, 'range', { shuffles: 50 });
  assert.equal(r.status, 'ok');
  assert.equal(r.held, false);
  assert.equal(r.flat, true);
  const planted = obsFor(20, (a) => ({ v: 1000, range: a.utcHour >= 13 && a.utcHour <= 17 ? 0.05 : 0.01, wick: 0.005 }));
  assert.equal(outOfSample(planted, 'range', { shuffles: 200, seed: 2 }).held, true);
});

test('analyzeMeasure attaches the check to the shuffle result with fixed seeds', () => {
  const obs = obsFor(16, plantedFn);
  const a = analyzeMeasure(obs, 'volume', 'POOL', { shuffles: 100, oosShuffles: 100 });
  const b = analyzeMeasure(obs, 'volume', 'POOL', { shuffles: 100, oosShuffles: 100 });
  assert.equal(a.status, 'ok');
  assert.equal(a.oos.status, 'ok');
  assert.deepEqual(a.oos, b.oos);
  assert.equal(a.p, b.p);
});

test('combine: agreement, conflict both ways, and missing check', () => {
  const real = { status: 'ok', verdict: 'real', weeksFull: 20 };
  const luck = { status: 'ok', verdict: 'noise', weeksFull: 20 };
  const held = { status: 'ok', held: true, rho: 0.71, threshold: 0.12, weeksEarly: 10, weeksLate: 10 };
  const failed = { status: 'ok', held: false, rho: 0.05, threshold: 0.12, weeksEarly: 10, weeksLate: 10 };
  const both = combine(real, held);
  assert.equal(both.state, 'both');
  assert.equal(both.cautious, false);
  assert.match(both.text, /0\.71/);
  const c1 = combine(real, failed);
  assert.equal(c1.state, 'conflict-failed');
  assert.equal(c1.cautious, true);
  assert.match(c1.text, /disagree/);
  const c2 = combine(luck, held);
  assert.equal(c2.state, 'conflict-held');
  assert.equal(c2.cautious, true);
  assert.equal(combine(luck, failed).state, 'neither');
  const short = combine(real, { status: 'insufficient', weeksFull: 6 });
  assert.equal(short.state, 'one-test');
  assert.match(short.text, /8 full weeks/);
  assert.equal(combine({ status: 'insufficient' }, null).state, 'none');
});
