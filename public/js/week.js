// My week: a wallet's holdings put together into one week of thin hours.

import { DataError, getHistory, getTokenPools } from './api.js';
import { checkWallet } from './lib/walletinput.js';
import { buildObservations, hourOfDayStats } from './lib/hourweek.js';
import { analyzeMeasure } from './lib/analyze.js';
import { combine } from './lib/verdict.js';
import { combineWeek } from './lib/week.js';
import { canonicalZone, localParts, hourLabel } from './lib/time.js';
import { fmtUsd, fmtPct } from './lib/format.js';
import { buildCells, extremeWindows, esc } from './render.js';
import { dialMarkup } from './dial.js';

const $ = (s, r = document) => r.querySelector(s);
const zone = (() => {
  try {
    return canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  } catch {
    return 'UTC';
  }
})();
const zoneLabel = zone === 'UTC' ? 'UTC' : zone.replace(/_/g, ' ');
const TOP = 5;
const DUST = 1; // US dollars: smaller holdings are not looked at
const STEPS = ['Read the wallet', 'Find the main pools', 'Load their hourly history', 'Draw the week'];
let run = 0;

function setBody(name) {
  document.body.dataset.state = name;
  $('#w-loading').hidden = name !== 'loading';
  $('#w-ready').hidden = name !== 'ready';
  $('.finder').hidden = false;
}
function progress(step, frac, text) {
  $('#w-steps').innerHTML = STEPS.map((s, i) => `<li data-state="${i < step ? 'done' : i === step ? 'now' : 'todo'}">${esc(s)}</li>`).join('');
  const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
  $('#w-bar-fill').style.width = pct + '%';
  $('#w-bar').setAttribute('aria-valuenow', String(pct));
  if (text) $('#w-text').textContent = text;
}
const say = (t, bad = false) => {
  const el = $('#wallet-msg');
  el.textContent = t;
  el.classList.toggle('bad', bad);
};

async function readWallet(address, signal) {
  let r;
  try {
    r = await fetch('/api/wallet?address=' + encodeURIComponent(address), { signal, headers: { accept: 'application/json' } });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new DataError('network', 'Could not reach the site’s data service. Check your connection and try again.');
  }
  let body = null;
  try {
    body = await r.json();
  } catch {
    /* not JSON */
  }
  if (!r.ok) throw new DataError(body?.error || 'server', body?.message || 'The wallet could not be read. Try again in a moment.', body?.retryAfter);
  return body;
}

function analyse(obs, pool) {
  const inline = () => new Promise((resolve) => setTimeout(() => resolve({ volume: analyzeMeasure(obs, 'volume', pool, { profiles: false }) }), 20));
  try {
    const w = new Worker('/js/worker.js', { type: 'module' });
    return new Promise((resolve) => {
      w.onmessage = (e) => {
        w.terminate();
        resolve(e.data.results);
      };
      w.onerror = () => {
        w.terminate();
        inline().then(resolve);
      };
      w.postMessage({ id: 1, obs, measures: ['volume'], pool, shuffles: 1000 });
    });
  } catch {
    return inline();
  }
}

const symbolOf = (h) => h.symbol || h.name || h.mint.slice(0, 4) + '…' + h.mint.slice(-4);

