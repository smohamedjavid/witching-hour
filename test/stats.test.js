import test from 'node:test';
import assert from 'node:assert/strict';
import { median, quantile, mulberry32, shuffleRange, seedFromString, medianSorted } from '../public/js/lib/stats.js';

test('median of odd, even and empty', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Number.isNaN(median([])));
  assert.equal(median([1, NaN, 5, 3]), 3);
  assert.equal(medianSorted(new Float64Array([1, 2, 3, 10]), 1, 3), 2.5);
});

test('quantile interpolates', () => {
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([0, 10], 0.25), 2.5);
  assert.equal(quantile([1, 2, 3, 4, 5], 1), 5);
});

test('seeded generator repeats and stays in [0,1)', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 100; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
  assert.notEqual(mulberry32(1)(), mulberry32(2)());
  assert.equal(seedFromString('abc'), seedFromString('abc'));
  assert.notEqual(seedFromString('abc'), seedFromString('abd'));
});

test('shuffleRange permutes only the given range and keeps every value', () => {
  const arr = Int16Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  shuffleRange(arr, 2, 8, mulberry32(3));
  assert.equal(arr[0], 0);
  assert.equal(arr[1], 1);
  assert.equal(arr[8], 8);
  assert.equal(arr[9], 9);
  assert.deepEqual([...arr.slice(2, 8)].sort(), [2, 3, 4, 5, 6, 7]);
  assert.notDeepEqual([...arr.slice(2, 8)], [2, 3, 4, 5, 6, 7]);
});
