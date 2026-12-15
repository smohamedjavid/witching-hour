// HTML builders for the text, tables and small charts. Pure string functions: they take plain data and return markup.

import { cellStats, hourOfDayStats, MIN_CELL_N } from './lib/hourweek.js';
import { makeScale, RAMP } from './lib/colors.js';
import { fmtUsd, fmtUsdFull, fmtPct, fmtTimes, fmtInt, fmtDays } from './lib/format.js';
import { DAY_NAMES, DAY_SHORT, hourLabel, pad2 } from './lib/time.js';
import { pWords } from './lib/shuffle.js';
import { combine } from './lib/verdict.js';
import { planExit, warningLevel, WARN_SHARE, isAwake, awakeHours } from './lib/planner.js';
import { legendSvg, sampleCells } from './dial.js';
import { esc } from './lib/esc.js';
import { medianOf, vsMedianText } from './lib/vsmedian.js';

export { esc };

export const MEASURE = {
  volume: {
    id: 'volume',
    name: 'Traded volume',
    fmt: fmtUsd,
    fmtFull: fmtUsdFull,
    low: 'thin',
    high: 'busy',
    lowWord: 'thinner',
    highWord: 'busier',
    help: 'The median number of US dollars traded in that hour of the week. An hour with no trades counts as zero.',
    typical: 'typical traded volume',
  },
  range: {
    id: 'range',
    name: 'Price range',
    fmt: (v) => fmtPct(v),
    fmtFull: (v) => fmtPct(v),
    low: 'calm',
    high: 'wide',
    lowWord: 'narrower',
    highWord: 'wider',
    help: 'The median of high divided by low, minus one, over the hours with trades: how far price swung inside the hour.',
    typical: 'typical high-to-low swing',
  },
  wick: {
    id: 'wick',
    name: 'Wick below the open',
    fmt: (v) => fmtPct(v),
    fmtFull: (v) => fmtPct(v),
    low: 'shallow',
    high: 'deep',
    lowWord: 'shallower',
    highWord: 'deeper',
    help: 'The median of one minus low divided by open, over the hours with trades: how far price dipped under where the hour began.',
    typical: 'typical dip below the open',
  },
};

const slotName = (slot) => `${DAY_NAMES[Math.floor(slot / 24)]} ${hourLabel(slot % 24)}`;
const slotShort = (slot) => `${DAY_SHORT[Math.floor(slot / 24)]} ${hourLabel(slot % 24)}`;
const chancePct = (p) => (p < 0.01 ? 'under 1%' : Math.round(p * 100) + '%');

/** 168 cells for the dial and table: median, counts, colour step, and whether the cell is solid (stands out). */
export function buildCells(obs, measure, test) {
  const stats = cellStats(obs, measure);
  const scale = makeScale(stats.map((c) => c.median), measure);
  return stats.map((c) => {
    const t = test && test.status === 'ok' ? test.cells[c.slot] : null;
    const nodata = !Number.isFinite(c.median);
    return {
      slot: c.slot,
      median: c.median,
      n: c.n,
      nTotal: c.nTotal,
      nodata,
      bin: nodata ? 0 : scale(c.median),
      solid: !nodata && !!t?.standout,
      standout: t?.standout || null,
      adjP: t ? t.adjP : NaN,
      rawP: t ? t.rawP : NaN,
    };
  });
}

/** Highest and lowest stretch of `len` consecutive hours by a measure, pooling all days. */
export function extremeWindows(hod, key, len = 3) {
  let hi = null;
  let lo = null;
  for (let s = 0; s < 24; s++) {
    const vals = [];
    for (let k = 0; k < len; k++) vals.push(hod[(s + k) % 24][key]);
    if (vals.some((v) => !Number.isFinite(v))) continue;
    const v = vals.reduce((a, b) => a + b, 0) / len;
    if (!hi || v > hi.value) hi = { start: s, value: v };
    if (!lo || v < lo.value) lo = { start: s, value: v };
  }
  return hi && lo ? { hi, lo, len } : null;
}

const span = (start, len) => `${hourLabel(start)} and ${hourLabel(start + len)}`;

/** The thin (or calm, or shallow) stretch the shuffle test found to be real: the 3 hours of the day with the most reliably low cells. */
export function realLowWindow(test) {
  if (!test || test.status !== 'ok') return null;
  const perHour = new Array(24).fill(0);
  for (const c of test.cells) if (c.standout === 'low') perHour[c.slot % 24]++;
  let best = null;
  for (let st = 0; st < 24; st++) {
    const n = perHour[st] + perHour[(st + 1) % 24] + perHour[(st + 2) % 24];
    if (!best || n > best.count) best = { start: st, count: n };
  }
  return best && best.count >= 3 ? best : null;
}

