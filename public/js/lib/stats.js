// Small statistics helpers. Pure functions, no dependencies.

/** Median of a numeric array that is already sorted ascending. Returns NaN when empty. */
export function medianSorted(sorted, from = 0, to = sorted.length) {
  const n = to - from;
  if (n <= 0) return NaN;
  const mid = from + (n >> 1);
  return n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median of any array of numbers. NaN values are ignored. Returns NaN when nothing is left. */
export function median(values) {
  const a = Float64Array.from(Array.from(values).filter((v) => Number.isFinite(v)));
  a.sort();
  return medianSorted(a);
}

/** Quantile with linear interpolation (the same convention as numpy's default). NaN ignored. */
export function quantile(values, q) {
  const a = Float64Array.from(Array.from(values).filter((v) => Number.isFinite(v)));
  if (!a.length) return NaN;
  a.sort();
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

/** Seeded random number generator (mulberry32). Same seed, same sequence, on every machine. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Turn any string into a 32-bit seed. */
export function seedFromString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** In-place Fisher-Yates shuffle of arr[from..to) using the given random function. */
export function shuffleRange(arr, from, to, rand) {
  for (let i = to - 1; i > from; i--) {
    const j = from + Math.floor(rand() * (i - from + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
}
