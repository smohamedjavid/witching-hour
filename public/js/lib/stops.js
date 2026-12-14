// Stop map: for each entry hour-of-week, how often did the price fall `stopPct` below the entry
// within `holdHours`, and how far below the stop level did the crossing candle close?

import { medianSorted } from './stats.js';

export const CARRY_LIMIT_HOURS = 24;

/**
 * Price at the start of hour i: the open of that hour's candle, or, when nobody traded that hour,
 * the close of the last candle before it, if that was no more than 24 hours earlier. Otherwise NaN.
 */
export function priceAtStart(obs, i) {
  if (obs.open[i] === obs.open[i]) return obs.open[i];
  for (let j = i - 1; j >= 0 && i - j <= CARRY_LIMIT_HOURS; j--) {
    if (obs.close[j] === obs.close[j]) return obs.close[j];
  }
  return NaN;
}

/**
 * Stop map over every entry hour that has a full holding window inside the data.
 * stopPct: 0.2 means a stop 20 percent below entry. holdHours: window length in hours.
 *
 * A stop is "hit" when any candle in the window has a low at or below entry * (1 - stopPct).
 * For the first such candle, `below` = max(0, (level - close) / level): how far under the stop level it closed.
 * `gapped` counts hits where that candle already opened at or below the level (the stop could not have
 * filled at its level at all).
 *
 * Returns { cells: 168 x { slot, n, hits, rate, medianBelow, worstBelow, gapped }, all: {same fields} }.
 */
export function stopMap(obs, stopPct, holdHours) {
  const cellN = new Int32Array(168);
  const cellHits = new Int32Array(168);
  const cellGapped = new Int32Array(168);
  const cellBelow = Array.from({ length: 168 }, () => []);
  let allN = 0;
  let allHits = 0;
  let allGapped = 0;
  const allBelow = [];

  for (let i = 0; i + holdHours <= obs.n; i++) {
    const entry = priceAtStart(obs, i);
    if (!(entry > 0)) continue;
    const level = entry * (1 - stopPct);
    const s = obs.slot[i];
    cellN[s]++;
    allN++;
    for (let j = i; j < i + holdHours; j++) {
      const lo = obs.low[j];
      if (lo === lo && lo <= level) {
        const below = Math.max(0, (level - obs.close[j]) / level);
        cellHits[s]++;
        allHits++;
        cellBelow[s].push(below);
        allBelow.push(below);
        if (obs.open[j] <= level) {
          cellGapped[s]++;
          allGapped++;
        }
        break;
      }
    }
  }

  const finish = (slot, n, hits, gapped, belows) => {
    belows.sort((a, b) => a - b);
    return {
      slot,
      n,
      hits,
      rate: n ? hits / n : NaN,
      medianBelow: belows.length ? medianSorted(belows) : NaN,
      worstBelow: belows.length ? belows[belows.length - 1] : NaN,
      gapped,
    };
  };
  const cells = [];
  for (let s = 0; s < 168; s++) cells.push(finish(s, cellN[s], cellHits[s], cellGapped[s], cellBelow[s]));
  return { cells, all: finish(-1, allN, allHits, allGapped, allBelow), stopPct, holdHours };
}

export const STOP_OPTIONS = [0.05, 0.1, 0.2, 0.3];
export const HOLD_OPTIONS = [4, 8, 12, 24];
export const MEANINGFUL_HITS = 20;

/**
 * The first view of the stop map: the smallest stop distance, and for it the shortest holding time, at which
 * the stop was touched at least MEANINGFUL_HITS times over the history. If no setting gets there, the setting
 * with the most hits (the tightest stop held longest), and `enough` is false.
 */
export function pickStopDefault(obs) {
  let best = { stop: STOP_OPTIONS[0], hold: HOLD_OPTIONS[HOLD_OPTIONS.length - 1], hits: -1, enough: false };
  for (const stop of STOP_OPTIONS) {
    for (const hold of HOLD_OPTIONS) {
      const hits = stopMap(obs, stop, hold).all.hits;
      if (hits >= MEANINGFUL_HITS) return { stop, hold, hits, enough: true };
      if (hits > best.hits || (hits === best.hits && stop === best.stop)) best = { stop, hold, hits, enough: false };
    }
  }
  return best;
}