/** The two parts of the finding, as HTML: what the hours look like, and what the tests say about it. When a thin stretch is real, it comes first. */
export function findingParts(obs, measure, test) {
  const meta = MEASURE[measure];
  const hod = hourOfDayStats(obs, 'all');
  const w = extremeWindows(hod, measure, 3);
  const num = (t) => `<span class="num">${t}</span>`;
  const f = (v) => meta.fmt(v);
  let s1;
  if (!w) {
    s1 = `This pool has too few hours with trades to say when it is ${meta.high} and when it is ${meta.low}.`;
  } else {
    const hi = w.hi;
    let lo = w.lo;
    const real = realLowWindow(test);
    if (real) {
      const vals = [0, 1, 2].map((k) => hod[(real.start + k) % 24][measure]);
      if (vals.every(Number.isFinite)) lo = { start: real.start, value: vals.reduce((a, b) => a + b, 0) / 3 };
    }
    const thinFirst = !!real;
    if (!(hi.value > 0) && measure === 'volume') {
      s1 = `In a typical hour of the week this pool does not trade at all (the median is zero), so there is no busy hour and thin hour to compare.`;
    } else if (measure === 'volume') {
      const ratio = lo.value > 0 ? hi.value / lo.value : Infinity;
      const thin = lo.value > 0 ? `trades only ${num(f(lo.value))} an hour` : 'typically does not trade at all';
      const busy = `a typical ${num(f(hi.value))} an hour`;
      const more = ratio >= 1.15 ? `, ${num(fmtTimes(ratio))} less` : ', about the same';
      s1 = thinFirst
        ? `It is thin between ${num(span(lo.start, 3))}: the pool ${thin}. Between ${num(span(hi.start, 3))} it trades ${busy}${ratio >= 1.15 ? `, ${num(fmtTimes(ratio))} more` : ''}.`
        : `Between ${num(span(hi.start, 3))} this pool trades ${busy}. Between ${num(span(lo.start, 3))} it ${lo.value > 0 ? `trades ${num(f(lo.value))}` : 'typically does not trade at all'}${lo.value > 0 ? more : ''}.`;
    } else if (measure === 'range') {
      s1 = thinFirst
        ? `Candles are narrowest between ${num(span(lo.start, 3))}, at a typical swing of ${num(f(lo.value))} from low to high, and widest between ${num(span(hi.start, 3))}, at ${num(f(hi.value))}.`
        : `Candles are widest between ${num(span(hi.start, 3))}, when a typical hour swings ${num(f(hi.value))} from low to high, and narrowest between ${num(span(lo.start, 3))}, at ${num(f(lo.value))}.`;
    } else {
      s1 = thinFirst
        ? `The shallowest dips under the open come between ${num(span(lo.start, 3))}, typically ${num(f(lo.value))} below it, and the deepest between ${num(span(hi.start, 3))}, at ${num(f(hi.value))}.`
        : `The deepest dips under the open come between ${num(span(hi.start, 3))}, typically ${num(f(hi.value))} below it, and the shallowest between ${num(span(lo.start, 3))}, at ${num(f(lo.value))}.`;
    }
  }
  return [s1, verdictSentence(obs, test)];
}

export function findingHtml(obs, measure, test) {
  return findingParts(obs, measure, test).join(' ');
}

const rho2 = (x) => (x < 0 ? '−' : '') + Math.abs(x).toFixed(2);

/** The second sentence of the finding: the shuffle verdict, and what the check on the later weeks adds or changes. */
export function verdictSentence(obs, test) {
  if (!test) return 'The shuffle test is running.';
  if (test.status === 'insufficient') {
    return `With ${obs.weeksFull} full ${obs.weeksFull === 1 ? 'week' : 'weeks'} of history there are not enough weeks to tell a pattern from luck (the test needs 4), so there is no verdict.`;
  }
  const c = combine(test, test.oos);
  const oos = test.oos?.status === 'ok' ? test.oos : null;
  const pw = esc(pWords(test));
  const span = oos ? `the first ${oos.weeksEarly} weeks` : '';
  const late = oos ? `the last ${oos.weeksLate} weeks` : '';
  if (c.state === 'conflict-failed') {
    return `The shuffle test calls that real over the whole history, but the pattern from ${span} did not hold in ${late} (rank correlation ${rho2(oos.rho)}). The two checks disagree, so read it as unproven. ${pw}`;
  }
  if (c.state === 'conflict-held') {
    return `That could be luck. ${pw} The pattern from ${span} did hold in ${late} (rank correlation ${rho2(oos.rho)}), so the two checks disagree. Read it as luck until more weeks come in.`;
  }
  const tail = oos && !oos.flat ? (oos.held ? ` It held in ${late} too (rank correlation ${rho2(oos.rho)}).` : ` It did not hold in the later weeks either (rank correlation ${rho2(oos.rho)}).`) : '';
  if (test.verdict === 'real') return `That is a real pattern, not luck. ${pw}${tail}`;
  if (test.verdict === 'likely') return `That is probably a real pattern. ${pw}${tail}`;
  return `That could be luck. ${pw}${tail}`;
}

const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
const firstSentence = (t) => t.split(/(?<=[.!?])\s+(?=[A-Z])/)[0] || t;

/** The finding as plain text (used on the share card). */
export function findingText(obs, measure, test) {
  return plain(findingHtml(obs, measure, test));
}

/** Versions of the finding for the share card, fullest first. The verdict stays in every one. */
export function findingCandidates(obs, measure, test) {
  const [a, b] = findingParts(obs, measure, test).map(plain);
  return [...new Set([`${a} ${b}`, `${firstSentence(a)} ${b}`, `${firstSentence(a)} ${firstSentence(b)}`])];
}

export function legendHtml(measure) {
  const meta = MEASURE[measure];
  return (
    `<div class="legend-scale">${legendSvg(meta.low, meta.high)}<span class="legend-ends">${meta.low} to ${meta.high}</span></div>` +
    `<p>${sampleCells(4)}<span>Solid: this hour stands out from luck. Dark outline: it is reliably ${meta.low}. Hatched: could be luck. Solid hours are picked with a 10% false discovery rate, so about one in ten of them may still be luck.</span></p>` +
    `<p><span class="amber-dot" aria-hidden="true"></span> Magenta: the hand is now, the sun and moon are your waking and bed hours.</p>`
  );
}

