import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtUsd, fmtUsdFull, fmtPct, fmtTimes, fmtDays } from '../public/js/lib/format.js';
import { makeScale, RAMP, lightText } from '../public/js/lib/colors.js';
import { cellAt, cellPath, DIAL, hourAngle, polar } from '../public/js/lib/geometry.js';

test('dollar amounts are not misread', () => {
  assert.equal(fmtUsd(0), '$0');
  assert.equal(fmtUsd(0.456), '$0.46');
  assert.equal(fmtUsd(999.4), '$999');
  assert.equal(fmtUsd(1000), '$1k');
  assert.equal(fmtUsd(1250), '$1.3k');
  assert.equal(fmtUsd(48400), '$48k');
  assert.equal(fmtUsd(2400000), '$2.4M');
  assert.equal(fmtUsd(13000000), '$13M');
  assert.equal(fmtUsd(NaN), 'n/a');
  assert.equal(fmtUsdFull(1234567.4), '$1,234,567');
});

test('percentages keep the digit that matters and use a real minus sign', () => {
  assert.equal(fmtPct(0.0312), '3.1%');
  assert.equal(fmtPct(0.0042), '0.42%');
  assert.equal(fmtPct(0.2), '20%');
  assert.equal(fmtPct(0.123), '12%');
  assert.equal(fmtPct(0), '0%');
  assert.equal(fmtPct(-0.31), '−31%');
  assert.equal(fmtPct(0.04, true), '+4%');
  assert.equal(fmtPct(NaN), 'n/a');
});

test('ratios and durations in words', () => {
  assert.equal(fmtTimes(3.04), '3 times');
  assert.equal(fmtTimes(1.4), '1.4 times');
  assert.equal(fmtTimes(1.05), 'about the same');
  assert.equal(fmtTimes(23.6), '24 times');
  assert.equal(fmtTimes(Infinity), 'many times');
  assert.equal(fmtDays(0.4), 'less than a day');
  assert.equal(fmtDays(3.2), '3 days');
  assert.equal(fmtDays(1.2), '1 day');
  assert.equal(fmtDays(30), '4 weeks');
  assert.equal(fmtDays(228), '8 months');
});

test('colour scale: six steps, low to high, log for volume', () => {
  const vals = Array.from({ length: 100 }, (_, i) => i + 1);
  const s = makeScale(vals, 'range');
  assert.equal(s(1), 0);
  assert.equal(s(100), 5);
  assert.ok(s(50) >= 2 && s(50) <= 3);
  const logScale = makeScale([1, 10, 100, 1000, 10000], 'volume');
  assert.ok(logScale(10) < logScale(1000));
  assert.equal(RAMP.length, 6);
  assert.equal(RAMP[0], '#CDE2EA');
  assert.equal(RAMP[5], '#082F55');
  assert.ok(!lightText(2) && lightText(3));
  assert.equal(makeScale([5, 5, 5], 'range')(5), 2); // flat data: middle step, not an error
});

test('dial geometry: midnight at the top, hours clockwise, Monday innermost', () => {
  const [x, y] = polar(DIAL.cx, DIAL.cy, 100, hourAngle(0));
  assert.ok(Math.abs(x - DIAL.cx) < 1e-9 && y < DIAL.cy);
  const [x6, y6] = polar(DIAL.cx, DIAL.cy, 100, hourAngle(6));
  assert.ok(x6 > DIAL.cx && Math.abs(y6 - DIAL.cy) < 1e-9); // 06:00 is at 3 o'clock
  const [x12, y12] = polar(DIAL.cx, DIAL.cy, 100, hourAngle(12));
  assert.ok(y12 > DIAL.cy); // 12:00 at the bottom
  // the centre of every cell hits that cell
  for (let ring = 0; ring < 7; ring++) {
    for (let h = 0; h < 24; h++) {
      const r = DIAL.rHole + (ring + 0.5) * DIAL.ringW;
      const [px, py] = polar(DIAL.cx, DIAL.cy, r, hourAngle(h + 0.5));
      assert.deepEqual(cellAt(px, py), { ring, hour: h });
    }
  }
  assert.equal(cellAt(DIAL.cx, DIAL.cy), null);
  assert.equal(cellAt(DIAL.cx + 365, DIAL.cy), null);
  assert.match(cellPath(0, 0), /^M[\d. -]+A/);
});
