// Turns hourly candles into one observation per clock hour, then into the 7 x 24 hour-of-week picture.
//
// A candle is [t, open, high, low, close, volumeUsd] with t in unix seconds at the start of the hour.
// The data source leaves out hours with no trades. We keep those hours as observations:
//   volume = 0, and no range or wick (NaN), so they count for volume but not for range or wick.

import { localParts } from './time.js';
import { medianSorted } from './stats.js';

export const HOUR = 3600;
export const MIN_CELL_N = 3; // a cell with fewer observations than this shows no value
export const MIN_FULL_WEEKS = 4; // fewer full weeks than this: no verdict
export const STALE_AFTER_HOURS = 48; // a pool whose last trade is older than this has stopped trading

export const MEASURES = ['volume', 'range', 'wick'];

/**
 * Build the observation table.
 * candles: rows [t,o,h,l,c,v], any order. nowSec: current time in unix seconds.
 * Only complete hours are used: the hour in progress is dropped.
 * Coverage runs from the first candle to the last complete hour, unless the pool stopped trading
 * more than 48 hours before that, in which case it ends at the last candle (and `stale` is true).
 */
export function buildObservations(candles, zone, nowSec) {
  const rows = [];
  const seen = new Set();
  for (const c of candles) {
    if (!Array.isArray(c) || c.length < 6) continue;
    const t = Math.floor(c[0] / HOUR) * HOUR;
    if (seen.has(t)) continue;
    if (t + HOUR > nowSec) continue; // hour still open
    const [o, h, l, cl, v] = [c[1], c[2], c[3], c[4], c[5]].map(Number);
    if (![o, h, l, cl, v].every(Number.isFinite) || o <= 0 || l <= 0 || h < l) continue;
    seen.add(t);
    rows.push({ t, o, h, l, c: cl, v });
  }
  rows.sort((a, b) => a.t - b.t);
  if (!rows.length) return emptyObs(zone);

  const t0 = rows[0].t;
  const lastComplete = Math.floor(nowSec / HOUR) * HOUR - HOUR;
  const lastCandle = rows[rows.length - 1].t;
  const stale = lastComplete - lastCandle > STALE_AFTER_HOURS * HOUR;
  const tEnd = stale ? lastCandle : Math.max(lastCandle, lastComplete);
  const n = Math.round((tEnd - t0) / HOUR) + 1;

  const slot = new Int16Array(n);
  const hour = new Int8Array(n);
  const dow = new Int8Array(n);
  const weekIdx = new Int32Array(n);
  const vol = new Float64Array(n);
  const range = new Float64Array(n).fill(NaN);
  const wick = new Float64Array(n).fill(NaN);
  const open = new Float64Array(n).fill(NaN);
  const high = new Float64Array(n).fill(NaN);
  const low = new Float64Array(n).fill(NaN);
  const close = new Float64Array(n).fill(NaN);

  for (const r of rows) {
    const i = Math.round((r.t - t0) / HOUR);
    if (i < 0 || i >= n) continue;
    vol[i] = r.v;
    range[i] = r.h / r.l - 1;
    wick[i] = 1 - r.l / r.o;
    open[i] = r.o;
    high[i] = r.h;
    low[i] = r.l;
    close[i] = r.c;
  }

  const weekStart = [];
  let lastKey = null;
  let w = -1;
  for (let i = 0; i < n; i++) {
    const p = localParts(t0 + i * HOUR, zone);
    slot[i] = p.dow * 24 + p.hour;
    hour[i] = p.hour;
    dow[i] = p.dow;
    const key = p.dayNum - p.dow;
    if (key !== lastKey) {
      w++;
      weekStart.push(i);
      lastKey = key;
    }
    weekIdx[i] = w;
  }
  weekStart.push(n);

  return {
    zone,
    t0,
    n,
    tEnd,
    stale,
    tradedHours: rows.length,
    weeksFull: Math.floor(n / 168),
    spanDays: n / 24,
    slot,
    hour,
    dow,
    weekIdx,
    weekStart, // length = weeks + 1, indices into the hour arrays
    vol,
    range,
    wick,
    open,
    high,
    low,
    close,
  };
}

function emptyObs(zone) {
  return {
    zone,
    t0: 0,
    n: 0,
    tEnd: 0,
    stale: false,
    tradedHours: 0,
    weeksFull: 0,
    spanDays: 0,
    slot: new Int16Array(0),
    hour: new Int8Array(0),
    dow: new Int8Array(0),
    weekIdx: new Int32Array(0),
    weekStart: [0],
    vol: new Float64Array(0),
    range: new Float64Array(0),
    wick: new Float64Array(0),
    open: new Float64Array(0),
    high: new Float64Array(0),
    low: new Float64Array(0),
    close: new Float64Array(0),
  };
}

export function valuesOf(obs, measure) {
  if (measure === 'volume') return obs.vol;
  if (measure === 'range') return obs.range;
  if (measure === 'wick') return obs.wick;
  throw new Error('Unknown measure: ' + measure);
}

/**
 * Median per hour-of-week cell for one measure.
 * Returns 168 objects: { slot, n, nTotal, median }.
 * n = observations that carry a value (hours with trades, for range and wick), nTotal = hours that fell in the cell.
 * median is NaN when n < MIN_CELL_N.
 */
export function cellStats(obs, measure, minN = MIN_CELL_N) {
  const vals = valuesOf(obs, measure);
  const buckets = Array.from({ length: 168 }, () => []);
  const totals = new Int32Array(168);
  for (let i = 0; i < obs.n; i++) {
    totals[obs.slot[i]]++;
    const v = vals[i];
    if (v === v) buckets[obs.slot[i]].push(v);
  }
  return buckets.map((b, s) => {
    b.sort((x, y) => x - y);
    return {
      slot: s,
      n: b.length,
      nTotal: totals[s],
      median: b.length >= minN ? medianSorted(b) : NaN,
    };
  });
}

/**
 * Median per local hour of day (0..23), pooling the days of the chosen day type.
 * dayType: 'all' | 'weekday' (Mon-Fri) | 'weekend' (Sat, Sun).
 * Returns 24 objects { hour, n, nTotal, volume, range, wick } with medians (NaN when fewer than MIN_CELL_N values).
 */
export function hourOfDayStats(obs, dayType = 'all', minN = MIN_CELL_N) {
  const out = [];
  for (let h = 0; h < 24; h++) out.push({ hour: h, vols: [], ranges: [], wicks: [], nTotal: 0 });
  for (let i = 0; i < obs.n; i++) {
    const wk = obs.dow[i] < 5;
    if (dayType === 'weekday' && !wk) continue;
    if (dayType === 'weekend' && wk) continue;
    const o = out[obs.hour[i]];
    o.nTotal++;
    o.vols.push(obs.vol[i]);
    if (obs.range[i] === obs.range[i]) o.ranges.push(obs.range[i]);
    if (obs.wick[i] === obs.wick[i]) o.wicks.push(obs.wick[i]);
  }
  const med = (a) => {
    if (a.length < minN) return NaN;
    a.sort((x, y) => x - y);
    return medianSorted(a);
  };
  return out.map((o) => ({
    hour: o.hour,
    nTotal: o.nTotal,
    n: o.ranges.length,
    volume: med(o.vols),
    range: med(o.ranges),
    wick: med(o.wicks),
  }));
}

/** Share of clock hours in the coverage with no trades at all. */
export function silentShare(obs) {
  return obs.n ? 1 - obs.tradedHours / obs.n : 0;
}