export function readoutHtml({ cell, measure, test, obs, isNow, zoneLabel, med }) {
  const meta = MEASURE[measure];
  const title = `${DAY_NAMES[Math.floor(cell.slot / 24)]} ${hourLabel(cell.slot % 24)} to ${hourLabel((cell.slot % 24) + 1)}`;
  let body;
  if (cell.nodata) {
    body = `<p class="big">no median</p><p>Only ${cell.n} ${cell.n === 1 ? 'hour' : 'hours'} with trades in this slot (out of ${cell.nTotal}). At least ${MIN_CELL_N} are needed.</p>`;
  } else {
    const weeksWord = measure === 'volume' || cell.n === cell.nTotal ? `all ${cell.nTotal} weeks` : `${cell.n} of ${cell.nTotal} weeks (the rest had no trades that hour)`;
    body = `<p class="big">${esc(meta.fmtFull(cell.median))}</p><p>${esc(meta.typical)}, resting on ${weeksWord}.</p>`;
    const rel = vsMedianText(cell.median, med, meta.fmt);
    if (rel) body += `<p>That is ${esc(rel)}.</p>`;
    if (!test) body += `<p>The shuffle test is still running.</p>`;
    else if (test.status === 'insufficient') body += `<p>Not enough weeks to tell luck from pattern, so no verdict for this hour.</p>`;
    else if (cell.standout) {
      body += `<p><strong>Stands out:</strong> ${cell.standout === 'high' ? meta.highWord : `reliably ${meta.low}, ${meta.lowWord}`} than luck explains. Taken alone, an hour this far off shows up in ${chancePct(cell.rawP)} of the shuffles. About one in ten solid hours may still be luck.</p>`;
    } else {
      body += `<p>An ordinary hour: luck can explain it. Taken alone, an hour this far off shows up in ${chancePct(cell.rawP)} of the shuffles.</p>`;
    }
  }
  return `<h3>${isNow ? 'Now: ' : ''}${esc(title)}</h3>${body}<p class="small">${esc(zoneLabel)}</p>`;
}

/** The 7 x 24 table. Cells carry the same fill and hatch as the dial. */
export function hourTableHtml({ cells, measure, nowSlot, wake, bed, zoneLabel, cursorSlot }) {
  const meta = MEASURE[measure];
  const cap = `${meta.name} by hour of the week, ${zoneLabel}. Each cell is the median over past weeks. Solid cells stand out from luck (a dark outline marks a reliably ${meta.low} hour); hatched cells could be luck. Magenta outline: the current hour. Magenta underline: your waking hours.`;
  let h = `<p class="tablecap">${esc(cap)}</p><div class="table-wrap"><table class="hw"><caption class="sr">${esc(cap)}</caption><thead><tr><th scope="col"><span class="sr">Day</span></th>`;
  for (let hr = 0; hr < 24; hr++) h += `<th scope="col">${pad2(hr)}</th>`;
  h += `</tr></thead><tbody>`;
  for (let d = 0; d < 7; d++) {
    h += `<tr><th scope="row">${DAY_SHORT[d]}</th>`;
    for (let hr = 0; hr < 24; hr++) {
      const s = d * 24 + hr;
      const c = cells[s];
      const cls = ['c'];
      if (c.nodata) cls.push('empty');
      else {
        cls.push('b' + c.bin);
        if (!c.solid) cls.push('hatch');
      }
      if (c.solid && c.standout === 'low') cls.push('low');
      if (s === nowSlot) cls.push('nowcell');
      if (Number.isInteger(wake) && Number.isInteger(bed) && isAwake(hr, wake, bed)) cls.push('mine');
      if (s === cursorSlot) cls.push('cur');
      const shown = c.nodata ? '–' : meta.fmt(c.median);
      const detail = c.nodata
        ? `${slotName(s)}: no median, only ${c.n} hours with trades.`
        : `${slotName(s)}: ${meta.fmtFull(c.median)}, from ${c.n} of ${c.nTotal} weeks.${c.solid ? ` Stands out as ${c.standout === 'high' ? meta.high : 'reliably ' + meta.low}.` : ''}${s === nowSlot ? ' This is the current hour.' : ''}`;
      h += `<td class="${cls.join(' ')}" data-slot="${s}" title="${esc(detail)}"><span aria-hidden="true">${esc(shown)}</span><span class="sr">${esc(detail)}</span></td>`;
    }
    h += `</tr>`;
  }
  h += `</tbody></table></div>`;
  return h;
}

// ---- real or noise ----

function histSvg(res, meta) {
  const W = 240;
  const H = 86;
  const gaps = res.gaps;
  const maxG = Math.max(res.observedGap, ...gaps) * 1.04 || 1;
  const BINS = 24;
  const counts = new Array(BINS).fill(0);
  for (const g of gaps) counts[Math.min(BINS - 1, Math.floor((g / maxG) * BINS))]++;
  const peak = Math.max(...counts, 1);
  const bw = (W - 8) / BINS;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of the gap between the busiest and quietest hour in ${res.shuffles} shuffles, with the real gap marked. The real gap is ${esc(meta.fmt(res.observedGap))}; the shuffles had a median gap of ${esc(meta.fmt(res.shuffleGapMedian))}.">`;
  for (let i = 0; i < BINS; i++) {
    const bh = (counts[i] / peak) * 52;
    s += `<rect x="${4 + i * bw + 0.6}" y="${60 - bh}" width="${bw - 1.2}" height="${Math.max(bh, counts[i] ? 1 : 0)}" fill="${RAMP[2]}"/>`;
  }
  s += `<line x1="4" y1="60.5" x2="${W - 4}" y2="60.5" stroke="#48606F" stroke-width="1"/>`;
  const ox = 4 + (res.observedGap / maxG) * (W - 8);
  s += `<line x1="${ox}" y1="6" x2="${ox}" y2="60" stroke="#0E2B3F" stroke-width="2.2"/>`;
  const anchor = ox > W * 0.6 ? 'end' : 'start';
  const tx = anchor === 'end' ? ox - 5 : ox + 5;
  s += `<text x="${tx}" y="14" text-anchor="${anchor}" class="chart-label">real gap</text>`;
  s += `<text x="4" y="78" class="muted">0</text><text x="${W - 4}" y="78" text-anchor="end" class="muted">${esc(meta.fmt(maxG))}</text>`;
  s += `</svg>`;
  return s;
}

