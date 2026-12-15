// How one hour of the week compares with the pool's typical hour. Pure.
// "Median" here is the median of the 168 hour-of-week medians (empty hours left out): the middle hour of the week.

/** Median of the finite numbers in `values`, or NaN if there are none. */
export function medianOf(values) {
  const a = values.filter((v) => Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/**
 * value against med. Returns { dir: 'above' | 'below' | 'same', times } where times is always >= 1 (how many times
 * larger or smaller), or null when it cannot be said (no median, or a median of zero).
 * Within 15% either way counts as the same.
 */
export function vsMedian(value, med) {
  if (!Number.isFinite(value) || !Number.isFinite(med) || !(med > 0)) return null;
  if (value === 0) return { dir: 'below', times: Infinity };
  const r = value / med;
  if (r >= 1.15) return { dir: 'above', times: r };
  if (r <= 1 / 1.15) return { dir: 'below', times: 1 / r };
  return { dir: 'same', times: 1 };
}

/** "2.7x below the pool's median hour", "1.4x above ...", "about the pool's median hour". */
export function vsMedianText(value, med, fmtMed) {
  const v = vsMedian(value, med);
  if (!v) return '';
  if (v.dir === 'same') return `about the pool’s median hour (${fmtMed(med)})`;
  const t = v.times === Infinity ? 'no trades, against' : v.times < 10 ? `${Math.round(v.times * 10) / 10}x ${v.dir}` : `${Math.round(v.times)}x ${v.dir}`;
  return v.times === Infinity ? `no trades in a typical hour here, against a median of ${fmtMed(med)}` : `${t} the pool’s median hour (${fmtMed(med)})`;
}
