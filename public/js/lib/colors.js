// The depth ramp and how cell values are mapped onto it. One blue, shallow to deep, low to high.

export const RAMP = ['#CDE2EA', '#A6CCDA', '#72A9C6', '#2E7AA3', '#145283', '#082F55'];
export const INK = '#0E2B3F';
export const PAGE = '#F2F6F5';
export const AMBER = '#B3146B'; // the chart magenta (name kept so imports keep working)

/** Whether text on a ramp step should be white (true) or ink (false). Steps 0..2 are light. */
export const lightText = (bin) => bin >= 3;

/**
 * Builds a function value -> bin (0..5) for a set of cell medians.
 * Volume is spread out on a log scale (it spans orders of magnitude); range and wick are linear.
 * The scale runs from the smallest median to the 95th percentile, so one huge hour cannot flatten all others.
 */
export function makeScale(values, measure) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return () => 0;
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
  const lo0 = v[0];
  const hi0 = q(0.95);
  const med = q(0.5);
  const scale = med > 0 ? med : 1;
  const f = measure === 'volume' ? (x) => Math.log1p(Math.max(0, x) / scale) : (x) => x;
  const lo = f(lo0);
  const hi = f(hi0);
  return (x) => {
    if (!Number.isFinite(x)) return 0;
    if (hi <= lo) return 2;
    const t = (f(x) - lo) / (hi - lo);
    return Math.max(0, Math.min(5, Math.floor(t * 6)));
  };
}

/** Hatched cells never use a line paler than the fourth ramp step, so the uncertain area stays readable (3:1) on the page colour. */
export const hatchColor = (bin) => RAMP[Math.max(bin, 3)];
/** Pale steps get thinner lines, so the level is still told by the hatch, not only by its colour. */
export const hatchWidth = (bin) => [1.1, 1.4, 1.7, 1.8, 1.9, 2][bin];
