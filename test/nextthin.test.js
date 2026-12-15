import test from 'node:test';
import assert from 'node:assert/strict';
import { thinRuns, nextThinWindow, fmtSpan, windowFigures, nextThinSentence, slotText } from '../public/js/lib/nextthin.js';

const mk = (...slots) => {
  const a = new Array(168).fill(false);
  for (const s of slots) a[s] = true;
  return a;
};
const range = (a, n) => Array.from({ length: n }, (_, i) => (a + i) % 168);
const DAY = 24;

test('runs: consecutive slots merge, and a run wraps from Sunday night into Monday', () => {
  assert.deepEqual(thinRuns(mk(...range(51, 3))), [{ start: 51, len: 3 }]);
  assert.deepEqual(thinRuns(mk(166, 167, 0, 1)), [{ start: 166, len: 4 }]);
  assert.deepEqual(thinRuns(mk(10, 11, 40)), [{ start: 10, len: 2 }, { start: 40, len: 1 }]);
});

test('runs: nothing marked, everything marked, and malformed input give no runs', () => {
  assert.deepEqual(thinRuns(new Array(168).fill(false)), []);
  assert.deepEqual(thinRuns(new Array(168).fill(true)), []);
  assert.deepEqual(thinRuns([true, false]), []);
  assert.deepEqual(thinRuns(null), []);
});

test('next window: counts hours and minutes to the start', () => {
  // Wednesday 03:00 is slot 2*24+3 = 51. Now is Wednesday 00:00 + 12 minutes.
  const w = nextThinWindow(mk(...range(51, 3)), 2 * DAY, 12);
  assert.equal(w.active, false);
  assert.equal(w.start, 51);
  assert.equal(w.len, 3);
  assert.equal(w.minutesUntil, 3 * 60 - 12);
  assert.equal(w.minutesLeft, null);
});

test('next window: wraps across the end of the week when the only stretch is earlier in the week', () => {
  // Stretch on Monday 03:00 (slot 3). Now is Sunday 23:30 (slot 167, minute 30): 3 h 30 m to go.
  const w = nextThinWindow(mk(3, 4), 167, 30);
  assert.equal(w.start, 3);
  assert.equal(w.minutesUntil, 3 * 60 + 30);
});

test('next window: a stretch that itself runs from Sunday into Monday is found, and is active at both ends', () => {
  const low = mk(166, 167, 0, 1);
  const sunLate = nextThinWindow(low, 167, 15);
  assert.equal(sunLate.active, true);
  assert.equal(sunLate.start, 166);
  assert.equal(sunLate.len, 4);
  assert.equal(sunLate.minutesLeft, 3 * 60 - 15);
  const monEarly = nextThinWindow(low, 1, 0);
  assert.equal(monEarly.active, true);
  assert.equal(monEarly.minutesLeft, 60);
  const before = nextThinWindow(low, 165, 59);
  assert.equal(before.active, false);
  assert.equal(before.minutesUntil, 1);
});

test('next window: the nearest of several stretches wins, and a stretch starting this very hour is active', () => {
  const low = mk(10, 11, 30, 31, 32);
  assert.equal(nextThinWindow(low, 12, 0).start, 30);
  assert.equal(nextThinWindow(low, 33, 0).start, 10); // wraps to next week
  const w = nextThinWindow(low, 30, 0);
  assert.equal(w.active, true);
  assert.equal(w.minutesLeft, 180);
});

test('next window: no pattern gives null', () => {
  assert.equal(nextThinWindow(new Array(168).fill(false), 40, 0), null);
  assert.equal(nextThinWindow(new Array(168).fill(true), 40, 0), null);
});

test('the same instant lands on different slots in different zones, and the answer follows the zone', () => {
  // Stretch at 03:00 UTC every day is a different local hour in Tokyo (UTC+9): 12:00. The caller builds `low` in the zone,
  // so here we check that the same stretch seen as slot 3 vs slot 12 gives countdowns that differ by exactly nine hours.
  const utc = nextThinWindow(mk(3, 4, 5), 0, 0);
  const tokyo = nextThinWindow(mk(12, 13, 14), 9, 0); // 00:00 UTC is 09:00 in Tokyo
  assert.equal(utc.minutesUntil, tokyo.minutesUntil);
  assert.equal(slotText(utc.start), 'Mon 03:00');
  assert.equal(slotText(tokyo.start), 'Mon 12:00');
});

