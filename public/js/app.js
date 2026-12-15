// Witching Hour: page logic. State lives in the address bar (pool, measure, zone and a few settings),
// the statistics live in ./lib, the markup builders in ./render.js and ./dial.js.

import { ADDRESS_RE, DataError, getHistory, getPool, getTokenPools, searchPools, trendingPools } from './api.js';
import { checkQuery } from './lib/query.js';
import { looksWrong, shortHistory, sortPools, sortTrending, ageDays, MIN_HISTORY_DAYS } from './lib/poolcheck.js';
import { recencyCheck } from './lib/recency.js';
import { surveySentence, surveyTableHtml, shortDate } from './survey.js';
import { dialMarkup as homeDialMarkup } from './dial.js';
import { buildObservations, MEASURES, silentShare, hourOfDayStats } from './lib/hourweek.js';
import { combine } from './lib/verdict.js';
import { nextThinWindow, windowFigures, nextThinSentence } from './lib/nextthin.js';
import { DEFAULT_SHUFFLES } from './lib/shuffle.js';
import { analyzeMeasure } from './lib/analyze.js';
import { isValidZone, localParts, hourLabel, canonicalZone } from './lib/time.js';
import { stopMap, pickStopDefault, STOP_OPTIONS, HOLD_OPTIONS } from './lib/stops.js';
import { overnightMoves } from './lib/overnight.js';
import { sessionShares } from './lib/sessions.js';
import { quietestStretch } from './lib/planner.js';
import { buildIcs } from './lib/ics.js';
import { fmtUsd, fmtDays, fmtTimes } from './lib/format.js';
import { DIAL, cellAt, cellPath } from './lib/geometry.js';
import { RAMP, INK } from './lib/colors.js';
import { dialMarkup, nowMarkup, cellStroke } from './dial.js';
import {
  MEASURE,
  buildCells,
  calendarHtml,
  esc,
  exitHtml,
  extremeWindows,
  realLowWindow,
  tipHtml,
  weekMedian,
  findingCandidates,
  findingHtml,
  hourTableHtml,
  legendHtml,
  nightsHtml,
  readoutHtml,
  realHtml,
  sessionsHtml,
  stopsHtml,
} from './render.js';
import { canvasToBlob, copyText, download, drawShareCard } from './share.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const localZone = (() => {
  try {
    return canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  } catch {
    return 'UTC';
  }
})();
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const DEFAULTS = { m: 'volume', view: 'dial', wake: 7, bed: 23, order: 2000, stop: 0.2, hold: 12 };
const state = { pool: null, tz: localZone, ...DEFAULTS, stopAuto: true };

let data = null; // { info, candles, source, alts, fromToken, tokenCount }
const obsCache = new Map(); // zone -> observations
const testCache = new Map(); // pool|zone -> { volume, range, wick }
let cur = { zone: localZone, obs: null, tests: null };
let loadToken = 0;
let abortLoad = null;
let introPending = false;
let hover = null;
let pinned = null; // slot picked by click or keys; null means "the current hour"
let lastNowSlot = -1;
let lastRenderedCells = null;
let lastMed = NaN;

// ---------------------------------------------------------------- address bar

function readUrl() {
  const p = new URLSearchParams(location.search);
  const pool = p.get('pool') || '';
  state.pool = ADDRESS_RE.test(pool) ? pool : null;
  state.m = MEASURES.includes(p.get('m')) ? p.get('m') : DEFAULTS.m;
  const tz = p.get('tz');
  state.tz = tz && isValidZone(tz) ? tz : localZone;
  state.view = p.get('view') === 'table' ? 'table' : 'dial';
  const int = (k, d, lo, hi) => {
    const v = Number(p.get(k));
    return p.has(k) && Number.isInteger(v) && v >= lo && v <= hi ? v : d;
  };
  state.wake = int('wake', DEFAULTS.wake, 0, 23);
  state.bed = int('bed', DEFAULTS.bed, 0, 23);
  const o = Number(p.get('order'));
  state.order = p.has('order') && Number.isFinite(o) && o >= 0 && o < 1e12 ? o : DEFAULTS.order;
  const st = Number(p.get('stop'));
  const ho = Number(p.get('hold'));
  state.stopAuto = !(STOP_OPTIONS.includes(st) && HOLD_OPTIONS.includes(ho));
  if (!state.stopAuto) {
    state.stop = st;
    state.hold = ho;
  }
}

function writeUrl(push = false) {
  const p = new URLSearchParams();
  if (state.pool) {
    p.set('pool', state.pool);
    p.set('m', state.m);
    p.set('tz', state.tz);
    if (state.view !== DEFAULTS.view) p.set('view', state.view);
    for (const k of ['wake', 'bed', 'order']) if (state[k] !== DEFAULTS[k]) p.set(k, state[k]);
    if (!state.stopAuto) {
      p.set('stop', state.stop);
      p.set('hold', state.hold);
    }
  }
  const url = location.pathname + (p.toString() ? '?' + p.toString() : '');
  if (url === location.pathname + location.search) return;
  history[push ? 'pushState' : 'replaceState'](null, '', url);
}

// ---------------------------------------------------------------- helpers

const zoneLabel = (z) => (z === 'UTC' ? 'UTC' : z.replace(/_/g, ' '));
const zoneShort = (z) => (z === 'UTC' ? 'UTC' : z.split('/').pop().replace(/_/g, ' '));

function withTransition(fn) {
  if (document.startViewTransition && !reducedMotion()) {
    try {
      document.startViewTransition(fn);
      return;
    } catch {
      /* fall through */
    }
  }
  fn();
}

function setBodyState(name) {
  document.body.dataset.state = name;
  if (name === 'home') renderHomeDial();
  else $('#home-dial').innerHTML = ''; // the page's own dial uses the same ids
  $('#home').hidden = name !== 'home';
  $('#loading').hidden = name !== 'loading';
  $('#problem').hidden = name !== 'problem';
  $('#ready').hidden = name !== 'ready';
}

function showProblem(title, text, retry) {
  setBodyState('problem');
  $('#problem-title').textContent = title;
  $('#problem-text').textContent = text;
  const btn = $('#problem-retry');
  btn.hidden = !retry;
  btn.onclick = retry || null;
  document.title = 'Witching Hour';
}

