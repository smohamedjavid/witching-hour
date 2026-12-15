// The survey: do the busiest Solana pools keep a weekly clock that survives both tests?
//
//   set -a; . /path/to/your.env; set +a      # a file holding COINGECKO_API_KEY=...
//   node study/survey.mjs [--pools=80] [--fresh]
//
// Finds the busiest pools through the same CoinGecko on-chain paths the site's proxy allows (trending pools, name search,
// a token's pools), pages back each pool's hourly candles, runs the shuffle test and the out-of-sample check on volume,
// range and wick with fixed seeds, and writes public/data/survey.json and public/data/home.json.
// Raw responses are cached in study/.cache (git-ignored), so a second run does not call the data service again and
// gives the same numbers. --fresh clears the cache and starts a new run. The key is read from the environment only and
// sent only as a request header; it is never written to the cache or the output.

import { mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePool } from '../public/js/api.js';
import { buildObservations, MEASURES } from '../public/js/lib/hourweek.js';
import { analyzeMeasure } from '../public/js/lib/analyze.js';
import { benjaminiHochberg, FDR, DEFAULT_SHUFFLES } from '../public/js/lib/shuffle.js';
import { OOS_SHUFFLES, MIN_OOS_WEEKS } from '../public/js/lib/oos.js';
import { looksWrong } from '../public/js/lib/poolcheck.js';
import { buildCells, findingHtml } from '../public/js/render.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CACHE = join(HERE, '.cache');
const OUT = join(ROOT, 'public', 'data');
const BASE = 'https://pro-api.coingecko.com/api/v3/onchain';
const INCLUDE = 'base_token,quote_token,dex';
const HOME_POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'; // SOL / USDC on Orca
const PER_TOKEN = 3; // at most this many pools of one base token, so the list is not one pair repeated
const LIMIT = 1000;
const MAX_PAGES = 7;

const args = process.argv.slice(2);
const N = Number((args.find((a) => a.startsWith('--pools=')) || '--pools=80').split('=')[1]);
const fresh = args.includes('--fresh');