async function show(address) {
  const my = ++run;
  setBody('loading');
  progress(0, 0.03, 'Reading the wallet from the Solana network.');
  try {
    const w = await readWallet(address, undefined);
    if (my !== run) return;
    const priced = w.holdings.filter((h) => h.valueUsd >= DUST);
    const cash = priced.filter((h) => h.stable);
    const tradable = priced.filter((h) => !h.stable);
    const picked = tradable.slice(0, TOP);
    const rows = [];
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [i, h] of picked.entries()) {
      const base = 0.12 + (0.8 * i) / Math.max(1, picked.length);
      const span = 0.8 / Math.max(1, picked.length);
      progress(1, base, `${symbolOf(h)}: looking for its main pool.`);
      let pools = [];
      try {
        pools = await getTokenPools(h.mint);
      } catch (e) {
        if (!(e instanceof DataError) || e.code !== 'not_found') throw e;
      }
      if (my !== run) return;
      if (!pools.length) {
        rows.push({ h, status: 'nopool' });
        continue;
      }
      const pool = pools[0];
      progress(2, base + span * 0.3, `${symbolOf(h)}: loading the hourly history of ${pool.name}.`);
      const hist = await getHistory(pool.address, { pages: 0, onWait: (s) => progress(2, base + span * 0.3, `The data service is busy. Waiting ${s} seconds, then continuing.`) });
      if (my !== run) return;
      const obs = buildObservations(hist.candles, zone, nowSec);
      if (obs.weeksFull < 4) {
        rows.push({ h, pool, obs, status: 'short' });
        continue;
      }
      progress(2, base + span * 0.7, `${symbolOf(h)}: running the tests.`);
      const res = (await analyse(obs, pool.address)).volume;
      if (my !== run) return;
      rows.push({ h, pool, obs, res, cells: buildCells(obs, 'volume', res), status: 'ok' });
    }
    progress(3, 0.96, 'Drawing the week.');
    render({ w, rows, cash, tradable, picked });
    setBody('ready');
    $('#w-title').setAttribute('tabindex', '-1');
    $('#w-title').focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  } catch (e) {
    if (e?.name === 'AbortError' || my !== run) return;
    setBody('home');
    say(e instanceof DataError ? e.message : 'Something went wrong. Try again in a moment.', true);
  }
}

function spanText(start) {
  return `${hourLabel(start)} and ${hourLabel(start + 3)}`;
}

