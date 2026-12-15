import test from 'node:test';
import assert from 'node:assert/strict';
import wallet, { summarise, WSOL, MAX_MINTS } from '../api/wallet.js';
import { _resetBudget, _resetClients } from '../lib/upstream.js';

process.env.VERCEL = '1';
const KEY = 'TEST-KEY-do-not-leak-123';
const OWNER = '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const NOPOOL = 'FhMxWnZts95ViF8hgzwvomydAiLP9qfgZHyGRnvkNia5';

const fakeRes = () => ({ statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = b || ''; } });
const call = async (query, { method = 'GET', ip = '10.1.0.' + Math.floor(Math.random() * 250) } = {}) => {
  const res = fakeRes();
  await wallet({ method, query, headers: { 'x-forwarded-for': ip }, socket: {} }, res);
  let json = null;
  try { json = JSON.parse(res.body); } catch {}
  return { res, json };
};
const acct = (mint, amount, ui) => ({ account: { data: { parsed: { info: { mint, tokenAmount: { amount: String(amount), decimals: 6, uiAmountString: String(ui) } } } } } });
const ok = (obj) => ({ ok: true, status: 200, headers: new Headers(), json: async () => obj });

function withFetch(impl, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return impl(String(url), opts);
  };
  return Promise.resolve(fn(calls)).finally(() => { globalThis.fetch = real; });
}
const rpcImpl = (accounts, lamports = 2_000_000_000) => (url, opts) => {
  if (opts?.method === 'POST') {
    const b = JSON.parse(opts.body);
    if (b.method === 'getBalance') return ok({ result: { value: lamports } });
    if (b.method === 'getTokenAccountsByOwner') return ok({ result: { value: b.params[1].programId.startsWith('Tokenkeg') ? accounts : [] } });
    throw new Error('method not allowed in test: ' + b.method);
  }
  const mints = decodeURIComponent(new URL(url).pathname.split('/multi/')[1]).split(',');
  const known = { [WSOL]: ['SOL', 100], [USDC]: ['USDC', 1], [BONK]: ['Bonk', 0.00002] };
  return ok({ data: mints.filter((m) => known[m]).map((m) => ({ attributes: { address: m, symbol: known[m][0], name: known[m][0], price_usd: String(known[m][1]) } })) });
};

test('summarise adds accounts of one mint, drops zero balances and rubbish', () => {
  const m = summarise([acct(BONK, 5, 5), acct(BONK, 7, 7), acct(USDC, 0, 0), { nope: 1 }, acct('not-a-mint', 3, 3)]);
  assert.equal(m.get(BONK), 12);
  assert.equal(m.has(USDC), false);
  assert.equal(m.size, 1);
});

test('wallet: valid address returns priced holdings, largest first, with unpriced and stablecoins marked', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  _resetBudget(); _resetClients();
  await withFetch(rpcImpl([acct(BONK, 1, 1_000_000), acct(USDC, 1, 50), acct(NOPOOL, 1, 9)]), async (calls) => {
    const r = await call({ address: OWNER });
    assert.equal(r.res.statusCode, 200);
    assert.deepEqual(r.json.holdings.map((h) => h.symbol), ['SOL', 'USDC', 'Bonk']);
    assert.equal(r.json.holdings[0].mint, WSOL);
    assert.equal(r.json.holdings[0].valueUsd, 200); // 2 SOL at 100
    assert.equal(r.json.holdings[1].stable, true);
    assert.equal(r.json.unpriced.length, 1);
    assert.equal(r.json.unpriced[0].mint, NOPOOL);
    assert.equal(r.json.counts.tokens, 4);
    assert.ok(!r.res.body.includes(OWNER), 'the address is never echoed');
    assert.ok(!r.res.body.includes(KEY));
    // only the allowed RPC methods, only the fixed RPC host, key only as a header and only to CoinGecko
    const methods = calls.filter((c) => c.opts?.method === 'POST').map((c) => JSON.parse(c.opts.body).method).sort();
    assert.deepEqual(methods, ['getBalance', 'getTokenAccountsByOwner', 'getTokenAccountsByOwner']);
    for (const c of calls.filter((c) => c.opts?.method === 'POST')) assert.ok(c.url.startsWith('https://api.mainnet-beta.solana.com'));
    const cg = calls.find((c) => c.url.includes('tokens/multi'));
    assert.equal(cg.opts.headers['x-cg-pro-api-key'], KEY);
    assert.ok(!cg.url.includes(KEY));
    for (const c of calls.filter((c) => c.opts?.method === 'POST')) assert.ok(!JSON.stringify(c.opts).includes(KEY));
  });
});

test('wallet: nothing is logged, and a repeat inside 30 seconds does not call out again', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  _resetBudget(); _resetClients();
  const addr = 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH';
  const logged = [];
  const real = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a) => logged.push(a.join(' '));
  try {
    await withFetch(rpcImpl([acct(BONK, 1, 10)]), async (calls) => {
      await call({ address: addr }, { ip: '10.2.0.1' });
      const n = calls.length;
      await call({ address: addr }, { ip: '10.2.0.2' });
      assert.equal(calls.length, n);
    });
  } finally {
    Object.assign(console, real);
  }
  assert.deepEqual(logged, []);
});

test('wallet: refuses bad input, other methods and seed phrases without calling anything', async () => {
  await withFetch(() => { throw new Error('should not be called'); }, async (calls) => {
    assert.equal((await call({})).res.statusCode, 400);
    assert.equal((await call({ address: 'abc' })).res.statusCode, 400);
    assert.equal((await call({ address: OWNER.slice(0, -1) + '0' })).res.statusCode, 400);
    assert.equal((await call({ address: 'word '.repeat(12).trim() })).res.statusCode, 400);
    assert.equal((await call({ address: OWNER + OWNER })).res.statusCode, 400);
    assert.equal((await call({ address: OWNER }, { method: 'POST' })).res.statusCode, 405);
    assert.equal(calls.length, 0);
  });
});

test('wallet: per-client rate limit, and a node error becomes a short plain message', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  _resetBudget(); _resetClients();
  await withFetch(() => ({ ok: false, status: 500, headers: new Headers(), json: async () => ({}) }), async () => {
    const ip = '203.0.113.77';
    let last;
    for (let i = 0; i < 9; i++) last = await call({ address: OWNER.slice(0, -1) + 'a' }, { ip });
    assert.equal(last.res.statusCode, 429);
    const first = await call({ address: OWNER.slice(0, -1) + 'b' }, { ip: '203.0.113.78' });
    assert.equal(first.res.statusCode, 502);
    assert.equal(first.json.error, 'rpc');
    assert.ok(!first.res.body.includes(OWNER));
  });
});

test('wallet: only the first 90 token accounts are priced, and the answer says so', async () => {
  process.env.COINGECKO_API_KEY = KEY;
  _resetBudget(); _resetClients();
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const many = Array.from({ length: 120 }, (_, i) => acct(alphabet[i % 58].repeat(10) + alphabet[(i * 7) % 58].repeat(10) + 'Abcdefghij' + String(i).padStart(2, 'k'), 1, 1));
  await withFetch(rpcImpl(many), async (calls) => {
    const r = await call({ address: 'GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ' });
    assert.equal(r.res.statusCode, 200);
    assert.equal(r.json.truncated, true);
    assert.equal(r.json.counts.looked, MAX_MINTS);
    assert.ok(calls.filter((c) => c.url.includes('tokens/multi')).length <= 3);
  });
});