function friendly(e) {
  if (e instanceof DataError) {
    if (e.code === 'not_found') return ['Nothing found at that address', 'No pool or token with that address was found on Solana. Check that it is a Solana address and that it is copied in full, or search by name instead.'];
    if (e.code === 'bad_request') return ['That could not be looked up', 'The data service would not take that. Use letters and numbers for a name, or paste a Solana address in full.'];
    if (e.code === 'rate_limited') return ['The data service asked us to slow down', e.message];
    if (e.code === 'offline' || e.code === 'network') return ['No connection', e.message];
    return ['The data could not be loaded', e.message];
  }
  return ['Something went wrong', 'The page hit an unexpected problem. Try again, and if it keeps happening, reload the page.'];
}

function nowParts(zone) {
  const p = localParts(Math.floor(Date.now() / 1000), zone);
  return { dow: p.dow, hour: p.hour, minute: p.minute, slot: p.dow * 24 + p.hour, zoneShort: zoneShort(zone), y: p.y, m: p.m, d: p.d };
}

function getObs(zone) {
  let o = obsCache.get(zone);
  if (!o) {
    o = buildObservations(data.candles, zone, Math.floor(Date.now() / 1000));
    obsCache.set(zone, o);
  }
  return o;
}

// ---------------------------------------------------------------- shuffle tests, off the main thread

let worker = null;
let workerSeq = 0;
const pending = new Map();

function runTests(obs, pool) {
  const job = { obs, measures: MEASURES, pool, shuffles: DEFAULT_SHUFFLES };
  const inline = () =>
    new Promise((resolve) =>
      setTimeout(() => {
        const results = {};
        for (const m of MEASURES) results[m] = analyzeMeasure(obs, m, pool, { shuffles: DEFAULT_SHUFFLES, profiles: true });
        resolve(results);
      }, 20),
    );
  try {
    if (!worker) {
      worker = new Worker('/js/worker.js', { type: 'module' });
      worker.onmessage = (e) => {
        const p = pending.get(e.data.id);
        if (p) {
          pending.delete(e.data.id);
          p.resolve(e.data.results);
        }
      };
      worker.onerror = () => {
        for (const [, p] of pending) p.fallback();
        pending.clear();
        worker = null;
      };
    }
    return new Promise((resolve) => {
      const id = ++workerSeq;
      pending.set(id, { resolve, fallback: () => inline().then(resolve) });
      worker.postMessage({ id, ...job });
    });
  } catch {
    return inline();
  }
}

function ensureTests() {
  const key = state.pool + '|' + cur.zone;
  const hit = testCache.get(key);
  if (hit) {
    cur.tests = hit;
    return;
  }
  cur.tests = null;
  const forZone = cur.zone;
  const forPool = state.pool;
  runTests(cur.obs, state.pool).then((res) => {
    testCache.set(forPool + '|' + forZone, res);
    if (state.pool === forPool && cur.zone === forZone) {
      cur.tests = res;
      renderTestsArrived();
    }
  });
}

// ---------------------------------------------------------------- loading a pool

const STEPS = ['lookup', 'candles', 'draw'];
/** step: which of the three is under way; frac: how far along the whole load is (0 to 1). */
function setProgress(step, frac, text) {
  const at = STEPS.indexOf(step);
  $$('#steps li').forEach((li, i) => (li.dataset.state = i < at ? 'done' : i === at ? 'now' : 'todo'));
  const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
  $('#bar-fill').style.width = pct + '%';
  $('#bar').setAttribute('aria-valuenow', String(pct));
  if (text) $('#loading-text').textContent = text;
}
const setLoadingText = (t) => ($('#loading-text').textContent = t);

async function loadPool(address, { push = true } = {}) {
  const token = ++loadToken;
  abortLoad?.abort();
  abortLoad = new AbortController();
  const signal = abortLoad.signal;
  hideMessage();
  $('#finder-results').innerHTML = '';
  setBodyState('loading');
  setProgress('lookup', 0.04, 'Looking the pool up.');
  $('#loading').setAttribute('aria-busy', 'true');
  try {
    let info;
    let alts = [];
    let fromToken = false;
    let tokenCount = 0;
    try {
      info = await getPool(address, { signal });
    } catch (e) {
      if (!(e instanceof DataError) || e.code !== 'not_found') throw e;
      setProgress('lookup', 0.08, 'That is not a pool address. Looking for the token’s pools.');
      const pools = await getTokenPools(address, { signal });
      if (!pools.length) throw e;
      info = pools[0];
      alts = pools.slice(1, 6);
      tokenCount = pools.length;
      fromToken = true;
    }
    if (token !== loadToken) return;
    setProgress('candles', 0.15, `Fetching hourly candles for ${info.name}.`);
    const hist = await getHistory(info.address, {
      signal,
      onProgress: ({ candles }) => token === loadToken && setProgress('candles', 0.15 + 0.7 * Math.min(1, candles / 5000), `Fetching hourly candles for ${info.name}: ${candles.toLocaleString('en-US')} so far.`),
      onWait: (s) => token === loadToken && setLoadingText(`The data service is busy. Waiting ${s} seconds, then continuing.`),
    });
    if (token !== loadToken) return;
    if (!hist.candles.length) {
      showProblem('No trades on record', `${info.name} has no hourly candles. It may be brand new, or it may have never traded. Try another pool.`, null);
      state.pool = null;
      writeUrl(false);
      return;
    }
    setProgress('draw', 0.92, 'Drawing the dial.');
    data = { info, candles: hist.candles, source: hist.source, alts, fromToken, tokenCount, tokenAddress: fromToken ? address : null };
    obsCache.clear();
    state.pool = info.address;
    cur.zone = state.tz;
    cur.obs = getObs(cur.zone);
    pinned = null;
    hover = null;
    introPending = true;
    if (state.stopAuto) {
      const pick = pickStopDefault(cur.obs);
      state.stop = pick.stop;
      state.hold = pick.hold;
    }
    ensureTests();
    writeUrl(push);
    document.title = `${info.name}: Witching Hour`;
    setBodyState('ready');
    $('#loading').setAttribute('aria-busy', 'false');
    syncControls();
    renderAll();
    $('#pool-title').setAttribute('tabindex', '-1');
    if (push || document.activeElement === document.body) $('#pool-title').focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  } catch (e) {
    if (e?.name === 'AbortError' || token !== loadToken) return;
    const [title, text] = friendly(e);
    state.pool = null;
    showProblem(title, text, () => loadPool(address, { push: false }));
    $('#problem-retry').textContent = 'Try again';
  }
}

