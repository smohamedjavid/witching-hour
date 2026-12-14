import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { shuffleTest, pWords, benjaminiHochberg } from '../public/js/lib/shuffle.js';
import { synth, lognormal } from './helpers.js';

const run = (rows, now, measure = 'volume', opts = {}) => shuffleTest(buildObservations(rows, 'UTC', now), measure, { shuffles: 1000, seed: 99, ...opts });

test('fewer than 4 full weeks: no verdict at all', () => {
  const { rows, now } = synth(3, ({ rand }) => ({ v: 100 * lognormal(rand), range: 0.1, wick: 0.05 }));
  const res = run(rows, now);
  assert.equal(res.status, 'insufficient');
  assert.equal(res.verdict, undefined);
  assert.equal(res.weeksFull, 3);
});

test('exactly 4 full weeks is enough to run', () => {
  const { rows, now } = synth(4, ({ rand }) => ({ v: 100 * lognormal(rand), range: 0.1, wick: 0.05 }));
  assert.equal(run(rows, now).status, 'ok');
});

test('planted pattern: quiet hours 03:00 to 05:00 UTC are found, and the p-value is below 1 in 100', () => {
  const { rows, now } = synth(30, ({ rand, utcHour }) => ({
    v: 1000 * lognormal(rand, 0.5) * (utcHour >= 3 && utcHour <= 5 ? 0.15 : 1),
    range: 0.05,
    wick: 0.02,
  }));
  const res = run(rows, now);
  assert.equal(res.status, 'ok');
  assert.equal(res.verdict, 'real');
  assert.ok(res.p < 0.01, 'p = ' + res.p);
  assert.ok(res.k < 10);
  assert.match(pWords(res), /fewer than 1 in 100 shuffles|none of 1,000/);
  // Almost every flagged cell is a quiet one inside the planted window, and most planted cells are found.
  const flagged = res.cells.filter((c) => c.standout);
  const inside = flagged.filter((c) => c.standout === 'low' && c.slot % 24 >= 3 && c.slot % 24 <= 5);
  assert.ok(inside.length >= 14, 'found ' + inside.length + ' of 21 planted cells');
  // Outside the window a cell can only be flagged as ordinary-but-busier-than-the-dragged-down average, never as thin.
  assert.ok(flagged.filter((c) => !inside.includes(c)).every((c) => c.standout === 'high'));
  assert.equal(res.highCount + res.lowCount, res.standoutCount);
});

test('both directions are tested: a planted busy hour and a planted thin hour are both found', () => {
  const { rows, now } = synth(30, ({ rand, utcHour }) => ({
    v: 1000 * lognormal(rand, 0.4) * (utcHour === 4 ? 0.1 : utcHour === 15 ? 8 : 1),
    range: 0.05,
    wick: 0.02,
  }));
  const res = run(rows, now);
  const lows = res.cells.filter((c) => c.standout === 'low');
  const highs = res.cells.filter((c) => c.standout === 'high');
  assert.ok(lows.length >= 5 && lows.every((c) => c.slot % 24 === 4), 'lows ' + lows.length);
  assert.ok(highs.filter((c) => c.slot % 24 === 15).length >= 5, 'highs at 15: ' + highs.filter((c) => c.slot % 24 === 15).length);
  // the planted busy hour is the strongest high of all
  const top = [...res.cells].sort((a, b) => b.z - a.z)[0];
  assert.equal(top.slot % 24, 15);
});

test('planted pattern in the wick measure is also found', () => {
  const { rows, now } = synth(12, ({ rand, utcHour }) => ({
    v: 1000,
    range: 0.05 * lognormal(rand, 0.3),
    wick: 0.02 * lognormal(rand, 0.3) * (utcHour === 4 ? 5 : 1),
  }));
  const res = run(rows, now, 'wick');
  assert.equal(res.verdict, 'real');
  const hi = res.cells.filter((c) => c.standout === 'high');
  assert.ok(hi.length >= 3);
  assert.ok(hi.filter((c) => c.slot % 24 === 4).length >= 3);
  assert.equal(res.cells.filter((c) => c.standout === 'low' && c.slot % 24 === 4).length, 0);
});

test('pure noise: the test does not cry wolf', () => {
  let real = 0;
  let flagged = 0;
  const runs = 25;
  for (let s = 1; s <= runs; s++) {
    const { rows, now } = synth(10, ({ rand }) => ({ v: 1000 * lognormal(rand, 0.8), range: 0.05, wick: 0.02 }), s);
    const res = shuffleTest(buildObservations(rows, 'UTC', now), 'volume', { shuffles: 400, seed: s });
    if (res.p < 0.05) real++;
    if (res.standoutCount > 0) flagged++;
  }
  // With a 5 percent false alarm rate, 25 runs should give about 1 alarm. Allow up to 5 so the test is not flaky.
  assert.ok(real <= 5, 'false alarms on the whole picture: ' + real);
  // Single hours use a 10 percent false discovery rate: under pure noise about 1 run in 10 may flag something.
  assert.ok(flagged <= 7, 'runs with a falsely flagged hour: ' + flagged);
});