test('spans read as hours and minutes and never show 0 m early', () => {
  assert.equal(fmtSpan(192), '3 h 12 m');
  assert.equal(fmtSpan(180), '3 h');
  assert.equal(fmtSpan(45), '45 m');
  assert.equal(fmtSpan(0.2), '1 m');
  assert.equal(fmtSpan(1440 + 120), '1 d 2 h');
  assert.equal(fmtSpan(2880), '2 d');
});

test('figures: typical volume over the stretch and how much thinner it is than the busiest hours', () => {
  const hod = new Array(24).fill(5e6);
  hod[3] = 2e6;
  hod[4] = 3e6;
  hod[5] = 3e6;
  const f = windowFigures({ start: 51, len: 3 }, hod, 7e6);
  assert.ok(Math.abs(f.typical - 8e6 / 3) < 1);
  assert.ok(Math.abs(f.times - 7e6 / (8e6 / 3)) < 1e-9);
  assert.equal(windowFigures({ start: 51, len: 3 }, hod.fill(NaN), 7e6), null);
  assert.equal(windowFigures({ start: 0, len: 2 }, new Array(24).fill(0), 7e6), null);
});

test('sentence: the owner example, with a countdown, the day and hour in the zone, the length and both figures', () => {
  const win = nextThinWindow(mk(...range(51, 3)), DAY, 48); // Tuesday 00:48 -> Wed 03:00 is 26 h 12 m away
  const { text, countdown } = nextThinSentence({ status: 'ok', win, fig: { typical: 2.6e6, times: 2.7 }, zoneWord: 'your time' });
  assert.equal(countdown, '1 d 2 h');
  assert.match(text, /^Next thin stretch starts in 1 d 2 h \(Wed 03:00, your time\) and lasts 3 hours\./);
  assert.match(text, /Typical volume then: \$2\.6M an hour, 2\.7x less than its busiest hours\.$/);
  const near = nextThinWindow(mk(...range(51, 3)), 50, 48);
  assert.equal(nextThinSentence({ status: 'ok', win: near, fig: null, zoneWord: 'UTC' }).text, 'Next thin stretch starts in 12 m (Wed 03:00, UTC) and lasts 3 hours.');
});

test('sentence: under way, no pattern, still running, too little history', () => {
  const win = nextThinWindow(mk(...range(51, 3)), 52, 20);
  const t = nextThinSentence({ status: 'ok', win, fig: null, zoneWord: 'UTC' }).text;
  assert.match(t, /^A thin stretch is under way and ends in 1 h 40 m \(Wed 06:00, UTC\)\./);
  const none = nextThinSentence({ status: 'ok', win: null, fig: null, zoneWord: 'UTC' });
  assert.equal(none.text, 'No hour of the week is reliably thinner for this pool.');
  assert.equal(none.countdown, null);
  assert.match(nextThinSentence({ status: 'pending' }).text, /^Checking/);
  assert.match(nextThinSentence({ status: 'short' }).text, /too little history/);
});

import { medianOf, vsMedian, vsMedianText } from '../public/js/lib/vsmedian.js';

test('median of the week: skips empty hours, even and odd counts', () => {
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, NaN, 2, 3]), 2.5);
  assert.ok(Number.isNaN(medianOf([NaN, NaN])));
});

test('against the median: above, below, same, and cases that cannot be said', () => {
  assert.deepEqual(vsMedian(7, 5), { dir: 'above', times: 1.4 });
  const b = vsMedian(2.6, 7);
  assert.equal(b.dir, 'below');
  assert.ok(Math.abs(b.times - 7 / 2.6) < 1e-9);
  assert.equal(vsMedian(5.4, 5).dir, 'same');
  assert.equal(vsMedian(4.5, 5).dir, 'same');
  assert.equal(vsMedian(3, 0), null);
  assert.equal(vsMedian(NaN, 5), null);
  assert.equal(vsMedian(0, 5).dir, 'below');
});

test('against the median: wording', () => {
  const f = (v) => '$' + v;
  assert.equal(vsMedianText(2.6, 7, f), '2.7x below the pool’s median hour ($7)');
  assert.equal(vsMedianText(14, 7, f), '2x above the pool’s median hour ($7)');
  assert.equal(vsMedianText(7.2, 7, f), 'about the pool’s median hour ($7)');
  assert.match(vsMedianText(0, 7, f), /no trades/);
  assert.equal(vsMedianText(3, 0, f), '');
});