const KEY = process.env.COINGECKO_API_KEY;
if (!KEY) {
  console.error('Set COINGECKO_API_KEY in the environment first (source your env file; do not paste the key).');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;
let cached = 0;

async function get(path, query = {}) {
  const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]).sort());
  const id = createHash('sha1').update(path + '?' + qs).digest('hex').slice(0, 24);
  const file = join(CACHE, id + '.json');
  try {
    const hit = JSON.parse(await readFile(file, 'utf8'));
    cached++;
    return hit.body;
  } catch {
    /* not cached yet */
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    calls++;
    const r = await fetch(`${BASE}${path}?${qs}`, { headers: { 'x-cg-pro-api-key': KEY, accept: 'application/json' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!r) {
      await sleep(2000);
      continue;
    }
    if (r.status === 429) {
      await sleep((Number(r.headers.get('retry-after')) || 10) * 1000);
      continue;
    }
    if (r.status === 404) return null;
    if (!r.ok) {
      await sleep(2000);
      continue;
    }
    const body = await r.json();
    await writeFile(file, JSON.stringify({ path, query: Object.fromEntries(qs), body }));
    await sleep(120);
    return body;
  }
  throw new Error('Gave up on ' + path);
}

// ---- the run's clock: fixed on the first run so the cache and the numbers stay together ----
await mkdir(CACHE, { recursive: true });
if (fresh) for (const f of await readdir(CACHE)) await rm(join(CACHE, f), { force: true });
let meta;
try {
  meta = JSON.parse(await readFile(join(CACHE, 'meta.json'), 'utf8'));
} catch {
  const asOf = Math.floor(Date.now() / 3600000) * 3600;
  meta = { asOf, runDate: new Date(asOf * 1000).toISOString().slice(0, 10) };
  await writeFile(join(CACHE, 'meta.json'), JSON.stringify(meta));
}
const { asOf, runDate } = meta;

// ---- 1. candidates ----
const MINTS = {
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  PENGU: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
  TRUMP: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
  FARTCOIN: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
  POPCAT: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
};
const QUERIES = ['SOL', 'USDC', 'USDT', 'JUP', 'BONK', 'WIF', 'PENGU', 'TRUMP', 'FARTCOIN', 'POPCAT', 'JTO', 'RAY', 'PYTH', 'ORCA', 'JITOSOL', 'MSOL'];
const found = new Map();
const take = (j) => {
  for (const d of j?.data || []) {
    const p = parsePool(d, j.included);
    if (p.address && !found.has(p.address)) found.set(p.address, p);
  }
};
for (const duration of ['24h']) for (let page = 1; page <= 5; page++) take(await get('/networks/solana/trending_pools', { include: INCLUDE, duration, page }));
for (const mint of Object.values(MINTS)) take(await get(`/networks/solana/tokens/${mint}/pools`, { sort: 'h24_volume_usd_desc', include: INCLUDE }));
for (const query of QUERIES) take(await get('/search/pools', { query, network: 'solana', include: INCLUDE }));
console.log(`candidates: ${found.size} pools (${calls} calls, ${cached} from cache)`);

const nowMs = asOf * 1000;
const all = [...found.values()].filter((p) => Number.isFinite(p.volume24));
const implausible = all.filter((p) => looksWrong(p, nowMs));
const sane = all.filter((p) => !looksWrong(p, nowMs)).sort((a, b) => b.volume24 - a.volume24);
const perToken = new Map();
const chosen = [];
let capped = 0;
for (const p of sane) {
  const k = p.baseAddress || p.baseSymbol;
  const c = perToken.get(k) || 0;
  if (c >= PER_TOKEN) {
    capped++;
    continue;
  }
  perToken.set(k, c + 1);
  chosen.push(p);
  if (chosen.length >= N) break;
}
if (!chosen.some((p) => p.address === HOME_POOL) && found.has(HOME_POOL)) console.log('note: the home pool is not among the busiest chosen; it is computed for the home dial only');
console.log(`chosen: ${chosen.length} of ${sane.length} plausible candidates (dropped ${implausible.length} with implausible liquidity, ${capped} over the per-token cap)`);

// ---- 2. history and tests ----
const sig = (x) => Number(Number(x).toPrecision(8));
async function history(pool) {
  const byTime = new Map();
  let before = Math.ceil((asOf + 1) / 3600) * 3600 + 3600;
  for (let page = 0; page < MAX_PAGES; page++) {
    const j = await get(`/networks/solana/pools/${pool}/ohlcv/hour`, { aggregate: 1, before_timestamp: before, limit: LIMIT, currency: 'usd' });
    const list = j?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(list)) break;
    const rows = list.filter((r) => Array.isArray(r) && r.length >= 6).map((r) => [Number(r[0]), sig(r[1]), sig(r[2]), sig(r[3]), sig(r[4]), Math.round(Number(r[5]) * 100) / 100]);
    for (const r of rows) byTime.set(r[0], r);
    if (rows.length < LIMIT) break;
    let oldest = Infinity;
    for (const r of rows) if (r[0] < oldest) oldest = r[0];
    if (!(oldest < before)) break;
    before = oldest;
  }
  return [...byTime.values()].sort((a, b) => a[0] - b[0]);
}

const round = (x, d = 4) => (Number.isFinite(x) ? Number(x.toFixed(d)) : null);
function summarise(res) {
  const o = res.oos;
  return {
    shuffle: res.status === 'ok' ? { p: res.p, k: res.k, verdict: res.verdict, standout: res.standoutCount } : null,
    oos: o.status === 'ok' ? { rho: round(o.rho), threshold: round(o.threshold), p: o.p, k: o.k, held: o.held, weeksEarly: o.weeksEarly, weeksLate: o.weeksLate, flat: !!o.flat } : null,
  };
}

