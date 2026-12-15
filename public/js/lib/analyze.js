// One measure, both tests, with the seeds the page uses. The page, the survey script and "My week" all call this,
// so a pool gets the same answer everywhere.

import { shuffleTest, DEFAULT_SHUFFLES } from './shuffle.js';
import { outOfSample, OOS_SHUFFLES } from './oos.js';
import { seedFromString } from './stats.js';

export const seedFor = (pool, measure) => seedFromString(pool + '|' + measure);
export const oosSeedFor = (pool, measure) => seedFromString(pool + '|' + measure + '|oos');

/** The shuffle test with the out-of-sample check attached as `.oos`. */
export function analyzeMeasure(obs, measure, pool, opts = {}) {
  const res = shuffleTest(obs, measure, { shuffles: opts.shuffles ?? DEFAULT_SHUFFLES, seed: opts.seed ?? seedFor(pool, measure) });
  res.oos = outOfSample(obs, measure, { shuffles: opts.oosShuffles ?? OOS_SHUFFLES, seed: opts.oosSeed ?? oosSeedFor(pool, measure), profiles: opts.profiles ?? false });
  return res;
}