function goHome(push = true) {
  loadToken++;
  abortLoad?.abort();
  state.pool = null;
  data = null;
  cur = { zone: state.tz, obs: null, tests: null };
  setBodyState('home');
  writeUrl(push);
  document.title = 'Witching Hour: which hours of the week are risky for a small Solana token';
  $('#finder-input').value = '';
  hideMessage();
  $('#finder-results').innerHTML = '';
}

// ---------------------------------------------------------------- finder

function showMessage(text, bad = false) {
  const el = $('#finder-msg');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}
const hideMessage = () => showMessage('');

async function handleQuery(q) {
  $('#finder-results').innerHTML = '';
  const c = checkQuery(q);
  if (c.kind === 'bad') {
    showMessage(c.message, true);
    return;
  }
  if (c.kind === 'address') return loadPool(c.address);
  const text = c.text;
  showMessage('Searching.');
  try {
    const list = sortPools(await searchPools(text)).slice(0, 8);
    if (!list.length) {
      showMessage(`No Solana pool matched “${text}”. Check the spelling, try the ticker, or paste an address.`, true);
      return;
    }
    if (list.length === 1) return loadPool(list[0].address);
    const odd = list.filter((p) => looksWrong(p)).length;
    showMessage(`${list.length} pools match. Pick one, busiest first.${odd ? ` ${odd === 1 ? 'One looks' : odd + ' look'} wrong and ${odd === 1 ? 'is' : 'are'} listed last.` : ''}`);
    $('#finder-results').innerHTML = list.map(poolRow).join('');
  } catch (e) {
    showMessage(friendly(e)[1], true);
  }
}

const whenOpened = (p) => (p.createdAt ? `opened ${new Date(p.createdAt).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : '');

function poolRow(p) {
  const bits = [p.dex, Number.isFinite(p.reserveUsd) ? `liquidity ${fmtUsd(p.reserveUsd)}` : '', whenOpened(p)].filter(Boolean);
  const flags = [];
  if (looksWrong(p)) flags.push(`Looks wrong: ${fmtUsd(p.reserveUsd)} of liquidity next to ${fmtUsd(p.volume24 || 0)} traded in a day is not a real market.`);
  if (shortHistory(p)) flags.push(`Under ${MIN_HISTORY_DAYS / 7} weeks old: no verdict yet.`);
  return `<li><button type="button" data-pool="${esc(p.address)}"><span class="res-name">${esc(p.name)}</span><span class="res-vol">${Number.isFinite(p.volume24) ? fmtUsd(p.volume24) + ' today' : ''}</span><span class="res-meta">${esc(bits.join(', '))}</span>${flags.map((f) => `<span class="res-flag">${esc(f)}</span>`).join('')}</button></li>`;
}

async function loadTrending() {
  const ul = $('#trending');
  try {
    const all = sortTrending(await trendingPools());
    if (!all.length) throw new Error('empty');
    const old = all.filter((p) => !shortHistory(p));
    const young = all.filter((p) => shortHistory(p));
    const list = [...old.slice(0, 6), ...young.slice(0, old.length >= 6 ? 3 : 9 - Math.min(6, old.length))];
    ul.innerHTML = list
      .map((p) => {
        const days = ageDays(p);
        const note = [p.dex, Number.isFinite(p.volume24) ? fmtUsd(p.volume24) + ' traded in 24 hours' : ''].filter(Boolean).join(', ');
        const mark = shortHistory(p) ? `<span class="pick-short">${Number.isFinite(days) && days >= 1 ? Math.floor(days) + (Math.floor(days) === 1 ? ' day' : ' days') + ' old' : 'Opened today'}: under ${MIN_HISTORY_DAYS / 7} weeks of history, so no verdict yet.</span>` : '';
        return `<li><button type="button" class="pick${mark ? ' short' : ''}" data-pool="${esc(p.address)}"><span class="pick-name">${esc(p.name)}</span><span class="pick-note">${esc(note)}</span>${mark}</button></li>`;
      })
      .join('');
  } catch (e) {
    ul.innerHTML = `<li><p class="hint">Trending pools could not be loaded right now. Search above, or use one of the three pools beside this list.</p></li>`;
  }
}

// ---------------------------------------------------------------- first screen: the saved dial and the survey

let homeData = null;
let surveyData = null;
let surveySort = { key: 'rank', dir: 1 };

async function loadStatic(name) {
  try {
    const r = await fetch(`/data/${name}.json`, { headers: { accept: 'application/json' } });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

function renderHomeDial() {
  const host = $('#home-dial');
  if (!homeData) {
    host.innerHTML = '';
    return;
  }
  const h = homeData;
  const now = nowParts('UTC');
  const first = new Date(h.first * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const last = new Date(h.last * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const label = `Traded volume by hour of the week for ${h.pool.name}, UTC, saved data. Midnight at the top, Monday innermost. Open the pool for the full view.`;
  host.innerHTML =
    `<div class="dial-host">${homeDialMarkup(h.cells, { now, label, intro: !reducedMotion() })}</div>` +
    `<figcaption class="home-say"><p class="finding">${h.finding}</p>` +
    `<p class="caption">${esc(h.pool.name)}${h.pool.dex ? ' on ' + esc(h.pool.dex) : ''}, traded volume, UTC, ${esc(first)} to ${esc(last)}. Saved ${esc(shortDate(h.runDate))}; opening the pool loads it live in your time zone. <a href="https://www.coingecko.com/en/api" rel="noopener">Data by CoinGecko API</a></p></figcaption>`;
  $('#dial')?.removeAttribute('tabindex');
  if (!reducedMotion()) setTimeout(() => $('#home-dial #dial')?.classList.remove('intro'), 3400);
  const hn = $('#home-next');
  if (hn) hn.dataset.sig = '';
  renderHomeNext();
}

function renderSurvey() {
  const box = $('#survey');
  if (!surveyData) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('#survey-line').textContent = surveySentence(surveyData);
  const sel = surveyData.selection;
  $('#survey-note').textContent = `Each pool got the shuffle test and the earlier-against-later-weeks check on its volume, with fixed seeds, and the pools are judged together with the same 10% false discovery control the dial uses for hours. The list is the busiest by 24-hour volume among ${sel.candidates} pools found through CoinGecko's trending list, name search and token pools; it is not a census of Solana.`;
  if (!$('#survey-table').hidden) $('#survey-table').innerHTML = surveyTableHtml(surveyData, surveySort);
}