const rows = [];
const t0 = Date.now();
for (const [i, p] of chosen.entries()) {
  const candles = await history(p.address);
  const obs = buildObservations(candles, 'UTC', asOf);
  const row = {
    address: p.address,
    name: p.name,
    dex: p.dex,
    liquidity: round(p.reserveUsd, 0),
    volume24: round(p.volume24, 0),
    createdAt: p.createdAt,
    candles: candles.length,
    weeks: obs.weeksFull,
    stale: obs.stale,
    measures: {},
  };
  for (const m of MEASURES) {
    const res = analyzeMeasure(obs, m, p.address, { shuffles: DEFAULT_SHUFFLES, oosShuffles: OOS_SHUFFLES });
    row.measures[m] = summarise(res);
  }
  rows.push(row);
  console.log(`${String(i + 1).padStart(2)}/${chosen.length} ${p.name.padEnd(22)} ${String(obs.weeksFull).padStart(3)} weeks  (${Math.round((Date.now() - t0) / 1000)} s)`);
}

// ---- 3. across pools: the same false discovery control the page uses for cells ----
for (const m of MEASURES) {
  const family = rows.filter((r) => r.measures[m].shuffle && r.measures[m].oos); // 8 full weeks or more: both tests ran
  const a = benjaminiHochberg(family.map((r) => r.measures[m].shuffle.p), FDR);
  const b = benjaminiHochberg(family.map((r) => r.measures[m].oos.p), FDR);
  family.forEach((r, i) => {
    const x = r.measures[m];
    x.shuffle.flag = a.flags[i];
    x.shuffle.q = round(a.qvalues[i]);
    x.oos.flag = b.flags[i] && x.oos.rho > 0;
    x.oos.q = round(b.qvalues[i]);
  });
  for (const r of rows) {
    const x = r.measures[m];
    if (!(x.shuffle && x.oos)) x.result = 'short';
    else x.result = x.shuffle.flag && x.oos.flag ? 'keeps' : 'does not';
  }
}
const counts = {};
for (const m of MEASURES) {
  counts[m] = { keeps: 0, 'does not': 0, short: 0 };
  for (const r of rows) counts[m][r.measures[m].result]++;
}

const survey = {
  runDate,
  asOf,
  zone: 'UTC',
  headline: 'volume',
  pools: rows.length,
  minWeeks: MIN_OOS_WEEKS,
  fdr: FDR,
  shuffles: DEFAULT_SHUFFLES,
  oosShuffles: OOS_SHUFFLES,
  counts,
  selection: { candidates: found.size, implausibleLiquidity: implausible.length, overPerTokenCap: capped, perToken: PER_TOKEN },
  rows,
};
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, 'survey.json'), JSON.stringify(survey));
console.log('counts (volume):', JSON.stringify(counts.volume), ' range:', JSON.stringify(counts.range), ' wick:', JSON.stringify(counts.wick));

// ---- 4. the dial on the first screen ----
{
  const info = found.get(HOME_POOL);
  if (info) {
    const candles = await history(HOME_POOL);
    const obs = buildObservations(candles, 'UTC', asOf);
    const test = analyzeMeasure(obs, 'volume', HOME_POOL, { shuffles: DEFAULT_SHUFFLES, oosShuffles: OOS_SHUFFLES });
    const cells = buildCells(obs, 'volume', test).map((c) => ({ median: round(c.median, 2), n: c.n, nTotal: c.nTotal, nodata: c.nodata, bin: c.bin, solid: c.solid, standout: c.standout }));
    const home = {
      runDate,
      asOf,
      zone: 'UTC',
      measure: 'volume',
      pool: { address: info.address, name: info.name, dex: info.dex },
      weeks: obs.weeksFull,
      hours: obs.tradedHours,
      first: obs.t0,
      last: obs.tEnd,
      finding: findingHtml(obs, 'volume', test),
      cells,
    };
    await writeFile(join(OUT, 'home.json'), JSON.stringify(home));
    console.log('home.json written for', info.name);
  } else console.log('home pool not found among candidates; home.json not written');
}
console.log(`done: ${calls} calls to the data service, ${cached} answers from the cache`);
