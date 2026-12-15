import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { recencyCheck } from '../public/js/lib/recency.js';
import { looksWrong, shortHistory, sortPools, sortTrending, ageDays } from '../public/js/lib/poolcheck.js';
import { wrapLines } from '../public/js/lib/wraptext.js';
import { checkQuery } from '../public/js/lib/query.js';
import { canonicalZone } from '../public/js/lib/time.js';
import { synth } from './helpers.js';

const obsFor = (weeks, fn, tail) => {
  const { rows, now } = synth(weeks, fn);
  return buildObservations(rows, 'UTC', now);
};

test('recency: a day 15 times the usual is flagged with both numbers', () => {
  const weeks = 5;
  const { rows, now } = synth(weeks, ({ i }) => ({ v: i >= weeks * 168 - 24 ? 27000 : 1800, range: 0.02, wick: 0.01 }));
  const r = recencyCheck(buildObservations(rows, 'UTC', now));
  assert.equal(r.flag, 'busier');
  assert.equal(Math.round(r.last24), 27000 * 24);
  assert.equal(Math.round(r.typicalDay), 1800 * 24);
  assert.ok(Math.abs(r.ratio - 15) < 0.01);
});

test('recency: an ordinary day, a dead day and a short history', () => {
  assert.equal(recencyCheck(obsFor(5, () => ({ v: 1000, range: 0.02, wick: 0.01 }))).flag, null);
  const weeks = 5;
  const { rows, now } = synth(weeks, ({ i }) => ({ v: i >= weeks * 168 - 24 ? 20 : 1000, range: 0.02, wick: 0.01 }));
  assert.equal(recencyCheck(buildObservations(rows, 'UTC', now)).flag, 'quieter');
  assert.equal(recencyCheck(obsFor(1, () => ({ v: 1000, range: 0.02, wick: 0.01 }))), null);
  assert.equal(recencyCheck(null), null);
});

test('recency: exactly 3 times is flagged, just under is not', () => {
  const mk = (day) => {
    const { rows, now } = synth(5, ({ i }) => ({ v: i >= 5 * 168 - 24 ? day : 1000, range: 0.02, wick: 0.01 }));
    return recencyCheck(buildObservations(rows, 'UTC', now));
  };
  assert.equal(mk(3000).flag, 'busier');
  assert.equal(mk(2900).flag, null);
});

const NOW = Date.parse('2026-12-15T01:00:00Z');
const pool = (o) => ({ reserveUsd: 5e6, volume24: 2e6, createdAt: '2025-06-01T00:00:00Z', ...o });

test('pool checks: liquidity far above trading, or huge in a young pool, looks wrong', () => {
  assert.equal(looksWrong(pool({ reserveUsd: 999e6, volume24: 360e3, createdAt: '2026-11-03T00:00:00Z' }), NOW), true);
  assert.equal(looksWrong(pool({ reserveUsd: 1561e6, volume24: 40e6, createdAt: '2024-01-01T00:00:00Z' }), NOW), false);
  assert.equal(looksWrong(pool({ reserveUsd: 1561e6, volume24: 20e6, createdAt: '2024-01-01T00:00:00Z' }), NOW), true);
  assert.equal(looksWrong(pool({ reserveUsd: 120e6, volume24: 100e6, createdAt: '2026-06-01T00:00:00Z' }), NOW), true);
  assert.equal(looksWrong(pool({ reserveUsd: 120e6, volume24: 100e6, createdAt: '2024-06-01T00:00:00Z' }), NOW), false);
  assert.equal(looksWrong(pool({ reserveUsd: 400e3, volume24: 100 }), NOW), false); // small and quiet is not absurd
  assert.equal(looksWrong(pool({ reserveUsd: NaN }), NOW), false);
});

test('pool checks: age and short history', () => {
  assert.equal(shortHistory(pool({ createdAt: '2026-12-10T00:00:00Z' }), NOW), true);
  assert.equal(shortHistory(pool({ createdAt: '2026-11-10T00:00:00Z' }), NOW), false);
  assert.equal(shortHistory(pool({ createdAt: null }), NOW), false);
  assert.ok(Math.abs(ageDays(pool({ createdAt: '2026-12-14T01:00:00Z' }), NOW) - 1) < 1e-9);
});

test('pool lists: real pools first in search, long histories first in trending', () => {
  const a = { name: 'fake', reserveUsd: 999e6, volume24: 1e5, createdAt: '2026-11-03T00:00:00Z' };
  const b = { name: 'real', reserveUsd: 9e6, volume24: 8e6, createdAt: '2025-01-01T00:00:00Z' };
  const c = { name: 'busy-new', reserveUsd: 1e6, volume24: 9e7, createdAt: '2026-12-12T00:00:00Z' };
  const d = { name: 'older', reserveUsd: 1e6, volume24: 1e6, createdAt: '2026-01-01T00:00:00Z' };
  assert.deepEqual(sortPools([a, b], NOW).map((p) => p.name), ['real', 'fake']);
  assert.deepEqual(sortTrending([c, d, b], NOW).map((p) => p.name), ['real', 'older', 'busy-new']);
});

test('wrapLines breaks on words, cuts a word wider than a line, and ends with an ellipsis past the limit', () => {
  const m = (s) => s.length * 10;
  assert.deepEqual(wrapLines(m, 'one two three', 80), ['one two', 'three']);
  assert.deepEqual(wrapLines(m, 'abcdefghijkl', 50), ['abcde', 'fghij', 'kl']);
  const long = wrapLines(m, 'aa bb cc dd ee ff gg hh', 50, 2);
  assert.equal(long.length, 2);
  assert.ok(long[1].endsWith('…'));
  assert.ok(long.every((l) => m(l) <= 50));
  assert.deepEqual(wrapLines(m, '', 50), []);
});

test('finder input: addresses, names, and garbage with a message a person can act on', () => {
  const addr = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
  assert.deepEqual(checkQuery(addr), { kind: 'address', address: addr });
  assert.equal(checkQuery('https://x.test/pool/' + addr).kind, 'address');
  assert.deepEqual(checkQuery('  bonk '), { kind: 'name', text: 'bonk' });
  assert.equal(checkQuery('SOL-USDC').kind, 'name');
  const bad = checkQuery('asdf!!??<script>');
  assert.equal(bad.kind, 'bad');
  assert.match(bad.message, /letters and numbers/);
  assert.match(bad.message, /asdf!!\?\?<script>/);
  assert.equal(checkQuery('').kind, 'bad');
  assert.equal(checkQuery('a').kind, 'bad');
  assert.equal(checkQuery('x'.repeat(80)).kind, 'bad');
  const zeroAddr = checkQuery(addr.slice(0, -1) + '0');
  assert.equal(zeroAddr.kind, 'bad');
  assert.match(zeroAddr.message, /never contain 0, O, I or l/);
  assert.equal(checkQuery('a\u0000b').kind, 'bad');
});

test('old zone names are shown by their current name', () => {
  assert.equal(canonicalZone('Asia/Calcutta'), 'Asia/Kolkata');
  assert.equal(canonicalZone('Europe/London'), 'Europe/London');
  assert.equal(canonicalZone('UTC'), 'UTC');
});