function oosCell(o) {
  if (!o || o.status !== 'ok') return 'needs 8 weeks';
  if (o.flat) return 'no variation';
  return `${o.held ? 'held' : 'did not hold'}, ${rho2(o.rho)} (p ${o.p < 0.001 ? '0.001' : o.p.toFixed(3)})`;
}

function ranksOf(a) {
  const idx = a.map((v, i) => i).sort((x, y) => a[x] - a[y]);
  const out = new Array(a.length);
  idx.forEach((i, r) => (out[i] = r));
  return out;
}

/** One dot per hour of the week: where it ranks in the first weeks (across) and in the last weeks (up). A diagonal means it held. */
function oosSvg(oos) {
  const { early, late } = oos.profiles;
  const keep = [];
  for (let i = 0; i < early.length; i++) if (Number.isFinite(early[i]) && Number.isFinite(late[i])) keep.push(i);
  const rx = ranksOf(keep.map((i) => early[i]));
  const ry = ranksOf(keep.map((i) => late[i]));
  const n = Math.max(1, keep.length - 1);
  const W = 240;
  const H = 150;
  const L = 8;
  const T = 8;
  const B = 24;
  const w = W - L - 8;
  const h = H - T - B;
  let svg = `<svg class="chart oos-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Each of ${keep.length} hours of the week placed by its rank in the first ${oos.weeksEarly} weeks and in the last ${oos.weeksLate} weeks. Rank correlation ${rho2(oos.rho)}. Dots along the rising diagonal mean the pattern held.">`;
  svg += `<line x1="${L}" y1="${T + h}" x2="${L + w}" y2="${T}" stroke="#B4C6CC" stroke-width="1"/>`;
  svg += `<rect x="${L}" y="${T}" width="${w}" height="${h}" fill="none" stroke="#B4C6CC" stroke-width="1"/>`;
  keep.forEach((_, j) => {
    svg += `<circle cx="${(L + (rx[j] / n) * w).toFixed(1)}" cy="${(T + h - (ry[j] / n) * h).toFixed(1)}" r="2.2" fill="${RAMP[3]}" fill-opacity="0.75"/>`;
  });
  svg += `<text x="${L}" y="${H - 6}" class="muted">first ${oos.weeksEarly} weeks, low to high</text>`;
  svg += `<text x="${W - 8}" y="${H - 6}" text-anchor="end" class="muted">last ${oos.weeksLate}: up</text>`;
  svg += `</svg>`;
  return svg;
}

export function realHtml({ obs, tests }) {
  if (!tests) return `<p>Running the shuffle test on 1,000 shuffles for each measure.</p><div class="skeleton-line"></div><div class="skeleton-line short"></div>`;
  let out = '';
  const rows = [];
  for (const m of ['volume', 'range', 'wick']) {
    const meta = MEASURE[m];
    const res = tests[m];
    let state;
    let text = '';
    let chart = '';
    if (!res || res.status === 'insufficient') {
      state = 'Not enough weeks to tell';
      text = `<p>This pool has ${obs.weeksFull} full ${obs.weeksFull === 1 ? 'week' : 'weeks'} of hourly history. The test needs at least 4, because each hour of the week needs several past weeks to stand on. No verdict is shown.</p>`;
    } else {
      const cmb = combine(res, res.oos);
      state = cmb.label;
      const stand = res.cells.filter((c) => c.standout).sort((x, y) => Math.abs(y.z) - Math.abs(x.z));
      const list = stand
        .slice(0, 10)
        .map((c) => `${slotShort(c.slot)} (${c.standout === 'high' ? meta.high : 'reliably ' + meta.low})`)
        .join(', ');
      text =
        `<p>${esc(pWords(res))}</p>` +
        `<p class="small">The gap between the highest and lowest hour of the week is ${esc(meta.fmt(res.observedGap))}; in the shuffles it was typically ${esc(meta.fmt(res.shuffleGapMedian))}, and 19 times in 20 below ${esc(meta.fmt(res.shuffleGap95))}.</p>` +
        (stand.length
          ? `<p class="small">${stand.length} of the 168 hours stand out on their own (${res.highCount} ${meta.high}, ${res.lowCount} reliably ${meta.low}), picked with a 10% false discovery rate, so about one in ten of them may still be luck. Strongest: ${esc(list)}${stand.length > 10 ? ', and more' : ''}. Under the stricter rule that allows for no false hour at all, ${res.strictCount} stand out.</p>`
          : `<p class="small">None of the 168 hours stands out on its own${res.verdict !== 'noise' ? '. The shape is real as a whole, but each single hour rests on few weeks' : ''}.</p>`);
      chart = histSvg(res, meta);
      if (cmb.text) text += `<p class="oos${cmb.cautious ? ' cautious' : ''}"><strong>${cmb.state === 'one-test' ? 'Later weeks, not checked.' : 'Earlier against later weeks.'}</strong> ${esc(cmb.text)}</p>`;
      if (res.oos?.status === 'ok' && res.oos.profiles) chart += oosSvg(res.oos);
    }
    rows.push(
      `<div class="verdict-row"><h3>${esc(meta.name)}</h3><div><p class="state">${state}</p>${text}</div><div>${chart}</div></div>`,
    );
  }
  out += rows.join('');
  // table equivalent
  out += `<div class="table-wrap"><table class="plain"><caption>The same results as numbers</caption><thead><tr><th scope="col">Measure</th><th scope="col" class="r">Real gap</th><th scope="col" class="r">Typical shuffled gap</th><th scope="col" class="r">Shuffles at least as large</th><th scope="col" class="r">Hours that stand out (10% false discovery rate)</th><th scope="col" class="r">Hours that stand out (strict, no false hour)</th><th scope="col" class="r">Full weeks</th><th scope="col" class="r">Earlier against later weeks</th></tr></thead><tbody>`;
  for (const m of ['volume', 'range', 'wick']) {
    const meta = MEASURE[m];
    const r = tests[m];
    if (!r || r.status !== 'ok') {
      out += `<tr><th scope="row">${esc(meta.name)}</th><td colspan="7">Not enough weeks to tell</td></tr>`;
      continue;
    }
    out += `<tr><th scope="row">${esc(meta.name)}</th><td class="r">${esc(meta.fmt(r.observedGap))}</td><td class="r">${esc(meta.fmt(r.shuffleGapMedian))}</td><td class="r">${fmtInt(r.k)} of ${fmtInt(r.shuffles)}</td><td class="r">${r.standoutCount} of 168 (${r.highCount} high, ${r.lowCount} low)</td><td class="r">${r.strictCount} of 168</td><td class="r">${r.weeksFull}</td><td class="r">${oosCell(r.oos)}</td></tr>`;
  }
  out += `</tbody></table></div>`;
  out += `<p class="small">Shuffles: 1,000 per measure, seeded so the same pool gives the same answer every time. Single hours: Benjamini-Hochberg false discovery control at 10%, and the stricter max-statistic count, explained on the <a href="/methods#shuffle">methods page</a>. Earlier against later weeks: the rank correlation between the hour-of-week profile of the first half of the weeks and that of the second half, with its own 1,000 shuffles and a 5% threshold, explained on the <a href="/methods#holdout">methods page</a> too.</p>`;
  return out;
}

