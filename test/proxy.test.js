import test from 'node:test';
import assert from 'node:assert/strict';
import cg, { matchRoute } from '../api/cg.js';
import history from '../api/history.js';
import { rateGuard, clientIp, _hitCount, MAX_TRACKED } from '../lib/upstream.js';

process.env.VERCEL = '1'; // trust x-forwarded-for in these tests, as on Vercel
const POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE';
const KEY = 'TEST-KEY-do-not-leak-123';

function fakeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(b) {
      this.body = b || '';
    },
  };
  return res;
}
const call = async (handler, query, { method = 'GET', ip = '10.0.0.' + Math.floor(Math.random() * 250) } = {}) => {
  const res = fakeRes();
  await handler({ method, query, headers: { 'x-forwarded-for': ip }, socket: {} }, res);
  let json = null;
  try {
    json = JSON.parse(res.body);
  } catch {}
  return { res, json };
};

function withFetch(impl, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), headers: opts?.headers || {} });
    return impl(String(url), opts, calls.length);
  };
  return Promise.resolve(fn(calls)).finally(() => {
    globalThis.fetch = real;
  });
}
const ok = (obj) => ({ ok: true, status: 200, headers: new Headers(), json: async () => obj });
const status = (code, headers = {}) => ({ ok: false, status: code, headers: new Headers(headers), json: async () => ({}) });

test('allow-list accepts exactly the paths the app needs', () => {
  assert.ok(matchRoute(`/networks/solana/pools/${POOL}`, { path: 'x', include: 'base_token,quote_token,dex' }));
  assert.ok(matchRoute(`/networks/solana/tokens/${POOL}/pools`, { sort: 'h24_volume_usd_desc' }));
  assert.ok(matchRoute('/search/pools', { query: 'bonk', network: 'solana', include: 'base_token,quote_token,dex' }));
  assert.ok(matchRoute('/networks/solana/trending_pools', { include: 'base_token,quote_token,dex' }));
});

test('allow-list refuses everything else', () => {
  assert.equal(matchRoute('/networks/eth/pools/' + POOL, {}), null);
  assert.equal(matchRoute(`/networks/solana/pools/${POOL}/ohlcv/hour`, {}), null); // candles only through /api/history
  assert.equal(matchRoute(`/networks/solana/pools/${POOL}/../../x`, {}), null);
  assert.equal(matchRoute('/simple/price', {}), null);
  assert.equal(matchRoute(`/networks/solana/pools/${POOL}`, { evil: '1' }), null);
  assert.equal(matchRoute(`/networks/solana/pools/${POOL}`, { include: 'dex' }), null);
  assert.equal(matchRoute('/search/pools', { network: 'solana' }), null); // query is required
  assert.equal(matchRoute('/search/pools', { query: 'x\u0000y' }), null);
  assert.equal(matchRoute('/search/pools', { query: 'a'.repeat(65) }), null);
  assert.equal(matchRoute('/networks/solana/pools/short', {}), null);
  assert.equal(matchRoute(undefined, {}), null);
  // inherited object keys are not rules
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.equal(matchRoute('/networks/solana/trending_pools', JSON.parse(`{"${k}":"x"}`)), null, k);
  }
  // encoded or smuggled paths
  for (const p of [`/networks/solana/pools/${POOL}%2f..`, `/networks/solana/pools/${POOL}?x=1`, `/networks/solana/pools/${POOL}#x`, `/networks/solana/pools/${POOL}\n`, `//evil.example/networks/solana/trending_pools`, `https://evil.example/networks/solana/trending_pools`, `/networks/solana/%2e%2e/trending_pools`, '/networks/solana/trending_pools/'.repeat(10)]) {
    assert.equal(matchRoute(p, {}), null, p);
  }
});

test('proxy: GET only, and bad requests get short plain errors', async () => {
  const post = await call(cg, { path: '/networks/solana/trending_pools' }, { method: 'POST' });
  assert.equal(post.res.statusCode, 405);
  const bad = await call(cg, { path: '/not/allowed' });
  assert.equal(bad.res.statusCode, 400);
  assert.match(bad.json.message, /not one this site makes/);
});

