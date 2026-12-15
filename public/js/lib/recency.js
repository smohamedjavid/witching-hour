// Does the last day look like the rest of the history? Compares what traded in the last 24 complete hours with the
// median day before it. Pure function over the observation table.

import { median } from './stats.js';

export const RECENCY_RATIO = 3; // at least this many times more, or this many times less
export const MIN_PRIOR_DAYS = 7;

/**
 * obs: observation table (hourly arrays, ending at the last complete hour). Returns null when there is not enough history
 * or the pool stopped trading, otherwise { last24, typicalDay, ratio, flag: 'busier' | 'quieter' | null, priorDays }.
 * A "day" is a block of 24 hours counted back from the end, so the blocks do not depend on a time zone.
 */
export function recencyCheck(obs) {
  if (!obs || obs.stale) return null;
  const days = Math.floor(obs.n / 24);
  if (days < MIN_PRIOR_DAYS + 1) return null;
  const sums = [];
  for (let d = 0; d < days; d++) {
    const end = obs.n - d * 24;
    let s = 0;
    for (let i = end - 24; i < end; i++) s += obs.vol[i];
    sums.push(s);
  }
  const last24 = sums[0];
  const typicalDay = median(sums.slice(1));
  if (!(typicalDay > 0)) return last24 > 0 ? { last24, typicalDay: 0, ratio: Infinity, flag: 'busier', priorDays: days - 1 } : null;
  const ratio = last24 / typicalDay;
  const flag = ratio >= RECENCY_RATIO ? 'busier' : ratio <= 1 / RECENCY_RATIO ? 'quieter' : null;
  return { last24, typicalDay, ratio, flag, priorDays: days - 1 };
}
