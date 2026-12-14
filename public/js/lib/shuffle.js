// The shuffle test: is the hour-of-week pattern bigger than chance?
//
// Null idea: inside any one week, it does not matter which hour is which. So we keep every week's
// values together, deal them out again to random hours of that same week, and rebuild the 7 x 24
// table of medians. Doing that many times shows how big a gap between the busiest and the quietest
// hour you get from luck alone (weeks stay as busy as they were, so a hot week cannot fake a pattern).
//
// Two answers come out of the same shuffles:
//   1. One p-value for the whole picture: how often was the busiest-minus-quietest gap in the shuffles
//      at least as large as the real one.
//   2. For each of the 168 hours, whether it stands out after allowing for 168 looks at once.
//      Correction used: the max-statistic ("max-T", Westfall and Young). Each hour's median is turned into a
//      z-score against its own shuffled medians. An hour stands out only if its |z| is larger than the largest
//      |z| any hour reached in 95 percent of the shuffles. That keeps the chance of a false flag anywhere on the
//      whole chart at 5 percent.

import { MIN_CELL_N, MIN_FULL_WEEKS, valuesOf } from './hourweek.js';
import { mulberry32, shuffleRange, medianSorted, quantile } from './stats.js';

export const DEFAULT_SHUFFLES = 1000;
export const ALPHA = 0.05;
export const FDR = 0.1; // single hours are marked with the Benjamini-Hochberg rule at this false discovery rate

/**
 * Benjamini-Hochberg false discovery control. pvals: array (NaN entries are skipped and never flagged).
 * Returns { flags, qvalues } in the input order. flags[i] is true when hour i is flagged at rate q.
 * Rule: sort the m p-values; find the largest rank k with p(k) <= q * k / m; flag every p up to rank k.
 */
export function benjaminiHochberg(pvals, q = FDR) {
  const idx = [];
  pvals.forEach((p, i) => {
    if (p === p) idx.push(i);
  });
  idx.sort((a, b) => pvals[a] - pvals[b]);
  const m = idx.length;
  let kmax = 0;
  idx.forEach((i, r) => {
    if (pvals[i] <= (q * (r + 1)) / m) kmax = r + 1;
  });
  const flags = pvals.map(() => false);
  const qvalues = pvals.map(() => NaN);
  let running = 1;
  for (let r = m - 1; r >= 0; r--) {
    running = Math.min(running, (pvals[idx[r]] * m) / (r + 1));
    qvalues[idx[r]] = running;
    if (r < kmax) flags[idx[r]] = true;
  }
  return { flags, qvalues };
}

/**
 * Run the test for one measure.
 * opts: { shuffles = 1000, seed = 1, minN = 3, alpha = 0.05 }
 * Returns { measure, status, ... }. status is 'insufficient' (fewer than 4 full weeks) or 'ok'.
 */