test('proxy sends the key as a header to the paid host, caches, and never returns the key', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  await withFetch(
    () => ok({ data: [{ id: 'solana_x', note: 'hello' }] }),
    async (calls) => {
      const q = { path: '/networks/solana/trending_pools', include: 'base_token,quote_token,dex', duration: '1h' };
      const a = await call(cg, q);
      assert.equal(a.res.statusCode, 200);
      assert.ok(calls[0].url.startsWith('https://pro-api.coingecko.com/api/v3/onchain/networks/solana/trending_pools?'));
      assert.equal(calls[0].headers['x-cg-pro-api-key'], KEY);
      assert.ok(!calls[0].url.includes(KEY));
      assert.ok(!a.res.body.includes(KEY));
      assert.ok(!JSON.stringify(a.res.headers).includes(KEY));
      assert.match(a.res.headers['cache-control'], /s-maxage=300/);
      const b = await call(cg, q);
      assert.equal(b.res.statusCode, 200);
      assert.equal(calls.length, 1); // second answer came from the cache
    },
  );
});

test('without a key the proxy falls back to the public GeckoTerminal host', async () => {
  delete process.env.COINGECKO_API_KEY;
  await withFetch(
    () => ok({ data: [] }),
    async (calls) => {
      const a = await call(cg, { path: '/networks/solana/trending_pools', duration: '6h' });
      assert.equal(a.res.statusCode, 200);
      assert.ok(calls[0].url.startsWith('https://api.geckoterminal.com/api/v2/networks/solana/trending_pools'));
      assert.ok(!('x-cg-pro-api-key' in calls[0].headers));
    },
  );
});

test('upstream failures become short plain JSON errors', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  const get = (impl, id) =>
    withFetch(impl, () => call(cg, { path: `/networks/solana/pools/${POOL.slice(0, -1)}${id}`, include: 'base_token,quote_token,dex' }));
  const r429 = await get(() => status(429, { 'retry-after': '12' }), 'a');
  assert.equal(r429.res.statusCode, 429);
  assert.equal(r429.json.error, 'rate_limited');
  assert.equal(r429.json.retryAfter, 12);
  assert.equal(r429.res.headers['retry-after'], '12');
  const r404 = await get(() => status(404), 'b');
  assert.equal(r404.res.statusCode, 404);
  assert.equal(r404.json.error, 'not_found');
  const r500 = await get(() => status(500), 'c');
  assert.equal(r500.res.statusCode, 502);
  const r401 = await get(() => status(401), 'd');
  assert.equal(r401.res.statusCode, 502);
  assert.ok(!r401.res.body.includes(KEY));
  const net = await get(() => Promise.reject(new TypeError('fetch failed')), 'e');
  assert.equal(net.res.statusCode, 502);
  assert.match(net.json.message, /Could not reach/);
});

test('per-IP rate guard', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  await withFetch(
    () => ok({ data: [] }),
    async () => {
      let last;
      for (let i = 0; i < 95; i++) last = await call(cg, { path: '/networks/solana/trending_pools' }, { ip: '203.0.113.9' });
      assert.equal(last.res.statusCode, 429);
      assert.equal(last.json.error, 'rate_limited');
      const other = await call(cg, { path: '/networks/solana/trending_pools' }, { ip: '203.0.113.10' });
      assert.equal(other.res.statusCode, 200);
    },
  );
});

// ---- history ----
const candleRows = (n, fromT) => Array.from({ length: n }, (_, i) => [fromT - i * 3600, 1, 1.1, 0.9, 1, 100 + i]); // newest first, like the provider