// ---- exit planner ----

function plannerSentence(plan, orderUsd, label, obsWeeks) {
  if (!plan) return `<p>No waking hours are set.</p>`;
  if (!plan.best || !plan.worst) return `<p>Not enough hours with data inside your waking hours to compare.</p>`;
  const { best, worst } = plan;
  if (!(best.volume > 0)) return `<p>In your waking hours this pool typically does not trade at all ${label}: the median hour has no volume, so there is no better or worse hour to pick from the data.</p>`;
  const span3 = (w) => `${hourLabel(w.start)} and ${hourLabel(w.end)}`;
  let compare;
  if (!Number.isFinite(plan.ratio)) compare = `trades, while between ${span3(worst)} it typically does not trade at all`;
  else if (plan.ratio < 1.15) compare = `trades about the same as it does between ${span3(worst)}`;
  else compare = `trades about <span class="num">${fmtTimes(plan.ratio)}</span> what it does between ${span3(worst)}`;
  let s = `<p>Between <span class="num">${span3(best)}</span> ${label} this pool ${compare} (typical ${fmtUsd(best.volume)} an hour against ${fmtUsd(worst.volume)}`;
  if (Number.isFinite(best.range) && Number.isFinite(worst.range)) s += `; typical swing within the hour ${fmtPct(best.range)} against ${fmtPct(worst.range)}`;
  s += `).</p>`;
  if (orderUsd > 0) {
    const f = (sh) => (Number.isFinite(sh) ? fmtPct(sh) : 'more than the whole hour');
    s += `<p>A ${fmtUsdFull(orderUsd)} order is ${f(best.share)} of a typical hour's volume at the busy stretch and ${f(worst.share)} at the thin one.</p>`;
    const lvl = warningLevel(worst.share);
    if (lvl !== 'none') {
      s += `<p class="warnline"><strong>${lvl === 'strong' ? 'Large for this pool.' : 'Noticeable for this pool.'}</strong> At the thin stretch the order is more than ${Math.round(WARN_SHARE * 100)}% of a typical hour's trading${lvl === 'strong' ? ' (over 10%)' : ''}, and an order that size tends to move the price on its own.</p>`;
    }
  }
  return s;
}

function plannerTable(plan, orderUsd, rowsFilter, caption) {
  const rows = plan.rows.filter(rowsFilter);
  if (!rows.length) return '';
  const maxVol = Math.max(...plan.rows.map((r) => (Number.isFinite(r.volume) ? r.volume : 0)), 1);
  let t = `<div class="table-wrap"><table class="plain"><caption>${esc(caption)}</caption><thead><tr><th scope="col">Hour</th><th scope="col" class="r">Typical volume</th><th scope="col" class="r">Typical swing</th><th scope="col" class="r">Order as share of the hour</th></tr></thead><tbody>`;
  for (const r of rows) {
    const bar = Number.isFinite(r.volume) ? `<svg width="60" height="8" viewBox="0 0 60 8" aria-hidden="true" class="inlinebar"><rect width="${Math.max(1, Math.round((r.volume / maxVol) * 60))}" height="8" fill="${RAMP[3]}"/></svg> ` : '';
    const lvl = warningLevel(r.share);
    const share = !(orderUsd > 0) ? '–' : Number.isFinite(r.share) ? fmtPct(r.share) : 'no trades';
    t += `<tr class="${r.awake ? '' : 'asleep'}"><th scope="row">${hourLabel(r.hour)}</th><td class="r">${bar}${Number.isFinite(r.volume) ? fmtUsd(r.volume) : 'n/a'}</td><td class="r">${Number.isFinite(r.range) ? fmtPct(r.range) : 'n/a'}</td><td class="r">${share}${lvl !== 'none' ? ' <span class="sr">(a large share of the hour)</span><strong aria-hidden="true">*</strong>' : ''}</td></tr>`;
  }
  t += `</tbody></table></div>`;
  return t;
}