function bindSurvey() {
  $('#survey-toggle').addEventListener('click', () => {
    const box = $('#survey-table');
    const open = box.hidden;
    box.hidden = !open;
    $('#survey-toggle').setAttribute('aria-expanded', String(open));
    $('#survey-toggle').textContent = open ? 'Hide the table' : 'Show the table';
    if (open) box.innerHTML = surveyTableHtml(surveyData, surveySort);
  });
  $('#survey-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-sort]');
    if (!b) return;
    const key = b.dataset.sort;
    surveySort = surveySort.key === key ? { key, dir: -surveySort.dir } : { key, dir: 1 };
    $('#survey-table').innerHTML = surveyTableHtml(surveyData, surveySort);
    $(`#survey-table button[data-sort="${key}"]`)?.focus();
  });
}

// ---------------------------------------------------------------- controls

function syncControls() {
  $$('input[name="measure"]').forEach((r) => (r.checked = r.value === state.m));
  $('#z-local-label').textContent = `My time (${zoneLabel(localZone)})`;
  const which = state.tz === localZone ? 'local' : state.tz === 'UTC' ? 'UTC' : 'other';
  $$('input[name="zone"]').forEach((r) => (r.checked = r.value === which));
  $('#zone-other').hidden = which !== 'other';
  if (which === 'other') $('#zone-input').value = state.tz;
  $('#wake').value = String(state.wake);
  $('#bed').value = String(state.bed);
  $('#order').value = String(state.order);
  $$('input[name="stop"]').forEach((r) => (r.checked = Number(r.value) === state.stop));
  $$('input[name="hold"]').forEach((r) => (r.checked = Number(r.value) === state.hold));
  $$('.viewswitch .tab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  $('#measure-help').textContent = MEASURE[state.m].help;
}

function zoneChanged() {
  if (!data) return;
  cur.zone = state.tz;
  cur.obs = getObs(cur.zone);
  ensureTests();
  writeUrl(true);
  withTransition(() => renderAll());
}

function bindControls() {
  const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${hourLabel(h)}</option>`).join('');
  $('#wake').innerHTML = hours;
  $('#bed').innerHTML = hours;
  try {
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Asia/Singapore', 'Australia/Sydney'];
    $('#zone-list').innerHTML = zones.concat(zones.includes('UTC') ? [] : ['UTC']).map((z) => `<option value="${z}"></option>`).join('');
  } catch {
    /* the input still accepts typed names */
  }

  $('#finder-form').addEventListener('submit', (e) => {
    e.preventDefault();
    handleQuery($('#finder-input').value);
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-pool]');
    if (b) {
      e.preventDefault();
      loadPool(b.dataset.pool);
    }
    const alt = e.target.closest('a[data-pool]');
    if (alt) {
      e.preventDefault();
      loadPool(alt.dataset.pool);
    }
  });
  $('#wordmark').addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    withTransition(() => goHome(true));
  });

  $$('input[name="measure"]').forEach((r) =>
    r.addEventListener('change', () => {
      state.m = r.value;
      if (!data) return;
      writeUrl(true);
      $('#measure-help').textContent = MEASURE[state.m].help;
      withTransition(() => {
        renderStage();
        renderShare();
      });
    }),
  );

  $$('input[name="zone"]').forEach((r) =>
    r.addEventListener('change', () => {
      if (r.value === 'local') state.tz = localZone;
      else if (r.value === 'UTC') state.tz = 'UTC';
      else {
        $('#zone-other').hidden = false;
        $('#zone-input').focus();
        return;
      }
      $('#zone-other').hidden = r.value !== 'other';
      $('#zone-msg').textContent = '';
      zoneChanged();
    }),
  );
  $('#zone-input').addEventListener('change', () => {
    const v = $('#zone-input').value.trim();
    if (isValidZone(v)) {
      $('#zone-msg').textContent = '';
      $('#zone-msg').classList.remove('bad');
      state.tz = v;
      zoneChanged();
    } else {
      $('#zone-msg').textContent = 'That is not a time zone name this browser knows. Use a name like Asia/Tokyo or America/Chicago.';
      $('#zone-msg').classList.add('bad');
    }
  });

  const dayChanged = () => {
    state.wake = Number($('#wake').value);
    state.bed = Number($('#bed').value);
    if (!data) return;
    writeUrl(false);
    renderStage(false);
    renderTools();
  };
  $('#wake').addEventListener('change', dayChanged);
  $('#bed').addEventListener('change', dayChanged);

  let t = null;
  $('#order').addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const v = Number($('#order').value);
      state.order = Number.isFinite(v) && v >= 0 ? v : 0;
      if (!data) return;
      writeUrl(false);
      renderExit();
    }, 150);
  });
  $$('input[name="stop"]').forEach((r) =>
    r.addEventListener('change', () => {
      state.stop = Number(r.value);
      state.stopAuto = false;
      if (!data) return;
      writeUrl(false);
      renderStops();
    }),
  );
  $$('input[name="hold"]').forEach((r) =>
    r.addEventListener('change', () => {
      state.hold = Number(r.value);
      state.stopAuto = false;
      if (!data) return;
      writeUrl(false);
      renderStops();
    }),
  );
  $$('.viewswitch .tab').forEach((b) =>
    b.addEventListener('click', () => {
      if (state.view === b.dataset.view) return;
      state.view = b.dataset.view;
      if (!data) return;
      $$('.viewswitch .tab').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.view === state.view)));
      writeUrl(false);
      withTransition(() => renderStage(false));
    }),
  );

  $('#table-host').addEventListener('click', (e) => {
    const td = e.target.closest('td[data-slot]');
    if (!td) return;
    pinned = Number(td.dataset.slot);
    hover = null;
    setCursorVisual();
    renderReadout();
  });

  $('#share-download').addEventListener('click', async () => {
    try {
      await renderShare();
      const blob = await canvasToBlob($('#share-canvas'));
      download(`witching-hour-${(data.info.baseSymbol || 'pool').replace(/[^\w-]+/g, '')}-${state.m}.png`, blob);
      $('#share-msg').textContent = 'Image saved.';
    } catch {
      $('#share-msg').textContent = 'This browser could not make the image. Take a screenshot of the preview instead.';
    }
  });
  $('#share-copy').addEventListener('click', async () => {
    const ok = await copyText(location.href);
    $('#share-msg').textContent = ok ? 'Link copied.' : `Copy this address by hand: ${location.href}`;
  });
  $('#calendar-out').addEventListener('click', (e) => {
    if (e.target.closest('#ics-download')) downloadIcs();
  });

  window.addEventListener('popstate', () => {
    readUrl();
    if (!state.pool) {
      goHome(false);
      return;
    }
    if (data && data.info.address === state.pool) {
      cur.zone = state.tz;
      cur.obs = getObs(cur.zone);
      ensureTests();
      syncControls();
      withTransition(() => renderAll());
    } else {
      loadPool(state.pool, { push: false });
    }
  });
  window.addEventListener('offline', () => {
    if (document.body.dataset.state === 'ready') $('#notices').insertAdjacentHTML('afterbegin', `<p class="notice" id="offline-note">You are offline. What is on the page stays usable; loading another pool needs a connection.</p>`);
  });
  window.addEventListener('online', () => $('#offline-note')?.remove());
}

// ---------------------------------------------------------------- rendering

function effectiveSlot() {
  return hover ?? pinned ?? nowParts(cur.zone).slot;
}

function currentCells() {
  const test = cur.tests ? cur.tests[state.m] : null;
  return buildCells(cur.obs, state.m, test);
}

function renderStage(allowIntro = true) {
  const m = state.m;
  const meta = MEASURE[m];
  const obs = cur.obs;
  const test = cur.tests ? cur.tests[m] : null;
  const cells = currentCells();
  lastRenderedCells = cells;
  lastMed = weekMedian(cells);
  const now = nowParts(cur.zone);
  lastNowSlot = now.slot;
  const info = data.info;

  $('#pool-title').textContent = info.name;
  const bits = [];
  if (info.dex) bits.push(`On ${info.dex}.`);
  if (Number.isFinite(info.reserveUsd)) bits.push(`Liquidity ${fmtUsd(info.reserveUsd)}.`);
  if (Number.isFinite(info.volume24)) bits.push(`${fmtUsd(info.volume24)} traded in the last 24 hours.`);
  bits.push(obs.weeksFull === 0 ? 'Under a week of hourly history.' : `${obs.weeksFull} full ${obs.weeksFull === 1 ? 'week' : 'weeks'} of hourly history.`);
  $('#pool-meta').textContent = bits.join(' ');
  $('#finding').innerHTML = findingHtml(obs, m, test);
  $('#legend').innerHTML = legendHtml(m);

  const label = `${meta.name} by hour of the week for ${info.name}, ${zoneLabel(cur.zone)}. Arrow left and right move between hours, up and down between days. The Table button lists every value.`;
  const dialHost = $('#dial-host');
  const tableHost = $('#table-host');
  dialHost.hidden = state.view !== 'dial';
  tableHost.hidden = state.view !== 'table';
  if (state.view === 'dial') {
    const intro = allowIntro && introPending && !reducedMotion();
    dialHost.innerHTML = dialMarkup(cells, { now, wake: state.wake, bed: state.bed, cursorSlot: hover ?? pinned, intro, label });
    if (introPending) {
      introPending = false;
      if (intro) setTimeout(() => $('#dial')?.classList.remove('intro'), 3400);
    }
    bindDial();
  } else {
    introPending = false;
    tableHost.innerHTML = hourTableHtml({ cells, measure: m, nowSlot: now.slot, wake: state.wake, bed: state.bed, zoneLabel: zoneLabel(cur.zone), cursorSlot: hover ?? pinned });
  }
  const first = obs.t0 ? new Date(obs.t0 * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const last = obs.tEnd ? new Date(obs.tEnd * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  $('#figcaption').innerHTML = `${esc(meta.name)} by hour of the week, ${esc(zoneLabel(cur.zone))}, from ${obs.tradedHours.toLocaleString('en-US')} hourly candles, ${esc(first)} to ${esc(last)}. Midnight at the top, Monday innermost. <a href="https://www.coingecko.com/en/api" rel="noopener">Data by CoinGecko API</a>`;
  renderReadout();
  renderNextThin();
}

function renderReadout() {
  if (!lastRenderedCells) return;
  const slot = effectiveSlot();
  const cell = lastRenderedCells[slot];
  const test = cur.tests ? cur.tests[state.m] : null;
  $('#readout').innerHTML = readoutHtml({ cell, measure: state.m, test, obs: cur.obs, isNow: slot === nowParts(cur.zone).slot && hover == null && pinned == null, zoneLabel: zoneLabel(cur.zone), med: lastMed });
}

function setCursorVisual() {
  const slot = hover ?? pinned;
  const path = $('#cursor');
  if (path) path.setAttribute('d', slot != null ? cursorPathFor(slot) : '');
  updateTip();
  $$('#table-host td.cur').forEach((td) => td.classList.remove('cur'));
  if (slot != null) $(`#table-host td[data-slot="${slot}"]`)?.classList.add('cur');
}

const cursorPathFor = (slot) => cellPath(Math.floor(slot / 24), slot % 24);

function bindDial() {
  const svg = $('#dial');
  if (!svg) return;
  const slotAt = (e) => {
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * DIAL.size;
    const y = ((e.clientY - r.top) / r.height) * DIAL.size;
    const c = cellAt(x, y);
    return c ? c.ring * 24 + c.hour : null;
  };
  svg.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const s = slotAt(e);
    if (s !== hover) {
      hover = s;
      setCursorVisual();
      renderReadout();
    }
  });
  svg.addEventListener('pointerleave', () => {
    if (hover != null) {
      hover = null;
      setCursorVisual();
      renderReadout();
    }
  });
  svg.addEventListener('click', (e) => {
    const s = slotAt(e);
    if (s == null) return;
    pinned = s;
    hover = null;
    setCursorVisual();
    renderReadout();
  });
  svg.addEventListener('keydown', (e) => {
    const keys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const k = keys[e.key];
    if (!k) return;
    e.preventDefault();
    const base = hover ?? pinned ?? nowParts(cur.zone).slot;
    let day = Math.floor(base / 24);
    let hr = base % 24;
    hr = (hr + k[0] + 24) % 24;
    day = Math.min(6, Math.max(0, day + k[1]));
    pinned = day * 24 + hr;
    hover = null;
    setCursorVisual();
    renderReadout();
  });
  svg.addEventListener('focus', () => {
    if (pinned == null) {
      pinned = nowParts(cur.zone).slot;
      setCursorVisual();
      renderReadout();
    }
  });
}

