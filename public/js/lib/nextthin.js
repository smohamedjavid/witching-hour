// The next thin stretch of the week, and the sentence that says it. Pure: no DOM, no clock.
// `low` is 168 booleans in hour-of-week slots (Monday 00:00 = slot 0), already in the viewer's time zone:
// true where the shuffle test calls that hour reliably thin. Nothing here changes a statistic; it only
// reads the marks the test already made. Counting is by wall-clock hours, so a stretch that crosses a
// daylight-saving change is off by that hour, the same as every other slot on the page.

import { DAY_SHORT, hourLabel } from './time.js';
import { fmtUsd } from './format.js';

const WEEK = 168;
const MIN_PER_WEEK = WEEK * 60;

/** Runs of consecutive true slots, joined across Sunday night into Monday. [{ start, len }] in slot order of their start. */
export function thinRuns(low) {
  if (!Array.isArray(low) || low.length !== WEEK) return [];
  const count = low.filter(Boolean).length;
  if (count === 0 || count === WEEK) return [];
  // begin the scan on a slot that is not low, so no run is cut in two by the end of the array
  let from = 0;
  while (low[from]) from++;
  const runs = [];
  let cur = null;
  for (let k = 1; k <= WEEK; k++) {
    const s = (from + k) % WEEK;
    if (low[s]) {
      if (!cur) cur = { start: s, len: 0 };
      cur.len++;
    } else if (cur) {
      runs.push(cur);
      cur = null;
    }
  }
  return runs.sort((a, b) => a.start - b.start);
}

/**
 * The thin stretch that is under way or comes next after `nowSlot` and `nowMinute` (0..59).
 * Returns null when no hour is marked thin (or all of them are, which is no contrast).
 * Otherwise { start, len, active, minutesUntil, minutesLeft }:
 *   active: now is inside the stretch; minutesLeft counts to its end, minutesUntil is 0.
 *   not active: minutesUntil counts to its start, minutesLeft is null.
 */
export function nextThinWindow(low, nowSlot, nowMinute = 0) {
  const runs = thinRuns(low);
  if (!runs.length) return null;
  const sinceStart = (r) => (((nowSlot - r.start) % WEEK) + WEEK) % WEEK; // whole hours since the run began
  for (const r of runs) {
    const into = sinceStart(r);
    if (into < r.len) {
      return { start: r.start, len: r.len, active: true, minutesUntil: 0, minutesLeft: (r.len - into) * 60 - nowMinute };
    }
  }
  let best = null;
  for (const r of runs) {
    const until = ((((r.start - nowSlot) * 60 - nowMinute) % MIN_PER_WEEK) + MIN_PER_WEEK) % MIN_PER_WEEK;
    if (!best || until < best.minutesUntil) best = { start: r.start, len: r.len, active: false, minutesUntil: until, minutesLeft: null };
  }
  return best;
}

/** "3 h 12 m", "45 m", "2 h", "1 d 4 h". Minutes are rounded up so a countdown never reads 0 before it is over. */
export function fmtSpan(minutes) {
  const m = Math.max(0, Math.ceil(minutes));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (d > 0) return h ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return mm ? `${h} h ${mm} m` : `${h} h`;
  return `${mm} m`;
}

export const slotText = (slot) => `${DAY_SHORT[Math.floor(slot / 24) % 7]} ${hourLabel(slot % 24)}`;
const hoursWord = (n) => (n === 1 ? '1 hour' : `${n} hours`);

/**
 * The typical figures for a stretch, from the same hour-of-day medians the finding uses.
 * hodVolume: 24 medians (NaN where unknown). busiest: the busiest 3-hour value on that same basis.
 * Returns { typical, times } or null when either side is unknown or zero.
 */
export function windowFigures(win, hodVolume, busiest) {
  if (!win || !Array.isArray(hodVolume) || !Number.isFinite(busiest)) return null;
  const hours = new Set();
  for (let k = 0; k < Math.min(win.len, 24); k++) hours.add((win.start + k) % 24);
  const vals = [...hours].map((h) => hodVolume[h]);
  if (!vals.length || vals.some((v) => !Number.isFinite(v))) return null;
  const typical = vals.reduce((a, b) => a + b, 0) / vals.length;
  if (!(typical > 0) || !(busiest > 0)) return null;
  return { typical, times: busiest / typical };
}

/**
 * status: 'ok' | 'pending' (test still running) | 'short' (too little history).
 * win: result of nextThinWindow. fig: result of windowFigures or null. zoneWord: "your time", "UTC" or a zone name.
 * Returns { text, countdown } where countdown is the bold figure ("3 h 12 m") or null.
 */
export function nextThinSentence({ status, win, fig, zoneWord }) {
  if (status === 'pending') return { text: 'Checking which hours of the week are reliably thin.', countdown: null };
  if (status === 'short') return { text: 'There is too little history to say which hours of the week are reliably thin.', countdown: null };
  if (!win) return { text: 'No hour of the week is reliably thinner for this pool.', countdown: null };
  const end = slotText((win.start + win.len) % WEEK);
  let text;
  let countdown;
  if (win.active) {
    countdown = fmtSpan(win.minutesLeft);
    text = `A thin stretch is under way and ends in ${countdown} (${end}, ${zoneWord}). It started ${slotText(win.start)} and lasts ${hoursWord(win.len)}.`;
  } else {
    countdown = fmtSpan(win.minutesUntil);
    text = `Next thin stretch starts in ${countdown} (${slotText(win.start)}, ${zoneWord}) and lasts ${hoursWord(win.len)}.`;
  }
  if (fig) {
    const rel = fig.times >= 1.15 ? `${fig.times < 10 ? (Math.round(fig.times * 10) / 10).toString() : Math.round(fig.times)}x less than its busiest hours` : 'about the same as its busiest hours';
    text += ` Typical volume then: ${fmtUsd(fig.typical)} an hour, ${rel}.`;
  }
  return { text, countdown };
}