export function exitHtml({ obs, wake, bed, orderUsd }) {
  const types = [
    ['weekday', 'on weekdays', 'Weekdays'],
    ['weekend', 'on weekends', 'Weekends'],
  ];
  let out = `<div class="split">`;
  for (const [type, label, heading] of types) {
    const plan = planExit(obs, type, wake, bed, orderUsd);
    out += `<div><h3>${heading}</h3>${plannerSentence(plan, orderUsd, label, obs.weeksFull)}`;
    if (plan) {
      out += plannerTable(plan, orderUsd, (r) => r.awake, `${heading}, your waking hours`);
      const asleep = plan.rows.filter((r) => !r.awake);
      if (asleep.length) out += `<details class="more"><summary>Show the hours you are asleep</summary>${plannerTable(plan, orderUsd, (r) => !r.awake, `${heading}, your sleeping hours`)}</details>`;
    }
    out += `</div>`;
  }
  out += `</div><p class="small">An asterisk marks hours where the order is more than ${Math.round(WARN_SHARE * 100)}% of a typical hour's volume. Each row is the median over every weekday (or weekend) hour of that clock time in the pool's history, about ${obs.weeksFull * 5} hours for a weekday row and ${obs.weeksFull * 2} for a weekend row.</p>`;
  return out;
}

// ---- stop map ----

export function stopsHtml({ obs, map, zoneLabel, nowSlot }) {
  const all = map.all;
  const stopP = Math.round(map.stopPct * 100);
  if (!all.n) return `<p>There is not enough history yet for a ${map.holdHours}-hour holding window.</p>`;
  const f = fmtPct;
  if (all.hits < 10) {
    const tightest = map.stopPct <= 0.05 && map.holdHours >= 24;
    return `<p>With a ${stopP}% stop held for ${map.holdHours} hours, the price touched the stop only ${fmtInt(all.hits)} ${all.hits === 1 ? 'time' : 'times'} in ${fmtInt(all.n)} past entries, too few to map by hour. ${tightest ? 'Even the tightest setting here almost never reached the stop for this pool.' : 'Try a tighter stop or a longer holding time.'}</p>`;
  }
  let out = `<p>Across all <span class="num">${fmtInt(all.n)}</span> past entry hours, a stop ${stopP}% below the entry would have been touched within ${map.holdHours} hours <span class="num">${fmtInt(all.hits)}</span> times (<span class="num">${f(all.rate)}</span>).`;
  if (all.hits) {
    if (all.worstBelow === 0) out += ` Every time, the candle that crossed the stop closed back at or above the stop level, so the dip was a wick.`;
    else if (all.medianBelow === 0) out += ` The candle that crossed the stop closed back above the stop level at least half the time; in the worst case it closed <span class="num">${f(all.worstBelow)}</span> below the stop.`;
    else out += ` When it was touched, the candle that crossed the stop closed a median <span class="num">${f(all.medianBelow)}</span> below the stop level, and in the worst case <span class="num">${f(all.worstBelow)}</span> below.`;
    if (all.gapped) out += ` In ${fmtInt(all.gapped)} of those ${fmtInt(all.hits)} the hour had already opened below the stop, so the stop could not have filled at its level at all.`;
  }
  out += `</p>`;
  const ranked = map.cells.filter((c) => c.n >= 10 && c.hits > 0).sort((a, b) => b.rate - a.rate || b.hits - a.hits).slice(0, 3);
  if (ranked.length) {
    out += `<p>The most exposed entry hours (at least 10 past entries each): ${ranked.map((c) => `<span class="num">${slotShort(c.slot)}</span>, ${c.hits} of ${c.n} (${f(c.rate)})`).join('; ')}.</p>`;
  } else if (all.hits === 0) {
    out += `<p>No past entry hour was stopped out at this distance.</p>`;
  }
  out += `<p class="small">A stop is counted when any candle's low in the holding window reaches the level. A candle low can be a single trade, so a real stop order may or may not have filled there.</p>`;
  const maxRate = Math.max(0, ...map.cells.filter((c) => c.n >= 3).map((c) => c.rate));
  // No hits at all is the palest step; every other cell is spread over the remaining five steps by how often it was hit.
  const scale = (rate) => (!(rate > 0) ? 0 : 1 + Math.min(4, Math.floor((rate / maxRate) * 5)));
  const cap = `Times the stop was touched out of past entries, by entry hour (${zoneLabel}), ${stopP}% stop, ${map.holdHours} hours held. Hatched: fewer than 10 past entries. Darker: touched more often. Magenta outline: the current hour.`;
  let t = `<p class="tablecap">${esc(cap)}</p><div class="table-wrap"><table class="hw stoptable"><caption class="sr">${esc(cap)}</caption><thead><tr><th scope="col"><span class="sr">Day</span></th>`;
  for (let h = 0; h < 24; h++) t += `<th scope="col">${pad2(h)}</th>`;
  t += `</tr></thead><tbody>`;
  for (let d = 0; d < 7; d++) {
    t += `<tr><th scope="row">${DAY_SHORT[d]}</th>`;
    for (let h = 0; h < 24; h++) {
      const s = d * 24 + h;
      const c = map.cells[s];
      const cls = ['c'];
      let detail;
      if (c.n < 3) {
        cls.push('empty');
        detail = `${slotName(s)}: only ${c.n} past entries, too few to count.`;
      } else {
        cls.push('b' + scale(c.rate));
        if (c.n < 10) cls.push('hatch');
        detail = `${slotName(s)}: stop touched in ${c.hits} of ${c.n} past entries (${f(c.rate)}).${c.hits ? ` The crossing candle closed a median ${f(c.medianBelow)} below the stop, worst ${f(c.worstBelow)}.${c.gapped ? ` ${c.gapped} opened already below it.` : ''}` : ''}`;
      }
      if (s === nowSlot) cls.push('nowcell');
      t += `<td class="${cls.join(' ')}" title="${esc(detail)}"><span aria-hidden="true">${c.n < 3 ? '–' : `${c.hits}/${c.n}`}</span><span class="sr">${esc(detail)}</span></td>`;
    }
    t += `</tr>`;
  }
  t += `</tbody></table></div>`;
  return out + t;
}