export function shuffleTest(obs, measure, opts = {}) {
  const shuffles = Math.max(1, opts.shuffles ?? DEFAULT_SHUFFLES);
  const seed = opts.seed ?? 1;
  const minN = opts.minN ?? MIN_CELL_N;
  const alpha = opts.alpha ?? ALPHA;

  const base = {
    measure,
    shuffles,
    seed,
    alpha,
    weeksFull: obs.weeksFull,
    correction: 'Benjamini-Hochberg false discovery control at 10% over the hours with a median',
  };
  if (obs.weeksFull < MIN_FULL_WEEKS) return { ...base, status: 'insufficient' };

  const vals = valuesOf(obs, measure);
  const n = obs.n;
  const slotObs = obs.slot;

  // Capacity per cell: the most hours any cell can ever hold.
  const perSlot = new Int32Array(168);
  for (let i = 0; i < n; i++) perSlot[slotObs[i]]++;
  let cap = 1;
  for (let s = 0; s < 168; s++) if (perSlot[s] > cap) cap = perSlot[s];
  const buf = new Float64Array(168 * cap);
  const cnt = new Int32Array(168);

  function medians(slots, out) {
    cnt.fill(0);
    for (let i = 0; i < n; i++) {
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

  function gapOf(row) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let s = 0; s < 168; s++) {
      const m = row[s];
      if (m === m) {
        if (m < lo) lo = m;
        if (m > hi) hi = m;
      }
    }
    return hi >= lo ? hi - lo : NaN;
  }

  const observed = new Float64Array(168);
  medians(slotObs, observed);
  const observedGap = gapOf(observed);
  if (!Number.isFinite(observedGap)) return { ...base, status: 'insufficient' };

  const rand = mulberry32(seed);
  const work = Int16Array.from(slotObs);
  const all = new Float64Array(shuffles * 168);
  const gaps = new Float64Array(shuffles);
  const row = new Float64Array(168);
  const ws = obs.weekStart;
  for (let b = 0; b < shuffles; b++) {
    for (let w = 0; w + 1 < ws.length; w++) shuffleRange(work, ws[w], ws[w + 1], rand);
    medians(work, row);
    all.set(row, b * 168);
    gaps[b] = gapOf(row);
  }

  let k = 0;
  for (let b = 0; b < shuffles; b++) if (gaps[b] >= observedGap) k++;
  const p = (k + 1) / (shuffles + 1);

  // Per-cell null mean and spread, then z-scores.
  const mean = new Float64Array(168);
  const sd = new Float64Array(168);
  for (let s = 0; s < 168; s++) {
    let c = 0;
    let sum = 0;
    let sq = 0;
    for (let b = 0; b < shuffles; b++) {
      const v = all[b * 168 + s];
      if (v === v) {
        c++;
        sum += v;
        sq += v * v;
      }
    }
    if (c >= 2) {
      mean[s] = sum / c;
      const variance = Math.max(0, sq / c - mean[s] * mean[s]) * (c / (c - 1));
      sd[s] = Math.sqrt(variance);
    } else {
      mean[s] = NaN;
      sd[s] = 0;
    }
  }
  const z = (s, v) => (v === v && sd[s] > 1e-12 && mean[s] === mean[s] ? (v - mean[s]) / sd[s] : 0);

  const maxAbs = new Float64Array(shuffles);
  for (let b = 0; b < shuffles; b++) {
    let m = 0;
    for (let s = 0; s < 168; s++) {
      const a = Math.abs(z(s, all[b * 168 + s]));
      if (a > m) m = a;
    }
    maxAbs[b] = m;
  }
  const maxSorted = Float64Array.from(maxAbs).sort();

  const cells = [];
  for (let s = 0; s < 168; s++) {
    const m = observed[s];
    const zs = z(s, m);
    let ge = 0;
    let own = 0;
    for (let b = 0; b < shuffles; b++) {
      if (maxAbs[b] >= Math.abs(zs)) ge++;
      if (Math.abs(z(s, all[b * 168 + s])) >= Math.abs(zs)) own++;
    }
    const adjP = m === m ? (ge + 1) / (shuffles + 1) : NaN;
    const rawP = m === m ? (own + 1) / (shuffles + 1) : NaN;
    cells.push({
      rawP,
      slot: s,
      median: m,
      z: zs,
      adjP,
      strict: adjP <= alpha, // survives the stricter max-statistic correction (family-wise 5%)
      standout: null,
    });
  }
  const bh = benjaminiHochberg(cells.map((c) => c.rawP), FDR);
  cells.forEach((c, i) => {
    c.q = bh.qvalues[i];
    c.standout = bh.flags[i] ? (c.z > 0 ? 'high' : 'low') : null;
  });

  let lo = Infinity;
  let hi = -Infinity;
  for (const c of cells) {
    if (c.median === c.median) {
      if (c.median < lo) lo = c.median;
      if (c.median > hi) hi = c.median;
    }
  }

  const verdict = p < 0.01 ? 'real' : p < alpha ? 'likely' : 'noise';
  return {
    ...base,
    status: 'ok',
    verdict,
    observedGap,
    minMedian: lo,
    maxMedian: hi,
    k, // shuffles whose gap was at least as large as the real one
    p,
    shuffleGapMedian: quantile(gaps, 0.5),
    shuffleGap95: quantile(gaps, 0.95),
    gaps: Array.from(gaps),
    maxZ95: quantile(maxSorted, 1 - alpha),
    cells,
    standoutCount: cells.filter((c) => c.standout).length,
    highCount: cells.filter((c) => c.standout === 'high').length,
    lowCount: cells.filter((c) => c.standout === 'low').length,
    strictCount: cells.filter((c) => c.strict).length,
    fdr: FDR,
  };
}

/** Plain-words sentence for a p-value, as counted by the shuffles. */
export function pWords(res) {
  if (res.status !== 'ok') return '';
  const { k, shuffles } = res;
  const nf = (x) => x.toLocaleString('en-US');
  if (k === 0) return `A gap this large showed up in none of ${nf(shuffles)} shuffles.`;
  const frac = k / shuffles;
  if (frac < 0.01) return `A gap this large shows up in fewer than 1 in 100 shuffles (${nf(k)} of ${nf(shuffles)}).`;
  if (frac < 0.05) return `A gap this large shows up in fewer than 1 in 20 shuffles (${nf(k)} of ${nf(shuffles)}).`;
  const oneIn = Math.round(1 / frac);
  if (oneIn <= 1) return `A gap this large shows up in most shuffles (${nf(k)} of ${nf(shuffles)}), so luck alone easily produces it.`;
  return `A gap this large shows up in about 1 in ${oneIn} shuffles (${nf(k)} of ${nf(shuffles)}), so luck alone could produce it.`;
}
