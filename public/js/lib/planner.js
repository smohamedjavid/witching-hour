// Exit planner and quiet-stretch finder. They work on local hours of the day.

import { hourOfDayStats } from './hourweek.js';

export const WARN_SHARE = 0.03; // an order above 3 percent of a typical hour's volume gets a plain warning
export const STRONG_SHARE = 0.1;

/** True when clock hour h (0..23) is inside the awake span from `from` up to, not including, `to`. from == to means all day. */
export function isAwake(h, from, to) {
  if (from === to) return true;
  return from < to ? h >= from && h < to : h >= from || h < to;
}

/** Hours of the span in order, wrapping past midnight. */
export function awakeHours(from, to) {
  const out = [];
  for (let k = 0; k < 24; k++) {
    const h = (from + k) % 24;
    if (isAwake(h, from, to)) out.push(h);
    else if (from !== to) break;
  }
  return out;
}

/** Share of a typical hour's volume that the order would be. Infinity when a typical hour has no volume. */
export function orderShare(orderUsd, typicalVolume) {
  if (!(orderUsd > 0)) return 0;
  if (!(typicalVolume > 0)) return Infinity;
  return orderUsd / typicalVolume;
}

export function warningLevel(share) {
  if (share >= STRONG_SHARE) return 'strong';
  if (share >= WARN_SHARE) return 'warn';
  return 'none';
}

function windowsOf(hours, len) {
  // Runs of `len` consecutive hours that are all in `hours` (a set of hour numbers, possibly wrapping).
  const set = new Set(hours);
  const out = [];
  for (const start of hours) {
    const w = [];
    for (let k = 0; k < len; k++) {
      const h = (start + k) % 24;
      if (!set.has(h)) break;
      w.push(h);
    }
    if (w.length === len) out.push(w);
  }
  return out;
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

/**
 * Exit planner for one day type.
 * awakeFrom/awakeTo: local clock hours. orderUsd: rough order size.
 * Compares the busiest and the quietest stretch of up to three consecutive waking hours, by typical volume.
 * Returns null when there is nothing to compare.
 */
export function planExit(obs, dayType, awakeFrom, awakeTo, orderUsd, windowLen = 3) {
  const hod = hourOfDayStats(obs, dayType);
  const hours = awakeHours(awakeFrom, awakeTo);
  if (!hours.length) return null;
  const rows = hod.map((r) => ({
    hour: r.hour,
    awake: isAwake(r.hour, awakeFrom, awakeTo),
    volume: r.volume,
    range: r.range,
    wick: r.wick,
    nTotal: r.nTotal,
    n: r.n,
    share: orderShare(orderUsd, r.volume),
  }));
  const len = Math.min(windowLen, hours.length);
  const wins = windowsOf(hours, len)
    .map((w) => ({
      hours: w,
      start: w[0],
      end: (w[w.length - 1] + 1) % 24,
      volume: mean(w.map((h) => (Number.isFinite(hod[h].volume) ? hod[h].volume : 0))),
      range: mean(w.map((h) => hod[h].range).filter(Number.isFinite)),
      known: w.every((h) => Number.isFinite(hod[h].volume)),
    }))
    .filter((w) => w.known);
  if (wins.length < 2) return { dayType, rows, best: null, worst: null, ratio: NaN, len };
  let best = wins[0];
  let worst = wins[0];
  for (const w of wins) {
    if (w.volume > best.volume) best = w;
    if (w.volume < worst.volume) worst = w;
  }
  best.share = orderShare(orderUsd, best.volume);
  worst.share = orderShare(orderUsd, worst.volume);
  return { dayType, rows, best, worst, ratio: worst.volume > 0 ? best.volume / worst.volume : Infinity, len };
}

/**
 * Quietest stretch of `len` consecutive clock hours (wrapping past midnight) by typical volume,
 * pooling all days. Returns { start, len, volume, busiestVolume, ratio } or null.
 */
export function quietestStretch(obs, len = 3) {
  const hod = hourOfDayStats(obs, 'all');
  if (hod.some((r) => !Number.isFinite(r.volume))) return null;
  let best = null;
  let busiest = null;
  for (let start = 0; start < 24; start++) {
    const vols = [];
    for (let k = 0; k < len; k++) vols.push(hod[(start + k) % 24].volume);
    const v = mean(vols);
    if (!best || v < best.volume) best = { start, len, volume: v };
    if (!busiest || v > busiest.volume) busiest = { start, len, volume: v };
  }
  return { ...best, busiestStart: busiest.start, busiestVolume: busiest.volume, ratio: best.volume > 0 ? busiest.volume / best.volume : Infinity };
}
