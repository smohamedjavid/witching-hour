// "My week": reads what a public wallet holds, and what it is worth, so the page can look at the hours the holdings are thin.
// GET /api/wallet?address=<public Solana address>
//
// Read-only and public data only. Two Solana RPC methods and no others: getTokenAccountsByOwner (once per token program)
// and getBalance. Prices come from CoinGecko's on-chain tokens/multi path, through the same guarded upstream call as the
// rest of the site (per-client hourly share, hourly breaker, key only from process.env). The address is validated as
// base58, rate limited per client, kept only in a 30 second in-memory cache, and never logged or put in a response.

import { createHash } from 'node:crypto';
import { upstream, memo, rateGuard, sendJson, sendError, queryOf, ApiError, clientIp } from '../lib/upstream.js';

const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const RPC_URL = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', // Token
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022
];
export const WSOL = 'So11111111111111111111111111111111111111112';
// Stablecoins are held to be spent, not exited, so the page lists them and leaves them out of the week.
export const STABLES = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
]);
export const MAX_MINTS = 90; // token accounts looked at; priced 30 at a time
const CHUNK = 30;
const KEEP_PRICED = 25;
const KEEP_UNPRICED = 10;
const TTL = 30000;

async function rpc(method, params) {
  let r;
  try {
    r = await fetch(RPC_URL(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new ApiError(504, 'timeout', 'That wallet has so many tokens that the Solana network took too long to answer. Try again in a moment.');
    throw new ApiError(502, 'rpc', 'Could not reach the Solana network. Try again in a moment.');
  }
  if (r.status === 429) throw new ApiError(429, 'rpc_busy', 'The Solana network node is busy. Wait a few seconds and try again.', 10);
  if (!r.ok) throw new ApiError(502, 'rpc', 'The Solana network node answered with an error. Try again in a moment.');
  let j;
  try {
    j = await r.json();
  } catch {
    throw new ApiError(502, 'rpc', 'The Solana network node sent something unreadable. Try again in a moment.');
  }
  if (j.error) throw new ApiError(j.error.code === -32602 ? 400 : 502, j.error.code === -32602 ? 'bad_address' : 'rpc', j.error.code === -32602 ? 'That is not a Solana wallet address.' : 'The Solana network node refused the request. Try again in a moment.');
  return j.result;
}

/** Sum token accounts by mint. Accounts with a zero balance are dropped. */
export function summarise(accounts) {
  const byMint = new Map();
  for (const a of accounts) {
    const info = a?.account?.data?.parsed?.info;
    const ta = info?.tokenAmount;
    if (!info || !ta || typeof info.mint !== 'string' || !ADDR.test(info.mint)) continue;
    if (!(Number(ta.amount) > 0)) continue;
    const ui = typeof ta.uiAmountString === 'string' ? Number(ta.uiAmountString) : Number(ta.uiAmount);
    if (!Number.isFinite(ui)) continue;
    byMint.set(info.mint, (byMint.get(info.mint) || 0) + ui);
  }
  return byMint;
}

/** Price the mints through CoinGecko, 30 at a time. Returns Map mint -> { symbol, name, priceUsd }. */
async function prices(mints, client) {
  const out = new Map();
  for (let i = 0; i < mints.length; i += CHUNK) {
    const chunk = mints.slice(i, i + CHUNK);
    const j = await upstream(`/networks/solana/tokens/multi/${chunk.join(',')}`, {}, 6500, client);
    for (const d of j?.data || []) {
      const a = d?.attributes || {};
      const p = Number(a.price_usd);
      if (typeof a.address === 'string' && ADDR.test(a.address) && Number.isFinite(p) && p > 0) out.set(a.address, { symbol: String(a.symbol || '').slice(0, 24), name: String(a.name || '').slice(0, 48), priceUsd: p });
    }
  }
  return out;
}

async function read(address, client) {
  const [sol, ...lists] = await Promise.all([rpc('getBalance', [address]), ...PROGRAMS.map((p) => rpc('getTokenAccountsByOwner', [address, { programId: p }, { encoding: 'jsonParsed' }]))]);
  const byMint = summarise(lists.flatMap((l) => l?.value || []));
  const lamports = Number(sol?.value);
  if (Number.isFinite(lamports) && lamports > 0) byMint.set(WSOL, (byMint.get(WSOL) || 0) + lamports / 1e9);
  const all = [...byMint.entries()];
  const looked = all.slice(0, MAX_MINTS);
  const priced = await prices(looked.map(([m]) => m), client);
  const holdings = [];
  const unpriced = [];
  for (const [mint, amount] of looked) {
    const p = priced.get(mint);
    if (p) holdings.push({ mint, symbol: p.symbol, name: p.name, amount, priceUsd: p.priceUsd, valueUsd: amount * p.priceUsd, stable: STABLES.has(mint) });
    else unpriced.push({ mint, amount });
  }
  holdings.sort((a, b) => b.valueUsd - a.valueUsd);
  return {
    holdings: holdings.slice(0, KEEP_PRICED),
    unpriced: unpriced.slice(0, KEEP_UNPRICED),
    counts: { tokens: all.length, looked: looked.length, priced: holdings.length, unpriced: unpriced.length },
    truncated: all.length > looked.length,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'method', message: 'Only GET is allowed.' });
  }
  const q = queryOf(req);
  const address = typeof q.address === 'string' ? q.address : '';
  if (!ADDR.test(address)) return sendJson(res, 400, { error: 'bad_address', message: 'That is not a Solana wallet address.' });
  const wait = rateGuard(req, 'wallet', 8);
  if (wait) return sendJson(res, 429, { error: 'rate_limited', message: `Too many wallet checks from your connection. Wait ${wait} seconds and try again.`, retryAfter: wait });
  try {
    const body = await memo('wallet|' + createHash('sha256').update(address).digest('hex'), TTL, () => read(address, clientIp(req)));
    return sendJson(res, 200, body, 0);
  } catch (e) {
    return sendError(res, e);
  }
}
