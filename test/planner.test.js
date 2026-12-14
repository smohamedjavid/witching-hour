import test from 'node:test';
import assert from 'node:assert/strict';
import { buildObservations } from '../public/js/lib/hourweek.js';
import { isAwake, awakeHours, orderShare, warningLevel, planExit, quietestStretch } from '../public/js/lib/planner.js';
import { synth } from './helpers.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test('awake spans, including past midnight and all day', () => {
  assert.ok(isAwake(7, 7, 23));
  assert.ok(isAwake(22, 7, 23));
  assert.ok(!isAwake(23, 7, 23));
  assert.ok(!isAwake(6, 7, 23));
  assert.ok(isAwake(23, 20, 4));
  assert.ok(isAwake(3, 20, 4));
  assert.ok(!isAwake(4, 20, 4));
  assert.ok(isAwake(12, 5, 5));
  assert.deepEqual(awakeHours(21, 1), [21, 22, 23, 0]);
  assert.equal(awakeHours(7, 23).length, 16);
  assert.equal(awakeHours(0, 0).length, 24);
});

test('order share and the plain warning thresholds', () => {
  near(orderShare(100, 4000), 0.025);
  assert.equal(orderShare(100, 0), Infinity);
  assert.equal(orderShare(0, 100), 0);
  assert.equal(warningLevel(0.029), 'none');
  assert.equal(warningLevel(0.03), 'warn');
  assert.equal(warningLevel(0.0999), 'warn');
  assert.equal(warningLevel(0.1), 'strong');
  assert.equal(warningLevel(Infinity), 'strong');
});

function obsFrom(volByHour, weeks = 6) {
  const { rows, now } = synth(weeks, ({ utcHour }) => ({ v: volByHour(utcHour), range: 0.02 + utcHour * 0.001, wick: 0.01 }));
  return buildObservations(rows, 'UTC', now);
}

test('exit planner: busiest and quietest waking stretch and their ratio', () => {
  // Awake 07:00-23:00. 19-21 busy (3000), asleep hours very thin (100), the rest 1000.
  const obs = obsFrom((h) => (h >= 19 && h <= 21 ? 3000 : h >= 7 && h < 23 ? 1000 : 100));
  const plan = planExit(obs, 'weekday', 7, 23, 100);
  assert.equal(plan.best.start, 19);
  assert.equal(plan.best.end, 22);
  near(plan.best.volume, 3000);
  near(plan.worst.volume, 1000);
  near(plan.ratio, 3);
  near(plan.best.share, 100 / 3000);
  near(plan.worst.share, 0.1);
  assert.equal(warningLevel(plan.worst.share), 'strong');
  assert.equal(plan.rows.length, 24);
  assert.equal(plan.rows[4].awake, false);
  assert.equal(plan.rows[19].awake, true);
  // the sleeping 04:00 hour is the thinnest of all but is not offered as a waking stretch
  assert.ok(plan.worst.hours.every((h) => h >= 7 && h < 23));
});

test('exit planner works for a waking span that crosses midnight', () => {
  const obs = obsFrom((h) => (h === 23 || h === 0 || h === 1 ? 5000 : 500));
  const plan = planExit(obs, 'weekend', 20, 4, 50);
  assert.deepEqual(plan.best.hours, [23, 0, 1]);
  assert.equal(plan.best.end, 2);
});

test('quietest stretch wraps past midnight and reports the ratio to the busiest', () => {
  const obs = obsFrom((h) => (h === 23 || h === 0 || h === 1 ? 100 : h >= 14 && h <= 16 ? 2000 : 1000));
  const q = quietestStretch(obs, 3);
  assert.equal(q.start, 23);
  assert.equal(q.len, 3);
  near(q.volume, 100);
  assert.equal(q.busiestStart, 14);
  near(q.ratio, 20);
});

test('quietest stretch gives null when the history is too short for every hour of the day to have a median', () => {
  const tiny = synth(1, () => ({ v: 10, range: 0.1, wick: 0.1 }));
  const twoDays = tiny.rows.slice(0, 48);
  assert.equal(quietestStretch(buildObservations(twoDays, 'UTC', twoDays[47][0] + 7200), 3), null);
});