/** When the shuffle tests finish: colour the cells in place (no new intro), and fill in the verdicts. */
function renderTestsArrived() {
  if (document.body.dataset.state !== 'ready') return;
  const cells = currentCells();
  lastRenderedCells = cells;
  lastMed = weekMedian(cells);
  $('#finding').innerHTML = findingHtml(cur.obs, state.m, cur.tests[state.m]);
  if (state.view === 'dial' && $('#dial')) {
    for (const path of $$('#dial path.cell')) {
      const c = cells[Number(path.dataset.slot)];
      if (c.nodata) continue;
      if (c.solid) {
        path.classList.remove('hatched');
        path.setAttribute('fill', RAMP[c.bin]);
        if (c.standout === 'low') {
          path.classList.add('low');
          path.setAttribute('stroke', INK);
          path.setAttribute('stroke-width', '1.8');
        } else {
          path.classList.remove('low');
          path.removeAttribute('stroke');
          path.removeAttribute('stroke-width');
        }
      } else {
        path.classList.add('hatched');
        path.classList.remove('low');
        path.removeAttribute('stroke-width');
        path.setAttribute('fill', `url(#hatch-${c.bin})`);
        path.setAttribute('stroke', cellStroke(c));
      }
    }
  } else {
    $('#table-host').innerHTML = hourTableHtml({ cells, measure: state.m, nowSlot: lastNowSlot, wake: state.wake, bed: state.bed, zoneLabel: zoneLabel(cur.zone), cursorSlot: hover ?? pinned });
  }
  renderReadout();
  renderNextThin();
  renderReal();
  renderNotices();
  renderShare();
}

