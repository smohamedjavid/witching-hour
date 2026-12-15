// The survey on the first screen: one sentence with the counts, and a sortable table. Pure string builders.

import { esc } from './lib/esc.js';
import { fmtUsd } from './lib/format.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-15" -> "15 Dec" */
export function shortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${Number(m[3])}\u00a0${MONTHS[Number(m[2]) - 1]}` : '';
}

const RESULT_TEXT = { keeps: 'keeps it', 'does not': 'does not', short: 'too little history' };

/** The headline sentence, with counts, for the chosen measure (volume by default). */
export function surveySentence(survey, measure = survey.headline || 'volume') {
  const c = survey.counts[measure];
  const n = survey.pools;
  const tested = c.keeps + c['does not'];
  const what = measure === 'volume' ? 'traded volume' : measure === 'range' ? 'price range' : 'wick below the open';
  let s = `Of the ${n} busiest Solana pools we could find on ${shortDate(survey.runDate)}, ${c.keeps} keep a weekly clock in ${what} that survives both tests and ${c['does not']} do not. The other ${c.short} have too little history: under ${survey.minWeeks} full weeks.`;
  if (tested >= 10) {
    const share = c.keeps / tested;
    if (share >= 0.9) s += ` Nearly all of the ${tested} old enough to test keep one.`;
    else if (share <= 0.1) s += ` Almost none of the ${tested} old enough to test keep one.`;
  }
  return s;
}

const num = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : '');
const sgn = (x) => (x < 0 ? '−' : '') + Math.abs(x).toFixed(2);

function sortValue(row, key) {
  const v = row.measures.volume;
  switch (key) {
    case 'name':
      return row.name.toLowerCase();
    case 'weeks':
      return row.weeks;
    case 'shuffle':
      return v.shuffle ? v.shuffle.p : Infinity;
    case 'later':
      return v.oos ? -v.oos.rho : Infinity;
    case 'volume':
    case 'range':
    case 'wick':
      return ['keeps', 'does not', 'short'].indexOf(row.measures[key].result);
    default:
      return row.rank;
  }
}

/** Rows in the order asked for. dir is 1 (ascending) or -1. The order is stable: ties keep the busiest-first order. */
export function sortRows(rows, key, dir = 1) {
  const list = rows.map((r, i) => ({ ...r, rank: r.rank ?? i + 1 }));
  return list.sort((a, b) => {
    const x = sortValue(a, key);
    const y = sortValue(b, key);
    const c = x < y ? -1 : x > y ? 1 : 0;
    return c * dir || a.rank - b.rank;
  });
}

const COLUMNS = [
  { key: 'rank', label: '#', cls: 'r' },
  { key: 'name', label: 'Pool' },
  { key: 'weeks', label: 'Full weeks', cls: 'r' },
  { key: 'shuffle', label: 'Shuffle test, volume', cls: 'r' },
  { key: 'later', label: 'Later weeks, volume', cls: 'r' },
  { key: 'volume', label: 'Volume clock' },
  { key: 'range', label: 'Range clock' },
  { key: 'wick', label: 'Wick clock' },
];

export function surveyTableHtml(survey, sort = { key: 'rank', dir: 1 }) {
  const rows = sortRows(survey.rows, sort.key, sort.dir);
  const head = COLUMNS.map((c) => {
    const active = sort.key === c.key;
    const aria = active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none';
    return `<th scope="col" class="${c.cls || ''}" aria-sort="${aria}"><button type="button" class="sortbtn" data-sort="${c.key}">${esc(c.label)}</button></th>`;
  }).join('');
  const body = rows
    .map((r) => {
      const v = r.measures.volume;
      const shuffle = v.shuffle ? `p ${num(v.shuffle.p)}` : r.weeks >= 4 ? 'p n/a' : 'none';
      const later = v.oos ? (v.oos.flat ? 'no variation' : `${v.oos.held ? 'held' : 'did not hold'}, ${sgn(v.oos.rho)}`) : 'none';
      const mark = (m) => `<td class="res-${r.measures[m].result.replace(' ', '-')}">${RESULT_TEXT[r.measures[m].result]}</td>`;
      return (
        `<tr><td class="r">${r.rank}</td>` +
        `<th scope="row"><button type="button" class="linkbtn" data-pool="${esc(r.address)}">${esc(r.name)}</button><span class="sub">${esc([r.dex, fmtUsd(r.volume24) + ' in 24 hours'].filter(Boolean).join(', '))}</span></th>` +
        `<td class="r">${r.weeks}</td><td class="r">${shuffle}</td><td class="r">${later}</td>${mark('volume')}${mark('range')}${mark('wick')}</tr>`
      );
    })
    .join('');
  return `<div class="table-wrap"><table class="plain survey"><caption>The ${survey.pools} busiest pools, ${esc(shortDate(survey.runDate))}. Each name opens that pool.</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
