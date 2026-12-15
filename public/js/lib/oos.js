// The out-of-sample check: does the weekly pattern found in the earlier weeks show up again in the later ones?
//
// Split the weeks in time. Build the 168-cell profile (median per hour of the week) for the earlier half and for the
// later half. The statistic is the Spearman rank correlation between the two profiles over the cells that have a median
// in both. Its null comes from the same idea as the shuffle test: if the hour of the week meant nothing, the hours of
// each later week could be dealt out again at random. So we shuffle the later half's hours inside each week, rebuild its
// profile and correlate it with the (fixed) earlier profile, many times. The pattern "held" when the real correlation is
// positive and at most 5 percent of the shuffles reached it (p <= 0.05, one-sided, with the (k + 1) / (N + 1) rule).
// Because the shuffles are exchangeable under the null, a series with no weekly pattern passes in about 5 percent of runs.

import { MIN_CELL_N, valuesOf } from './hourweek.js';
import { mulberry32, shuffleRange, medianSorted, quantile } from './stats.js';

export const MIN_OOS_WEEKS = 8; // four weeks in each half
export const MIN_HALF_HOURS = 4 * 168;
export const OOS_SHUFFLES = 1000;
export const OOS_ALPHA = 0.05;
export const MIN_COMMON_CELLS = 84; // at least half of the 168 cells must have a median in both halves

/** Rank with ties given their average rank. Returns a Float64Array in input order. */
export function ranks(values) {
  const n = values.length;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a] - values[b]);
  const out = new Float64Array(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && values[idx[j + 1]] === values[idx[i]]) j++;
    const r = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k]] = r;
    i = j + 1;
  }
  return out;
}

/** Spearman rank correlation of two equal-length arrays. NaN when either side is constant or there are fewer than 3 pairs. */
export function spearman(x, y) {
  const n = x.length;
  if (n < 3 || y.length !== n) return NaN;
  const rx = ranks(x);
  const ry = ranks(y);
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += rx[i];
    my += ry[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx;
    const b = ry[i] - my;
    sxy += a * b;
    sxx += a * a;
    syy += b * b;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
}

/** The hour index where the later half starts: the week boundary nearest the middle of the history. */
export function splitIndex(obs) {
  const ws = obs.weekStart;
  const weeks = ws.length - 1;
  if (weeks < 2) return -1;
  return ws[Math.max(1, Math.min(weeks - 1, Math.round(weeks / 2)))];
}

/**
 * Run the check for one measure.
 * opts: { shuffles = 1000, seed = 1, minN = 3, alpha = 0.05, profiles = false } (profiles: also return the two 168-cell profiles, for the chart)
 * status: 'insufficient' (fewer than 8 full weeks, or a half with fewer than 4 weeks of hours, or too few shared cells)
 * or 'ok'. When ok: rho, threshold (the 95th percentile of the shuffled correlations), p, k, held, and the week counts.
 */
export function outOfSample(obs, measure, opts = {}) {
  const shuffles = Math.max(1, opts.shuffles ?? OOS_SHUFFLES);
  const seed = opts.seed ?? 1;
  const minN = opts.minN ?? MIN_CELL_N;
  const alpha = opts.alpha ?? OOS_ALPHA;
  const base = { measure, shuffles, seed, alpha, weeksFull: obs.weeksFull };
  if (obs.weeksFull < MIN_OOS_WEEKS) return { ...base, status: 'insufficient', reason: 'weeks' };
  const split = splitIndex(obs);
  if (split < MIN_HALF_HOURS || obs.n - split < MIN_HALF_HOURS) return { ...base, status: 'insufficient', reason: 'weeks' };

  const vals = valuesOf(obs, measure);
  const slotObs = obs.slot;
  const perSlot = new Int32Array(168);
  for (let i = 0; i < obs.n; i++) perSlot[slotObs[i]]++;
  let cap = 1;
  for (let s = 0; s < 168; s++) if (perSlot[s] > cap) cap = perSlot[s];
  const buf = new Float64Array(168 * cap);
  const cnt = new Int32Array(168);

  function profile(slots, from, to, out) {
    cnt.fill(0);
    for (let i = from; i < to; i++) {
      const v = vals[i];
      if (v === v) {
        const s = slots[i];
        buf[s * cap + cnt[s]++] = v;
      }
    }
    for (let s = 0; s < 168; s++) {
      const c = cnt[s];
      if (c < minN) {
        out[s] = NaN;
        continue;
      }
      const sub = buf.subarray(s * cap, s * cap + c);
      sub.sort();
      out[s] = medianSorted(sub);
    }
  }

  const early = new Float64Array(168);
  const late = new Float64Array(168);
  profile(slotObs, 0, split, early);
  profile(slotObs, split, obs.n, late);

  const xs = [];
  const ys = [];
  function rhoOf(a, b) {
    xs.length = 0;
    ys.length = 0;
    for (let s = 0; s < 168; s++) {
      if (a[s] === a[s] && b[s] === b[s]) {
        xs.push(a[s]);
        ys.push(b[s]);
      }
    }
    return xs.length >= MIN_COMMON_CELLS ? spearman(xs, ys) : NaN;
  }

  const rho = rhoOf(early, late);
  const common = xs.length;
  const weeksEarly = Math.round(split / 168);
  const weeksLate = Math.round((obs.n - split) / 168);
  if (common < MIN_COMMON_CELLS) return { ...base, status: 'insufficient', reason: 'cells', weeksEarly, weeksLate };
  if (!Number.isFinite(rho)) {
    // one side has no variation at all (for example a pool that never trades in most hours): nothing to repeat
    return { ...base, status: 'ok', rho: 0, threshold: NaN, p: 1, k: shuffles, held: false, flat: true, weeksEarly, weeksLate, cells: common };
  }

  const rand = mulberry32(seed);
  const work = Int16Array.from(slotObs);
  const ws = obs.weekStart;
  let firstWeek = 0;
  while (firstWeek + 1 < ws.length && ws[firstWeek] < split) firstWeek++;
  const row = new Float64Array(168);
  const nulls = new Float64Array(shuffles);
  let k = 0;
  for (let b = 0; b < shuffles; b++) {
    for (let w = firstWeek; w + 1 < ws.length; w++) shuffleRange(work, ws[w], ws[w + 1], rand);
    profile(work, split, obs.n, row);
    const r = rhoOf(early, row);
    nulls[b] = Number.isFinite(r) ? r : 0;
    if (nulls[b] >= rho) k++;
  }
  const p = (k + 1) / (shuffles + 1);
  return {
    ...base,
    status: 'ok',
    rho,
    threshold: quantile(nulls, 1 - alpha),
    p,
    k,
    held: rho > 0 && p <= alpha,
    weeksEarly,
    weeksLate,
    cells: common,
    ...(opts.profiles ? { profiles: { early: Array.from(early), late: Array.from(late) } } : {}),
  };
}
