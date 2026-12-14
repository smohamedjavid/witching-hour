// Overnight: how the price moved between going to bed and waking, across every night in the data.

import { priceAtStart } from './stops.js';
import { medianSorted } from './stats.js';

/**
 * bedHour and wakeHour are local clock hours (0..23) in obs.zone. They must differ.
 * A night starts at the first hour of each local day-run whose clock hour is bedHour and ends at the next
 * hour whose clock hour is wakeHour. Price at bed and at waking = price at the start of those hours.
 * Nights without a usable price at either end (no trade within the last 24 hours) are counted in `skipped`.
 *
 * Returns { nights, skipped, median, worst, best, downCount, shareDown10, medianDip, worstStart, moves } or null if bed == wake.
 * `dip` of a night is the lowest candle low during the night, relative to the bed price (never above the final move).
 */
export function overnightMoves(obs, bedHour, wakeHour) {
  if (bedHour === wakeHour) return null;
  const moves = [];
  const dips = [];
  const starts = [];
  let skipped = 0;
  for (let i = 0; i < obs.n; i++) {
    if (obs.hour[i] !== bedHour || (i > 0 && obs.hour[i - 1] === bedHour)) continue;
    let j = i + 1;
    while (j < obs.n && obs.hour[j] !== wakeHour) j++;
    if (j >= obs.n) break; // the night is not over yet in the data
    const pBed = priceAtStart(obs, i);
    const pWake = priceAtStart(obs, j);
    if (!(pBed > 0) || !(pWake > 0)) {
      skipped++;
      continue;
    }
    const move = pWake / pBed - 1;
    let minLow = Infinity;
    for (let k = i; k < j; k++) if (obs.low[k] === obs.low[k] && obs.low[k] < minLow) minLow = obs.low[k];
    const dip = Math.min(move, Number.isFinite(minLow) ? minLow / pBed - 1 : move);
    moves.push(move);
    dips.push(dip);
    starts.push(obs.t0 + i * 3600);
  }
  const nights = moves.length;
  if (!nights) {
    return { nights: 0, skipped, median: NaN, worst: NaN, best: NaN, downCount: 0, shareDown10: NaN, medianDip: NaN, worstStart: null, moves: [] };
  }
  const sorted = [...moves].sort((a, b) => a - b);
  const sortedDips = [...dips].sort((a, b) => a - b);
  let worstIdx = 0;
  for (let i = 1; i < nights; i++) if (moves[i] < moves[worstIdx]) worstIdx = i;
  const downCount = moves.filter((m) => m < -0.1).length;
  return {
    nights,
    skipped,
    median: medianSorted(sorted),
    worst: sorted[0],
    best: sorted[nights - 1],
    downCount,
    shareDown10: downCount / nights,
    medianDip: medianSorted(sortedDips),
    worstStart: starts[worstIdx],
    moves,
  };
}