// ---- sessions ----

export function sessionsHtml({ sess }) {
  if (!sess) return `<p>No traded volume in this pool's history.</p>`;
  const rows = sess.rows;
  const f = fmtPct;
  const diff = rows.map((r) => (Number.isFinite(r.fallShare) ? r.fallShare - r.volumeShare : 0));
  let top = 0;
  diff.forEach((d, i) => {
    if (d > diff[top]) top = i;
  });
  const t = rows[top];
  let lead;
  if (diff[top] >= 0.1) {
    lead = `<p>The <span class="num">${t.name}</span> session carries <span class="num">${f(t.volumeShare)}</span> of this pool's volume but <span class="num">${f(t.fallShare)}</span> of its largest falls (${t.falls} of ${sess.falls}).</p>`;
  } else {
    lead = `<p>The largest falls are spread about in line with volume: no session takes a share more than 10 points above its share of the volume.</p>`;
  }
  const W = 560;
  const rowH = 54;
  let svg = `<svg class="chart bars" viewBox="0 0 ${W} ${rows.length * rowH + 26}" role="img" aria-label="Share of volume and share of the largest falls in each session. The table below has the same numbers.">`;
  const x0 = 96;
  const bw = W - x0 - 56;
  rows.forEach((r, i) => {
    const y = 4 + i * rowH;
    svg += `<text x="0" y="${y + 19}" font-weight="600">${r.name}</text>`;
    svg += `<rect x="${x0}" y="${y + 4}" width="${Math.max(1, r.volumeShare * bw)}" height="16" fill="${RAMP[3]}"/><text x="${x0 + r.volumeShare * bw + 6}" y="${y + 17}">${f(r.volumeShare)} of volume</text>`;
    const fs = Number.isFinite(r.fallShare) ? r.fallShare : 0;
    svg += `<rect x="${x0}" y="${y + 26}" width="${Math.max(1, fs * bw)}" height="16" fill="${RAMP[5]}"/><text x="${x0 + fs * bw + 6}" y="${y + 39}">${Number.isFinite(r.fallShare) ? f(r.fallShare) : 'n/a'} of largest falls</text>`;
  });
  const gx = x0 + bw / 3;
  svg += `<line x1="${gx}" y1="0" x2="${gx}" y2="${rows.length * rowH}" stroke="#48606F" stroke-dasharray="3 4"/><text x="${gx}" y="${rows.length * rowH + 18}" text-anchor="middle" class="muted">a third of the clock</text>`;
  svg += `</svg>`;
  let table = `<div class="table-wrap"><table class="plain"><caption>Sessions in UTC. Largest falls: the ${sess.falls} biggest hourly drops from open to close, each at least ${f(sess.smallestFall)}.</caption><thead><tr><th scope="col">Session</th><th scope="col">Hours (UTC)</th><th scope="col" class="r">Share of volume</th><th scope="col" class="r">Largest falls</th></tr></thead><tbody>`;
  const hrs = ['00:00 to 08:00', '08:00 to 16:00', '16:00 to 24:00'];
  rows.forEach((r, i) => {
    table += `<tr><th scope="row">${r.name}</th><td>${hrs[i]}</td><td class="r">${f(r.volumeShare)} (${fmtUsd(r.volume)})</td><td class="r">${r.falls} of ${sess.falls} (${Number.isFinite(r.fallShare) ? f(r.fallShare) : 'n/a'})</td></tr>`;
  });
  table += `</tbody></table></div>`;
  return lead + svg + table;
}

// ---- overnight ----

function nightsHist(moves) {
  const W = 560;
  const H = 150;
  const lim = 30;
  const step = 2;
  const nb = (lim * 2) / step + 2; // two overflow bins
  const counts = new Array(nb).fill(0);
  for (const m of moves) {
    const p = m * 100;
    let i;
    if (p < -lim) i = 0;
    else if (p >= lim) i = nb - 1;
    else i = 1 + Math.floor((p + lim) / step);
    counts[i]++;
  }
  const peak = Math.max(...counts, 1);
  const bw = (W - 20) / nb;
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of overnight moves, one bar per 2 percentage points. The numbers are listed above.">`;
  counts.forEach((c, i) => {
    const bh = (c / peak) * 100;
    const lo = i === 0 ? -Infinity : -lim + (i - 1) * step;
    const down10 = i === 0 || (i < nb - 1 && lo + step <= -10);
    s += `<rect x="${10 + i * bw + 0.5}" y="${112 - bh}" width="${bw - 1}" height="${Math.max(c ? 1 : 0, bh)}" fill="${down10 ? RAMP[5] : RAMP[2]}"/>`;
  });
  s += `<line x1="10" y1="112.5" x2="${W - 10}" y2="112.5" stroke="#48606F"/>`;
  const zx = 10 + ((lim + 0) / step + 1) * bw;
  s += `<line x1="${zx}" y1="6" x2="${zx}" y2="118" stroke="#0E2B3F" stroke-width="1"/>`;
  s += `<text x="${zx}" y="134" text-anchor="middle">0%</text><text x="${10 + bw}" y="134" text-anchor="start" class="muted">−30% or worse</text><text x="${W - 10}" y="134" text-anchor="end" class="muted">+30% or better</text>`;
  s += `</svg>`;
  return s;
}

