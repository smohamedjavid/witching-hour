import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { surveySentence, surveyTableHtml, sortRows, shortDate } from '../public/js/survey.js';

const mk = (name, weeks, p, rho, result, extra = {}) => ({
  address: 'A'.repeat(32) + name.length,
  name,
  dex: 'Orca',
  volume24: 1e6,
  weeks,
  measures: {
    volume: { shuffle: p == null ? null : { p }, oos: rho == null ? null : { rho, held: rho > 0.2 }, result },
    range: { result: 'keeps' },
    wick: { result: 'short' },
  },
  ...extra,
});
const survey = (counts, rows) => ({ runDate: '2026-12-15', pools: counts.keeps + counts['does not'] + counts.short, minWeeks: 8, headline: 'volume', counts: { volume: counts }, selection: { candidates: 9 }, rows });

test('the sentence carries the counts and the run date', () => {
  const s = surveySentence(survey({ keeps: 30, 'does not': 10, short: 40 }, []));
  assert.match(s, /Of the 80 busiest Solana pools we could find on 15 Dec, 30 keep a weekly clock/);
  assert.match(s, /10 do not/);
  assert.match(s, /other 40 have too little history: under 8 full weeks/);
  assert.doesNotMatch(s, /Nearly all|Almost none/);
});

test('the sentence says so when nearly all or almost none pass', () => {
  assert.match(surveySentence(survey({ keeps: 38, 'does not': 2, short: 5 }, [])), /Nearly all of the 40 old enough to test keep one/);
  assert.match(surveySentence(survey({ keeps: 1, 'does not': 29, short: 5 }, [])), /Almost none of the 30 old enough to test keep one/);
  assert.doesNotMatch(surveySentence(survey({ keeps: 3, 'does not': 2, short: 5 }, [])), /Nearly all|Almost none/);
});

test('sorting by column keeps ties in busiest-first order and puts missing values last', () => {
  const rows = [mk('b', 10, 0.01, 0.5, 'keeps'), mk('a', 40, 0.3, 0.1, 'does not'), mk('c', 2, null, null, 'short'), mk('dd', 40, 0.001, 0.9, 'keeps')];
  assert.deepEqual(sortRows(rows, 'weeks', -1).map((r) => r.name), ['a', 'dd', 'b', 'c']);
  assert.deepEqual(sortRows(rows, 'shuffle', 1).map((r) => r.name), ['dd', 'b', 'a', 'c']);
  assert.deepEqual(sortRows(rows, 'later', 1).map((r) => r.name), ['dd', 'b', 'a', 'c']);
  assert.deepEqual(sortRows(rows, 'volume', 1).map((r) => r.name), ['b', 'dd', 'a', 'c']);
  assert.deepEqual(sortRows(rows, 'name', 1).map((r) => r.name), ['a', 'b', 'c', 'dd']);
  assert.deepEqual(sortRows(rows, 'rank', 1).map((r) => r.rank), [1, 2, 3, 4]);
});

test('the table opens each pool, escapes names, and marks the sorted column', () => {
  const html = surveyTableHtml(survey({ keeps: 1, 'does not': 0, short: 1 }, [mk('<b>x</b>', 20, 0.001, 0.7, 'keeps'), mk('young', 1, null, null, 'short')]), { key: 'weeks', dir: -1 });
  assert.ok(!html.includes('<b>x</b>'));
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(html, /data-pool="A{32}\d+"/);
  assert.match(html, /aria-sort="descending"/);
  assert.match(html, /too little history/);
  assert.match(html, /held, 0\.70/);
});

test('the saved survey file is consistent: counts add up and every row opens a real address', () => {
  const s = JSON.parse(readFileSync(new URL('../public/data/survey.json', import.meta.url), 'utf8'));
  assert.equal(s.rows.length, s.pools);
  for (const m of ['volume', 'range', 'wick']) {
    const c = s.counts[m];
    assert.equal(c.keeps + c['does not'] + c.short, s.pools);
    assert.equal(s.rows.filter((r) => r.measures[m].result === 'keeps').length, c.keeps);
  }
  for (const r of s.rows) {
    assert.match(r.address, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    const v = r.measures.volume;
    if (v.result === 'keeps') assert.ok(v.shuffle.flag && v.oos.flag && r.weeks >= s.minWeeks);
    if (r.weeks < s.minWeeks) assert.equal(v.result, 'short');
  }
  assert.equal(JSON.stringify(s).includes('COINGECKO'), false);
  assert.equal(shortDate(s.runDate).length > 3, true);
});