function renderReal() {
  $('#real-out').innerHTML = realHtml({ obs: cur.obs, tests: cur.tests });
}
function renderExit() {
  $('#exit-awake').textContent = `${hourLabel(state.wake)} to ${hourLabel(state.bed)}`;
  $('#exit-out').innerHTML = exitHtml({ obs: cur.obs, wake: state.wake, bed: state.bed, orderUsd: state.order });
}
function renderStops() {
  const map = stopMap(cur.obs, state.stop, state.hold);
  $('#stops-out').innerHTML = stopsHtml({ obs: cur.obs, map, zoneLabel: zoneLabel(cur.zone), nowSlot: nowParts(cur.zone).slot });
}
function renderSessions() {
  $('#sessions-out').innerHTML = sessionsHtml({ sess: sessionShares(cur.obs) });
}
function renderNights() {
  $('#nights-sleep').textContent = `${hourLabel(state.bed)} to ${hourLabel(state.wake)}`;
  $('#nights-out').innerHTML = nightsHtml({ res: overnightMoves(cur.obs, state.bed, state.wake), bed: state.bed, wake: state.wake, zoneLabel: zoneLabel(cur.zone) });
}
function renderCalendar() {
  $('#calendar-out').innerHTML = calendarHtml({ stretch: quietestStretch(cur.obs, 3), zoneLabel: zoneLabel(cur.zone), token: data.info.baseSymbol });
}

function renderNotices() {
  const obs = cur.obs;
  const notes = [];
  if (data.fromToken) {
    const others = data.alts.map((p) => `<a href="?pool=${esc(p.address)}" data-pool="${esc(p.address)}">${esc(p.name)}${p.dex ? ' on ' + esc(p.dex) : ''}</a>`).join(', ');
    notes.push(`You gave a token address. It trades in ${data.tokenCount} pools; this is the one with the most volume in the last 24 hours (${esc(data.info.name)}${data.info.dex ? ' on ' + esc(data.info.dex) : ''}).${others ? ` Others: ${others}.` : ''}`);
  }
  if (obs.stale) {
    notes.push(`This pool has not traded since ${new Date(obs.tEnd * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. The history ends there, so the picture shows how it traded while it was alive.`);
  }
  if (obs.weeksFull < 4) {
    const left = Math.max(1, Math.ceil(28 - obs.spanDays));
    const opened = ageDays(data.info);
    notes.push(
      `Why there is no verdict: ${esc(data.info.name)} has ${obs.tradedHours.toLocaleString('en-US')} hourly ${obs.tradedHours === 1 ? 'candle' : 'candles'} on record, ${obs.spanDays < 1 ? 'less than a day' : fmtDays(obs.spanDays)} of history${Number.isFinite(opened) && opened >= 1 ? ` (the pool opened ${Math.floor(opened)} ${Math.floor(opened) === 1 ? 'day' : 'days'} ago)` : ''}. A weekly pattern needs at least 4 full weeks, because each hour of the week has to stand on several past weeks, and with fewer a quiet night could be a single quiet night. So the dial shows what exists and nothing is marked solid. If it keeps trading, it will have 4 full weeks in about ${left} ${left === 1 ? 'day' : 'days'}.`,
    );
  }
  if (looksWrong(data.info)) {
    notes.push(`The liquidity listed for this pool, ${fmtUsd(data.info.reserveUsd)}, is far out of line with the ${fmtUsd(data.info.volume24 || 0)} it traded in the last 24 hours. That does not look like a real market, so treat the figures here with care.`);
  }
  const rec = recencyCheck(obs);
  if (rec?.flag) {
    const m = rec.typicalDay > 0 ? (rec.flag === 'busier' ? fmtTimes(rec.ratio) : fmtTimes(1 / rec.ratio)) : '';
    notes.push(
      rec.typicalDay > 0
        ? `The last 24 hours do not look like the history. This pool traded ${fmtUsd(rec.last24)} in them, against ${fmtUsd(rec.typicalDay)} on a typical day over the ${rec.priorDays} days before: ${m} ${rec.flag === 'busier' ? 'more' : 'less'}. The patterns on this page describe the history, not today.`
        : `The last 24 hours do not look like the history. This pool traded ${fmtUsd(rec.last24)} in them, and on a typical day before that it did not trade at all. The patterns on this page describe the history, not today.`,
    );
  }
  const silent = silentShare(obs);
  if (silent > 0.25) {
    notes.push(`This pool had no trades at all in ${Math.round(silent * 100)}% of its hours. Volume counts those hours as zero; range and wick come only from the hours that traded, and each cell says how many that was.`);
  }
  if (data.source === 'free') {
    notes.push('The site is running without a CoinGecko API key, on the public data service. History reaches about 180 days and loads slowly.');
  }
  $('#notices').innerHTML = notes.map((n) => `<p class="notice">${n}</p>`).join('');
}