export function nightsHtml({ res, bed, wake, zoneLabel }) {
  if (res === null) return `<p>Going to bed and waking at the same hour leaves no night to measure. Pick different hours beside the dial.</p>`;
  if (!res.nights) return `<p>There is not yet a full night in this pool's history that has a price at both ends.</p>`;
  const f = fmtPct;
  const worstDate = new Date(res.worstStart * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: undefined });
  let out = `<p>Across <span class="num">${fmtInt(res.nights)}</span> nights, going to bed at ${hourLabel(bed)} and waking at ${hourLabel(wake)} (${esc(zoneLabel)}), the price moved a median <span class="num">${f(res.median, true)}</span>. ${res.worst < 0 ? `The worst night fell <span class="num">${f(-res.worst)}</span>.` : `Even the worst night rose <span class="num">${f(res.worst)}</span>.`} The price was down by more than 10% in the morning on <span class="num">${fmtInt(res.downCount)}</span> of the nights (<span class="num">${f(res.shareDown10)}</span>).</p>`;
  out += `<p class="small">${res.medianDip < 0 ? `The lowest point during the night was a median ${f(-res.medianDip)} below the bedtime price.` : 'In a typical night the price never dropped below its bedtime level.'} The best night ${res.best >= 0 ? 'rose' : 'fell'} ${f(Math.abs(res.best))}.${res.skipped ? ` ${res.skipped} nights had no price at one end and are left out.` : ''}</p>`;
  out += nightsHist(res.moves);
  out += `<div class="table-wrap"><table class="plain"><caption>The same figures as numbers</caption><tbody>` +
    `<tr><th scope="row">Nights counted</th><td class="r">${fmtInt(res.nights)}</td></tr>` +
    `<tr><th scope="row">Median move, bed to wake</th><td class="r">${f(res.median, true)}</td></tr>` +
    `<tr><th scope="row">Worst night</th><td class="r">${f(res.worst)} (night starting ${esc(worstDate)})</td></tr>` +
    `<tr><th scope="row">Best night</th><td class="r">${f(res.best, true)}</td></tr>` +
    `<tr><th scope="row">Nights down more than 10%</th><td class="r">${fmtInt(res.downCount)} of ${fmtInt(res.nights)} (${f(res.shareDown10)})</td></tr>` +
    `<tr><th scope="row">Median lowest point during the night</th><td class="r">${f(res.medianDip)}</td></tr>` +
    `</tbody></table></div>`;
  return out;
}

// ---- calendar ----

export function calendarHtml({ stretch, zoneLabel, token }) {
  if (!stretch) return `<p>The pool does not have enough hours with trades in every hour of the day to pick a quietest stretch.</p>`;
  const a = hourLabel(stretch.start);
  const b = hourLabel(stretch.start + stretch.len);
  return (
    `<p>The quietest three hours of the day for ${esc(token)} are <span class="num">${a} to ${b}</span> in ${esc(zoneLabel)}: a typical ${fmtUsd(stretch.volume)} an hour, against ${fmtUsd(stretch.busiestVolume)} an hour in the busiest three hours${Number.isFinite(stretch.ratio) && stretch.ratio >= 1.15 ? `, ${fmtTimes(stretch.ratio)} more` : ''}.</p>` +
    `<p class="actions"><button type="button" class="btn" id="ics-download"><svg class="ico" aria-hidden="true"><use href="#i-calendar"/></svg>Download the calendar file (.ics)</button><span id="ics-msg" class="msg" role="status" aria-live="polite"></span></p>` +
    `<p class="small">The event repeats every day from tomorrow, is written in ${esc(zoneLabel)} so it follows clock changes, and is set to show you as free. Open the file on your phone or computer and your calendar app asks where to add it.</p>`
  );
}

export { fmtDays };

/** The median hour of the week for a measure: the middle of the 168 hour-of-week medians. */
export const weekMedian = (cells) => medianOf(cells.map((c) => (c.nodata ? NaN : c.median)));

/** The small card that follows the pointer over the dial. Day and hour, the typical figure, how it compares with the pool's median hour, and the luck test. */
export function tipHtml({ cell, measure, test, zoneLabel, med }) {
  const meta = MEASURE[measure];
  const s = cell.slot;
  const head = `<div class="tip-when">${esc(DAY_SHORT[Math.floor(s / 24)])} ${hourLabel(s % 24)} to ${hourLabel((s % 24) + 1)}<span>${esc(zoneLabel)}</span></div>`;
  if (cell.nodata) {
    return `${head}<div class="tip-val">no median</div><div class="tip-rel">Only ${cell.n} of ${cell.nTotal} weeks had trades in this hour.</div>`;
  }
  let sw = 'plain';
  let verdict;
  if (!test) verdict = 'Luck test still running.';
  else if (test.status === 'insufficient') verdict = 'Too few weeks for a luck test.';
  else if (cell.standout) {
    sw = cell.standout;
    verdict = `Passed the luck test: reliably ${cell.standout === 'high' ? meta.high : meta.low}.`;
  } else {
    sw = 'luck';
    verdict = 'Did not pass the luck test: could be luck.';
  }
  const rel = vsMedianText(cell.median, med, meta.fmt);
  return (
    head +
    `<div class="tip-val">${esc(meta.fmt(cell.median))}<span>${esc(meta.typical)}</span></div>` +
    (rel ? `<div class="tip-rel">${esc(rel[0].toUpperCase() + rel.slice(1))}.</div>` : '') +
    `<div class="tip-test"><i class="sw sw-${sw}" aria-hidden="true"></i>${esc(verdict)}</div>`
  );
}