test('history: pages back with before_timestamp, joins pages, sorts ascending, one response', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  const pool = POOL.slice(0, -1) + 'h';
  const t0 = 1_800_000_000;
  await withFetch(
    (url, _o, n) => {
      const before = Number(new URL(url).searchParams.get('before_timestamp'));
      assert.equal(new URL(url).searchParams.get('limit'), '1000');
      assert.equal(new URL(url).searchParams.get('currency'), 'usd');
      if (n === 1) return ok({ data: { attributes: { ohlcv_list: candleRows(1000, t0) } } });
      assert.equal(before, t0 - 999 * 3600); // second page starts at the oldest candle of the first
      return ok({ data: { attributes: { ohlcv_list: candleRows(400, before - 3600) } } });
    },
    async (calls) => {
      const r = await call(history, { pool });
      assert.equal(r.res.statusCode, 200);
      assert.equal(r.json.complete, true);
      assert.equal(r.json.cursor, null);
      assert.equal(r.json.pages, 2);
      assert.equal(r.json.candles.length, 1400);
      for (let i = 1; i < r.json.candles.length; i++) assert.ok(r.json.candles[i][0] > r.json.candles[i - 1][0]);
      assert.ok(calls[0].url.includes('/onchain/networks/solana/pools/' + pool + '/ohlcv/hour'));
      assert.equal(calls[0].headers['x-cg-pro-api-key'], KEY);
      assert.ok(!r.res.body.includes(KEY));
      // a repeat is served from the cache without calling upstream again
      const again = await call(history, { pool });
      assert.equal(again.json.candles.length, 1400);
      assert.equal(calls.length, 2);
    },
  );
});

test('history: a rate limit on a later page returns what it has, with a cursor to continue', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  const pool = POOL.slice(0, -1) + 'i';
  const t0 = 1_800_000_000;
  await withFetch(
    (_u, _o, n) => (n === 1 ? ok({ data: { attributes: { ohlcv_list: candleRows(1000, t0) } } }) : status(429, { 'retry-after': '20' })),
    async () => {
      const r = await call(history, { pool });
      assert.equal(r.res.statusCode, 200);
      assert.equal(r.json.complete, false);
      assert.equal(r.json.candles.length, 1000);
      assert.equal(r.json.cursor, t0 - 999 * 3600);
      assert.equal(r.json.softError.retryAfter, 20);
    },
  );
});

test('history: with pages=2 the call stops after two pages and hands back a cursor, then the next call finishes', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  const pool = POOL.slice(0, -1) + 'p';
  const t0 = 1_800_000_000;
  await withFetch(
    (url, _o, n) => {
      const before = Number(new URL(url).searchParams.get('before_timestamp'));
      if (n <= 2) return ok({ data: { attributes: { ohlcv_list: candleRows(1000, before === t0 || n === 1 ? t0 : before - 3600) } } });
      return ok({ data: { attributes: { ohlcv_list: candleRows(300, before - 3600) } } });
    },
    async (calls) => {
      const a = await call(history, { pool, pages: '2' });
      assert.equal(a.json.complete, false);
      assert.equal(a.json.pages, 2);
      assert.ok(Number.isInteger(a.json.cursor));
      const b = await call(history, { pool, pages: '2', cursor: String(a.json.cursor) });
      assert.equal(b.json.complete, true);
      assert.equal(b.json.cursor, null);
      assert.equal(calls.length, 3);
    },
  );
  assert.equal((await call(history, { pool, pages: '0' })).res.statusCode, 400);
  assert.equal((await call(history, { pool, pages: '8' })).res.statusCode, 400);
  assert.equal((await call(history, { pool, pages: 'x' })).res.statusCode, 400);
});

test('history: bad address, bad cursor, unknown pool, first-page rate limit', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  assert.equal((await call(history, { pool: 'abc' })).res.statusCode, 400);
  assert.equal((await call(history, { pool: POOL, cursor: 'nope' })).res.statusCode, 400);
  await withFetch(
    () => status(404),
    async () => assert.equal((await call(history, { pool: POOL.slice(0, -1) + 'j' })).res.statusCode, 404),
  );
  await withFetch(
    () => status(429),
    async () => {
      const r = await call(history, { pool: POOL.slice(0, -1) + 'k' });
      assert.equal(r.res.statusCode, 429);
      assert.match(r.json.message, /rate limiting/);
    },
  );
});

test('history: a pool with no candles returns an empty, complete answer', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  await withFetch(
    () => ok({ data: { attributes: { ohlcv_list: [] } } }),
    async () => {
      const r = await call(history, { pool: POOL.slice(0, -1) + 'm' });
      assert.equal(r.res.statusCode, 200);
      assert.equal(r.json.candles.length, 0);
      assert.equal(r.json.complete, true);
    },
  );
});

test('a response in an unknown shape is an error, not a crash', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  await withFetch(
    () => ok({ nope: true }),
    async () => {
      const r = await call(history, { pool: POOL.slice(0, -1) + 'n' });
      assert.equal(r.res.statusCode, 502);
    },
  );
});