async function renderShare() {
  if (!data || !cur.obs) return;
  try {
    const cells = currentCells();
    const test = cur.tests ? cur.tests[state.m] : null;
    const candidates = findingCandidates(cur.obs, state.m, test);
    await drawShareCard($('#share-canvas'), cells, {
      title: data.info.name,
      center: String(data.info.baseSymbol || '').slice(0, 10),
      subtitle: `${MEASURE[state.m].name}, by hour of the week, ${zoneLabel(cur.zone)}`,
      candidates,
    });
  } catch {
    $('#share-msg').textContent = 'The image preview could not be drawn in this browser.';
  }
}

function renderTools() {
  renderExit();
  renderStops();
  renderSessions();
  renderNights();
  renderCalendar();
}

function renderAll() {
  renderStage();
  renderNotices();
  renderReal();
  renderTools();
  renderShare();
}

function downloadIcs() {
  const stretch = quietestStretch(cur.obs, 3);
  if (!stretch) return;
  const now = new Date();
  const p = localParts(Math.floor(now.getTime() / 1000) + 86400, cur.zone);
  const token = data.info.baseSymbol || data.info.name;
  const busiest = fmtUsd(stretch.busiestVolume);
  const text = buildIcs({
    title: `Thin hours for ${token}`,
    description: `The quietest three hours of the day for ${data.info.name} over the past ${cur.obs.weeksFull} weeks: a typical ${fmtUsd(stretch.volume)} an hour traded, against ${busiest} an hour in the busiest three hours. Past hourly data only, not advice. Data by CoinGecko API.`,
    zone: cur.zone,
    startHour: stretch.start,
    durationHours: stretch.len,
    firstDay: { y: p.y, m: p.m, d: p.d },
    now,
    uid: `${data.info.address}-${cur.zone.replace(/[^\w]/g, '')}@witching-hour`,
  });
  download(`thin-hours-${token.replace(/[^\w-]+/g, '') || 'pool'}.ics`, new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const msg = $('#ics-msg');
  if (msg) msg.textContent = 'Calendar file saved. Open it to add the event.';
}


// ---------------------------------------------------------------- the card that follows the pointer

function updateTip() {
  const tip = $('#tip');
  const svg = $('#dial');
  const slot = hover ?? pinned;
  if (!tip) return;
  if (slot == null || !svg || state.view !== 'dial' || !lastRenderedCells) {
    tip.hidden = true;
    return;
  }
  const test = cur.tests ? cur.tests[state.m] : null;
  tip.classList.toggle('glide', !tip.hidden);
  tip.innerHTML = tipHtml({ cell: lastRenderedCells[slot], measure: state.m, test, zoneLabel: zoneLabel(cur.zone), med: lastMed });
  tip.hidden = false;
  const fig = $('#figure');
  const fr = fig.getBoundingClientRect();
  const sr = svg.getBoundingClientRect();
  const k = sr.width / DIAL.size;
  const ring = Math.floor(slot / 24);
  const a = (((slot % 24) + 0.5) / 24) * 2 * Math.PI;
  const r = DIAL.rHole + (ring + 0.5) * DIAL.ringW;
  const x = sr.left - fr.left + (DIAL.cx + r * Math.sin(a)) * k;
  const y = sr.top - fr.top + (DIAL.cy - r * Math.cos(a)) * k;
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  let left = x + 16;
  if (left + w > fr.width) left = x - 16 - w;
  left = Math.max(0, Math.min(left, fr.width - w));
  let top = y + 14;
  if (top + h > fr.height - 4) top = y - 14 - h;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(0, top))}px)`;
}

// ---------------------------------------------------------------- the next thin stretch

const zoneWordFor = (zone) => (zone === localZone ? 'your time' : zone === 'UTC' ? 'UTC' : zoneLabel(zone));

function nextThinHtml({ status, win, fig, zoneWord }) {
  const { text, countdown } = nextThinSentence({ status, win, fig, zoneWord });
  const cap = win?.active ? 'left in this thin stretch' : 'to the next thin stretch';
  const big = countdown ? `<p class="nt-big"><b>${esc(countdown)}</b><span>${cap}</span></p>` : '';
  return `<svg class="ico nt-ico" aria-hidden="true"><use href="#i-tide"/></svg>${big}<p class="nt-text">${esc(text)}</p>`;
}

function renderNextThin() {
  const host = $('#nextthin');
  if (!host || !cur.obs || document.body.dataset.state !== 'ready') return;
  const test = cur.tests ? cur.tests.volume : null;
  let status = 'ok';
  let win = null;
  let fig = null;
  if (!test) status = 'pending';
  else if (test.status !== 'ok') status = 'short';
  else {
    const reliable = (test.verdict === 'real' || test.verdict === 'likely') && !combine(test, test.oos).cautious;
    if (reliable) {
      const now = nowParts(cur.zone);
      // Same thin hours the headline names: hours the test marks reliably thin on their own, plus the
      // 3-hour daily stretch it found (realLowWindow), on every day of the week.
      const real = realLowWindow(test);
      const low = new Array(168).fill(false);
      for (const c of test.cells) {
        if (c.standout === 'low' || (real && (((c.slot % 24) - real.start + 24) % 24) < 3)) low[c.slot] = true;
      }
      win = nextThinWindow(low, now.slot, now.minute);
      if (win) {
        const hod = hourOfDayStats(cur.obs, 'all');
        const w = extremeWindows(hod, 'volume', 3);
        fig = windowFigures(win, hod.map((h) => h.volume), w ? w.hi.value : NaN);
      }
    }
  }
  const html = nextThinHtml({ status, win, fig, zoneWord: zoneWordFor(cur.zone) });
  if (host.dataset.sig !== html) {
    host.dataset.sig = html;
    host.innerHTML = html;
  }
  host.dataset.kind = win ? (win.active ? 'active' : 'next') : status === 'ok' ? 'none' : status;
}

/** The saved example on the first screen gets the same line, from the saved cells (UTC). */
function renderHomeNext() {
  const host = $('#home-next');
  if (!host || !homeData || document.body.dataset.state !== 'home') return;
  const now = nowParts('UTC');
  const win = nextThinWindow(homeData.cells.map((c) => !c.nodata && c.standout === 'low'), now.slot, now.minute);
  const html = nextThinHtml({ status: 'ok', win, fig: null, zoneWord: 'UTC' });
  if (host.dataset.sig !== html) {
    host.dataset.sig = html;
    host.innerHTML = html + `<p class="actions nt-actions"><button type="button" class="btn" data-pool="${esc(homeData.pool.address)}">Open ${esc(homeData.pool.name)} live</button></p>`;
  }
}

function minuteTick() {
  renderNextThin();
  renderHomeNext();
  setTimeout(minuteTick, 60000 - (Date.now() % 60000) + 250);
}


// ---------------------------------------------------------------- suggestions under the search box
// Instant and local: the 80 pools of the survey plus the three starting pools. Anything else goes to the search on Enter.

const START_POOLS = [
  { address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', name: 'SOL / USDC', dex: 'Orca', start: true },
  { address: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx', name: 'WIF / SOL', dex: 'Raydium', start: true },
  { address: 'DRAf8QxQY86h7yeHdo9GytXAF6GoTTT8oZjknwXV6dCS', name: 'PENGUIN / SOL', dex: '', start: true },
];
const SUGGEST_MARK = { keeps: ['keeps', 'keeps a weekly clock'], 'does not': ['luck', 'no clock beyond luck'], short: ['short', 'too little history'] };
let sgIndex = -1;
let sgItems = [];

function suggestPool(q) {
  const t = q.trim().toLowerCase();
  const seen = new Set();
  const all = [];
  const byAddr = new Map((surveyData?.rows || []).map((r) => [r.address, r]));
  for (const p of START_POOLS) {
    const r = byAddr.get(p.address);
    all.push(r ? { ...p, weeks: r.weeks, result: r.measures?.volume?.result } : p);
    seen.add(p.address);
  }
  for (const r of surveyData?.rows || []) {
    if (seen.has(r.address)) continue;
    seen.add(r.address);
    all.push({ address: r.address, name: r.name, dex: r.dex, weeks: r.weeks, result: r.measures?.volume?.result });
  }
  if (!t) return all.slice(0, START_POOLS.length);
  if (t.length > 20) return [];
  return all.filter((p) => p.name.toLowerCase().includes(t) || p.address.toLowerCase().startsWith(t)).slice(0, 6);
}

function suggestHtml(items, empty) {
  const head = empty ? `<li class="sg-head" role="presentation">Start with</li>` : '';
  return (
    head +
    items
      .map((p, i) => {
        const m = SUGGEST_MARK[p.result];
        const meta = [p.dex, p.weeks ? `${p.weeks} weeks of history` : ''].filter(Boolean).join(', ');
        return `<li role="option" id="sg-${i}" class="sg-item" data-pool="${esc(p.address)}" aria-selected="false"><span class="sg-name">${esc(p.name)}</span>${meta ? `<span class="sg-meta">${esc(meta)}</span>` : ''}${m ? `<span class="sg-mark sg-${m[0]}">${m[1]}</span>` : ''}</li>`;
      })
      .join('')
  );
}

function bindSuggest() {
  const input = $('#finder-input');
  const list = $('#finder-suggest');
  if (!input || !list) return;
  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    sgIndex = -1;
  };
  const mark = (i) => {
    sgIndex = i;
    $$('.sg-item', list).forEach((li, k) => li.setAttribute('aria-selected', String(k === i)));
    if (i >= 0) input.setAttribute('aria-activedescendant', `sg-${i}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const show = () => {
    sgItems = suggestPool(input.value);
    if (!sgItems.length) return close();
    list.innerHTML = suggestHtml(sgItems, !input.value.trim());
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark(-1);
  };
  const pick = (address) => {
    close();
    input.value = '';
    loadPool(address);
  };
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (list.hidden) {
      if (e.key === 'ArrowDown') show();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = sgItems.length;
      mark(e.key === 'ArrowDown' ? (sgIndex + 1) % n : (sgIndex - 1 + n) % n);
    } else if (e.key === 'Enter' && sgIndex >= 0) {
      e.preventDefault();
      pick(sgItems[sgIndex].address);
    } else if (e.key === 'Escape') {
      close();
    }
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    const li = e.target.closest('.sg-item');
    if (li) pick(li.dataset.pool);
  });
  $('#finder-form').addEventListener('submit', close);
}

// ---------------------------------------------------------------- the clock hand

setInterval(() => {
  if (document.hidden || document.body.dataset.state !== 'ready' || !cur.obs) return;
  const now = nowParts(cur.zone);
  const g = $('#nowg');
  if (g) g.innerHTML = nowMarkup(now);
  if (now.slot !== lastNowSlot) {
    lastNowSlot = now.slot;
    renderStage(false);
  }
}, 20000);

// ---------------------------------------------------------------- start

function init() {
  minuteTick();
  readUrl();
  bindControls();
  bindSurvey();
  bindSuggest();
  loadTrending();
  syncControls();
  if (state.pool) loadPool(state.pool, { push: false });
  else setBodyState('home');
  Promise.all([loadStatic('home'), loadStatic('survey')]).then(([h, sv]) => {
    homeData = h;
    surveyData = sv;
    renderSurvey();
    if (document.body.dataset.state === 'home') renderHomeDial();
  });
}

init();