test('a hot week does not fake a pattern: weekly level changes are shuffled away', () => {
  // Every week has a different overall level (x0.2 .. x5) but no hour-of-week structure.
  const { rows, now } = synth(12, ({ rand, week }) => ({ v: 1000 * Math.pow(1.5, (week % 6) - 3) * lognormal(rand, 0.3), range: 0.05, wick: 0.02 }));
  const res = run(rows, now);
  assert.ok(res.p > 0.01, 'p = ' + res.p);
});

test('same seed gives the same answer, a different seed a (slightly) different one', () => {
  const { rows, now } = synth(8, ({ rand }) => ({ v: 1000 * lognormal(rand), range: 0.05, wick: 0.02 }));
  const a = run(rows, now, 'volume', { shuffles: 300 });
  const b = run(rows, now, 'volume', { shuffles: 300 });
  const c = run(rows, now, 'volume', { shuffles: 300, seed: 5 });
  assert.deepEqual(a.gaps, b.gaps);
  assert.deepEqual(a.cells.map((x) => x.adjP), b.cells.map((x) => x.adjP));
  assert.notDeepEqual(a.gaps, c.gaps);
});

test('p-value is (count + 1) / (shuffles + 1), never zero', () => {
  const { rows, now } = synth(12, ({ rand, utcHour }) => ({ v: 1000 * lognormal(rand, 0.3) * (utcHour === 4 ? 0.1 : 1), range: 0.05, wick: 0.02 }));
  const res = run(rows, now);
  assert.equal(res.p, (res.k + 1) / 1001);
  assert.ok(res.p > 0);
});

test('a flat pool (all the same) gives p = 1 and flags nothing', () => {
  const { rows, now } = synth(6, () => ({ v: 500, range: 0.05, wick: 0.02 }));
  const res = run(rows, now);
  assert.equal(res.p, 1);
  assert.equal(res.standoutCount, 0);
  assert.equal(res.verdict, 'noise');
});

test('the strict max-statistic count is stricter than testing each hour alone', () => {
  // Under noise, uncorrected |z| > 1.96 would flag about 5 percent of 168 cells (about 8); the max-statistic flags none.
  const { rows, now } = synth(10, ({ rand }) => ({ v: 1000 * lognormal(rand, 0.8), range: 0.05, wick: 0.02 }), 11);
  const res = run(rows, now);
  const naive = res.cells.filter((c) => Math.abs(c.z) > 1.96).length;
  assert.ok(naive >= 3, 'naive flags ' + naive);
  assert.equal(res.strictCount, 0);
  assert.ok(res.maxZ95 > 2.8);
});

test('word forms of the p-value', () => {
  const base = { status: 'ok', shuffles: 1000 };
  assert.match(pWords({ ...base, k: 0 }), /none of 1,000 shuffles/);
  assert.match(pWords({ ...base, k: 3 }), /fewer than 1 in 100/);
  assert.match(pWords({ ...base, k: 30 }), /fewer than 1 in 20/);
  assert.match(pWords({ ...base, k: 250 }), /about 1 in 4 shuffles/);
  assert.match(pWords({ ...base, k: 984 }), /in most shuffles \(984 of 1,000\)/);
  assert.match(pWords({ ...base, k: 600 }), /about 1 in 2 shuffles/);
});

test('Benjamini-Hochberg: the textbook example at two rates, NaN skipped, q-values monotone', () => {
  const p = [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216];
  assert.equal(benjaminiHochberg(p, 0.05).flags.filter(Boolean).length, 2);
  assert.equal(benjaminiHochberg(p, 0.1).flags.filter(Boolean).length, 6);
  const withNaN = benjaminiHochberg([NaN, ...p, NaN], 0.1);
  assert.equal(withNaN.flags.filter(Boolean).length, 6);
  assert.equal(withNaN.flags[0], false);
  assert.ok(Number.isNaN(withNaN.qvalues[0]));
  const q = benjaminiHochberg(p, 0.1).qvalues;
  for (let i = 1; i < q.length; i++) assert.ok(q[i] >= q[i - 1] - 1e-12);
  assert.ok(Math.abs(q[0] - 0.01) < 1e-12); // 0.001 * 10 / 1
  // a flagged hour is exactly one whose q-value is at most the rate
  const r = benjaminiHochberg(p, 0.1);
  r.flags.forEach((f, i) => assert.equal(f, r.qvalues[i] <= 0.1 + 1e-12));
});
