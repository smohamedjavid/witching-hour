// One combined week for a wallet: for every hour of the week, how much of what the wallet holds is in a thin hour.
// A token's hour is thin when its median volume there is at most half of the token's own typical hour, or when the
// shuffle test marked that hour reliably low. Each token counts by its value. Pure functions over cell lists.

import { median } from './stats.js';

export const THIN_RATIO = 0.5;
export const MIN_WEIGHT_SHARE = 0.5; // a combined hour is marked solid when tokens worth at least this share of the value have it as a real thin hour

/** cells: 168 x { median, nodata, standout } for volume. Returns { thin: Uint8Array, real: Uint8Array, typical }. */
export function thinFlags(cells) {
  const typical = median(cells.filter((c) => !c.nodata).map((c) => c.median));
  const thin = new Uint8Array(168);
  const real = new Uint8Array(168);
  cells.forEach((c, i) => {
    if (c.nodata) return;
    real[i] = c.standout === 'low' ? 1 : 0;
    thin[i] = real[i] || (typical > 0 && c.median <= THIN_RATIO * typical) ? 1 : 0;
  });
  return { thin, real, typical };
}

/**
 * tokens: [{ value, cells }] (value in US dollars, more than zero).
 * Returns { total, cells (168 x { bin, solid, standout, nodata, share, realShare }), hours, stretch }.
 * hours = number of hours of the week in which most of the value is thin.
 * stretch = the three consecutive hours of the day with the highest average thin share, over all days.
 */
export function combineWeek(tokens) {
  const total = tokens.reduce((a, t) => a + t.value, 0);
  const flags = tokens.map((t) => thinFlags(t.cells));
  const cells = [];
  let hours = 0;
  for (let s = 0; s < 168; s++) {
    let share = 0;
    let realShare = 0;
    let any = false;
    tokens.forEach((t, i) => {
      if (!t.cells[s].nodata) any = true;
      if (flags[i].thin[s]) share += t.value / total;
      if (flags[i].real[s]) realShare += t.value / total;
    });
    if (share > 0.5) hours++;
    const solid = realShare >= MIN_WEIGHT_SHARE;
    cells.push({ bin: Math.min(5, Math.round(share * 5)), solid, standout: solid ? 'low' : null, nodata: !any, share, realShare });
  }
  let best = null;
  for (let st = 0; st < 24; st++) {
    let sum = 0;
    let rsum = 0;
    for (let k = 0; k < 3; k++) {
      for (let d = 0; d < 7; d++) {
        sum += cells[d * 24 + ((st + k) % 24)].share;
        rsum += cells[d * 24 + ((st + k) % 24)].realShare;
      }
    }
    const avg = sum / 21;
    if (!best || avg > best.share) best = { start: st, share: avg, realShare: rsum / 21 };
  }
  return { total, cells, hours, stretch: best };
}