function render({ w, rows, cash, tradable, picked }) {
  const ok = rows.filter((r) => r.status === 'ok');
  const pricedTradable = tradable.reduce((a, h) => a + h.valueUsd, 0);
  const analysedValue = ok.reduce((a, r) => a + r.h.valueUsd, 0);
  const cashValue = cash.reduce((a, h) => a + h.valueUsd, 0);
  const meta = [`${w.counts.tokens} ${w.counts.tokens === 1 ? 'token' : 'tokens'} held`, `${fmtUsd(pricedTradable + cashValue)} in all that CoinGecko can price`];
  if (w.truncated) meta.push(`only the first ${w.counts.looked} token accounts were priced`);
  $('#w-meta').textContent = meta.join(', ') + '.';

  let finding;
  let cells;
  if (!ok.length) {
    finding = tradable.length
      ? 'None of the largest holdings has a pool with at least four full weeks of history, so there is no week to show. The rows below say why for each one.'
      : 'This wallet holds nothing the site can put a pool and a price on, apart from stablecoins, so there is no week to show.';
    cells = Array.from({ length: 168 }, () => ({ bin: 0, solid: false, nodata: true }));
  } else {
    const cw = combineWeek(ok.map((r) => ({ value: r.h.valueUsd, cells: r.cells })));
    cells = cw.cells;
    const st = cw.stretch;
    const pct = Math.round(st.share * 100);
    const realPct = Math.round(st.realShare * 100);
    if (st.share >= 0.5) {
      finding = `Between ${spanText(st.start)}, most of what this wallet holds is thin: ${pct}% of the value we could analyse is in pools trading under half their usual volume. ${realPct >= 50 ? `For tokens worth ${realPct}% of it, the test calls those hours reliably thin, not luck.` : realPct > 0 ? `For tokens worth ${realPct}% of it the test calls those hours reliably thin; for the rest they could be luck.` : 'The test cannot tell those hours from luck for any of them.'}`;
    } else {
      finding = `There is no time of day when most of this wallet is thin on every day of the week. The worst stretch is between ${spanText(st.start)}, averaging ${pct}% of the value we could analyse across the week.${cw.hours ? '' : ' No single hour of the week has more than half of the value thin.'}`;
    }
    if (cw.hours) finding += st.share >= 0.5 ? ` Across the week, ${cw.hours} of the 168 hours have most of the value thin.` : ` On some days it is worse: ${cw.hours} of the 168 hours have most of the value thin.`;
  }
  const covered = pricedTradable ? Math.round((analysedValue / pricedTradable) * 100) : 0;
  $('#w-finding').textContent = `${finding}${ok.length ? ` This covers ${ok.length} of ${tradable.length} non-stablecoin ${tradable.length === 1 ? 'holding' : 'holdings'}, ${covered}% of their value.` : ''}`;

  const now = (() => {
    const p = localParts(Math.floor(Date.now() / 1000), zone);
    return { dow: p.dow, hour: p.hour, minute: p.minute, zoneShort: zone === 'UTC' ? 'UTC' : zone.split('/').pop().replace(/_/g, ' ') };
  })();
  $('#w-dial').innerHTML = dialMarkup(cells, { now, label: `The share of this wallet's value that is in a thin hour, for every hour of the week, ${zoneLabel}. Midnight at the top, Monday innermost.` });
  $('#dial')?.removeAttribute('tabindex');
  $('#w-caption').innerHTML = `Share of the wallet’s value in thin hours, by hour of the week, ${esc(zoneLabel)}. Prices and hourly volume: <a href="https://www.coingecko.com/en/api" rel="noopener">Data by CoinGecko API</a>. Holdings read from the Solana network.`;

  // rows
  const line = (r) => {
    const sym = esc(symbolOf(r.h));
    const value = `${fmtUsd(r.h.valueUsd)}`;
    if (r.status === 'nopool') return `<tr><th scope="row">${sym}</th><td class="r">${value}</td><td colspan="4">No pool found for this token, so there is no week to show.</td></tr>`;
    const poolLink = `<a href="/?pool=${esc(r.pool.address)}&amp;tz=${encodeURIComponent(zone)}">${esc(r.pool.name)}</a>${r.pool.dex ? `<span class="sub">${esc(r.pool.dex)}</span>` : ''}`;
    if (r.status === 'short') {
      return `<tr><th scope="row">${sym}</th><td class="r">${value}</td><td>${poolLink}</td><td class="r">${r.obs.weeksFull}</td><td colspan="2">Too little history: ${r.obs.weeksFull} full ${r.obs.weeksFull === 1 ? 'week' : 'weeks'}, and the test needs 4. Left out of the combined week.</td></tr>`;
    }
    const c = combine(r.res, r.res.oos);
    const win = extremeWindows(hourOfDayStats(r.obs, 'all'), 'volume', 3);
    const thin = win ? `${hourLabel(win.lo.start)} to ${hourLabel(win.lo.start + 3)}, ${fmtUsd(win.lo.value)} an hour` : 'not enough hours with trades';
    return `<tr><th scope="row">${sym}</th><td class="r">${value}</td><td>${poolLink}</td><td class="r">${r.obs.weeksFull}</td><td>${esc(c.label)}</td><td>${esc(thin)}</td></tr>`;
  };
  const rowsHtml = rows.map(line).join('');
  const notes = [];
  if (cash.length) notes.push(`Stablecoins (${cash.map((h) => esc(symbolOf(h))).join(', ')}, ${fmtUsd(cashValue)}) are listed here and left out of the week: they are held to be spent, not exited.`);
  const rest = tradable.slice(picked.length);
  if (rest.length) notes.push(`${rest.length} smaller ${rest.length === 1 ? 'holding is' : 'holdings are'} not analysed (${esc(rest.slice(0, 6).map(symbolOf).join(', '))}${rest.length > 6 ? ', and more' : ''}), worth ${fmtUsd(rest.reduce((a, h) => a + h.valueUsd, 0))} together.`);
  if (w.counts.unpriced) notes.push(`${w.counts.unpriced} ${w.counts.unpriced === 1 ? 'token has' : 'tokens have'} no price or pool on CoinGecko, so ${w.counts.unpriced === 1 ? 'it is' : 'they are'} not in the week.`);
  const dust = w.holdings.length - w.holdings.filter((h) => h.valueUsd >= DUST).length;
  if (dust) notes.push(`${dust} priced ${dust === 1 ? 'token is' : 'tokens are'} worth under ${fmtUsd(DUST)} and ${dust === 1 ? 'is' : 'are'} skipped.`);
  $('#w-rows').innerHTML =
    (rows.length
      ? `<div class="table-wrap"><table class="plain wk"><caption>The largest holdings and what each one’s week looks like</caption><thead><tr><th scope="col">Token</th><th scope="col" class="r">Value</th><th scope="col">Main pool</th><th scope="col" class="r">Full weeks</th><th scope="col">Real or luck</th><th scope="col">Its thinnest three hours</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
      : '<p>No holding to show.</p>') + notes.map((n) => `<p class="small">${n}</p>`).join('');
}

$('#wallet-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = checkWallet($('#wallet-input').value);
  if (c.kind !== 'address') {
    if (c.kind === 'secret') $('#wallet-input').value = ''; // never leave a secret sitting in the field
    say(c.message, true);
    return;
  }
  say('');
  show(c.address);
});
