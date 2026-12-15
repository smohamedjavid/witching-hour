// One request, the pool's whole hourly history. The server pages through CoinGecko so the browser makes a single call.
// GET /api/history?pool=<address>[&cursor=<unix seconds>][&pages=<1 to 7>]
//
// With `pages` the call stops after that many pages and hands back a cursor, so the page can show progress between calls.
// Each call works for at most about 7 seconds. If the history is not complete by then (slow public API, rate limits),
// the answer carries `complete: false` and a `cursor`; the page asks again with that cursor and joins the pieces.

import { upstream, memo, rateGuard, sendJson, sendError, queryOf, ApiError, sourceName, clientIp } from '../lib/upstream.js';

const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const LIMIT = 1000;
const MAX_PAGES = 7; // 7 x 1000 hourly candles is about 290 days; the provider reaches about 228
const BUDGET_MS = 7000;
const FULL_TTL = 15 * 60 * 1000;

// Prices to 8 significant digits keeps the response small without changing any figure the page shows.
const sig = (x) => Number(Number(x).toPrecision(8));

async function fetchPage(pool, before, client) {
  const key = `page|${pool}|${before}`;
  return memo(key, FULL_TTL, async () => {
    const json = await upstream(`/networks/solana/pools/${pool}/ohlcv/hour`, {
      aggregate: 1,
      before_timestamp: before,
      limit: LIMIT,
      currency: 'usd',
    }, undefined, client);
    const list = json?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(list)) throw new ApiError(502, 'upstream', 'The data provider sent candles in a shape this site does not know.');
    return list
      .filter((r) => Array.isArray(r) && r.length >= 6)
      .map((r) => [Number(r[0]), sig(r[1]), sig(r[2]), sig(r[3]), sig(r[4]), Math.round(Number(r[5]) * 100) / 100]);
  });
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'method', message: 'Only GET is allowed.' });
  }
  const q = queryOf(req);
  const pool = typeof q.pool === 'string' ? q.pool : '';
  if (!ADDR.test(pool)) return sendJson(res, 400, { error: 'bad_request', message: 'That is not a Solana address.' });
  let cursor = null;
  if (q.cursor !== undefined) {
    cursor = Number(q.cursor);
    if (!Number.isInteger(cursor) || cursor < 1e9 || cursor > 4e9) return sendJson(res, 400, { error: 'bad_request', message: 'Bad cursor.' });
  }

  let pageCap = MAX_PAGES;
  let partial = false;
  if (q.pages !== undefined) {
    if (typeof q.pages !== 'string' || !/^[1-7]$/.test(q.pages)) return sendJson(res, 400, { error: 'bad_request', message: 'Bad page count.' });
    pageCap = Number(q.pages);
    partial = true;
  }

  const wait = rateGuard(req, 'history', 20);
  if (wait) return sendJson(res, 429, { error: 'rate_limited', message: `Too many history requests from your connection. Wait ${wait} seconds and try again.`, retryAfter: wait });

  const ip = clientIp(req);
  const started = Date.now();
  const nowSec = Math.floor(Date.now() / 1000);
  // Start just past the current hour so the hour in progress is included; the page drops it later.
  let before = cursor ?? Math.ceil((nowSec + 1) / 3600) * 3600 + 3600;
  const byTime = new Map();
  let pages = 0;
  let complete = false;
  let nextCursor = null;
  let softError = null;
  let slowest = 0;

  try {
    while (pages < pageCap) {
      if (pages > 0 && Date.now() - started + slowest * 1.3 > BUDGET_MS) {
        nextCursor = before;
        break;
      }
      const t0 = Date.now();
      let rows;
      try {
        rows = await fetchPage(pool, before, ip);
      } catch (e) {
        if (pages === 0) throw e;
        softError = e instanceof ApiError ? { error: e.code, message: e.message, retryAfter: e.retryAfter } : { error: 'upstream', message: 'A later page failed.' };
        nextCursor = before;
        break;
      }
      slowest = Math.max(slowest, Date.now() - t0);
      pages++;
      for (const r of rows) byTime.set(r[0], r);
      if (rows.length < LIMIT) {
        complete = true;
        break;
      }
      let oldest = Infinity;
      for (const r of rows) if (r[0] < oldest) oldest = r[0];
      if (!(oldest < before)) {
        complete = true;
        break;
      }
      before = oldest;
    }
    if (!complete && !nextCursor) {
      if (partial && pageCap < MAX_PAGES) nextCursor = before; // the caller asked for a few pages at a time: more may follow
      else complete = true; // reached the page cap: this is as far back as the site goes
    }
  } catch (e) {
    return sendError(res, e);
  }

  const candles = [...byTime.values()].sort((a, b) => a[0] - b[0]);
  res.setHeader('X-Data-Source', sourceName());
  return sendJson(
    res,
    200,
    { pool, candles, complete, cursor: complete ? null : nextCursor, pages, source: sourceName(), softError: softError || undefined, fetchedAt: nowSec },
    complete ? 600 : 0,
  );
}
