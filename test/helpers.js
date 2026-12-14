import { mulberry32 } from '../public/js/lib/stats.js';

// 2026-01-05 is a Monday. All synthetic data starts at Monday 00:00 UTC.
export const MONDAY = Date.UTC(2026, 0, 5) / 1000;

/**
 * Synthetic hourly candles. fn({ i, utcHour, dow, week, rand }) returns { v, range, wick } or null for "no trades".
 * Price is flat at 1 so only the chosen measures vary.
 */
export function synth(weeks, fn, seed = 7, start = MONDAY) {
  const rand = mulberry32(seed);
  const rows = [];
  for (let i = 0; i < weeks * 168; i++) {
    const t = start + i * 3600;
    const hourOfWeek = i % 168;
    const out = fn({ i, utcHour: hourOfWeek % 24, dow: Math.floor(hourOfWeek / 24), week: Math.floor(i / 168), rand });
    if (!out) continue;
    const o = 1;
    const l = o * (1 - out.wick);
    const h = l * (1 + out.range);
    rows.push([t, o, Math.max(h, o), l, o, out.v]);
  }
  return { rows, now: start + weeks * 168 * 3600 + 1800 };
}

export const lognormal = (rand, sigma = 0.6) => {
  const u1 = Math.max(rand(), 1e-12);
  const u2 = rand();
  return Math.exp(sigma * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2));
};