test('rate guard map has a hard cap, oldest dropped first, even inside one window', () => {
  const req = (ip) => ({ headers: { 'x-forwarded-for': ip }, socket: {} });
  for (let i = 0; i < MAX_TRACKED + 500; i++) rateGuard(req(`198.18.${i >> 8}.${i & 255}`), 'cap', 90);
  assert.ok(_hitCount() <= MAX_TRACKED);
});

test('client address: forwarding headers only on Vercel, socket address otherwise', () => {
  const req = { headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1', 'x-real-ip': '198.51.100.1' }, socket: { remoteAddress: '127.0.0.1' } };
  assert.equal(clientIp(req), '203.0.113.5');
  delete process.env.VERCEL;
  assert.equal(clientIp(req), '127.0.0.1');
  process.env.VERCEL = '1';
  assert.equal(clientIp({ headers: { 'x-real-ip': '198.51.100.1' }, socket: {} }), '198.51.100.1');
  assert.equal(clientIp({ headers: { 'x-forwarded-for': 'x'.repeat(5000) }, socket: {} }).length, 64);
});

test('upstream budget breaker: past the hourly limit, cache still answers and the rest get 503', async () => {
  const { _resetBudget } = await import('../lib/upstream.js');
  process.env.COINGECKO_API_KEY = KEY;
  process.env.UPSTREAM_HOURLY_LIMIT = '2';
  _resetBudget();
  try {
    await withFetch(
      () => ok({ data: [] }),
      async (calls) => {
        const q = (d) => ({ path: '/networks/solana/trending_pools', duration: d, page: '5' });
        assert.equal((await call(cg, q('5m'))).res.statusCode, 200);
        assert.equal((await call(cg, q('1h'))).res.statusCode, 200);
        const third = await call(cg, q('6h'));
        assert.equal(third.res.statusCode, 503);
        assert.equal(third.json.error, 'busy');
        assert.match(third.json.message, /Try again later/);
        assert.ok(Number(third.res.headers['retry-after']) > 0);
        assert.equal((await call(cg, q('5m'))).res.statusCode, 200); // cached
        const h = await call(history, { pool: 'So11111111111111111111111111111111111111112' });
        assert.equal(h.res.statusCode, 503);
        assert.equal(calls.length, 2);
        assert.ok(!third.res.body.includes(KEY));
      },
    );
  } finally {
    delete process.env.UPSTREAM_HOURLY_LIMIT;
    _resetBudget();
  }
});

test('per-client share: one client over its hourly share gets 429, others still get answers, refusals cost nothing', async () => {
  const { _resetBudget, _resetClients, _budgetCounts } = await import('../lib/upstream.js');
  process.env.COINGECKO_API_KEY = KEY;
  process.env.UPSTREAM_CLIENT_HOURLY_LIMIT = '2';
  _resetBudget();
  _resetClients();
  try {
    await withFetch(
      () => ok({ data: [] }),
      async (calls) => {
        const q = (d, page = '4') => ({ path: '/networks/solana/trending_pools', duration: d, page });
        const A = { ip: '198.51.100.7' };
        assert.equal((await call(cg, q('5m'), A)).res.statusCode, 200);
        assert.equal((await call(cg, q('1h'), A)).res.statusCode, 200);
        const over = await call(cg, q('6h'), A);
        assert.equal(over.res.statusCode, 429);
        assert.equal(over.json.error, 'rate_limited');
        assert.ok(Number(over.res.headers['retry-after']) > 0);
        assert.equal((await call(history, { pool: 'So11111111111111111111111111111111111111112' }, A)).res.statusCode, 429);
        assert.equal((await call(cg, q('5m'), A)).res.statusCode, 200); // cached answers still come
        assert.equal(_budgetCounts().global, 2); // refused requests did not use the global budget
        assert.equal((await call(cg, q('6h'), { ip: '198.51.100.8' })).res.statusCode, 200); // another client
        assert.equal(calls.length, 3);
      },
    );
  } finally {
    delete process.env.UPSTREAM_CLIENT_HOURLY_LIMIT;
    _resetBudget();
    _resetClients();
  }
});
