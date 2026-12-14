// Allow-listed proxy to CoinGecko's on-chain API. The browser never sees the key.
// GET /api/cg?path=/networks/solana/pools/<address>&include=base_token,quote_token,dex

import { upstream, memo, rateGuard, sendJson, sendError, queryOf, sourceName, clientIp } from '../lib/upstream.js';

const ADDR = '[1-9A-HJ-NP-Za-km-z]{32,44}';
const INCLUDE = /^base_token,quote_token,dex$/;
const PAGE = /^[1-5]$/;

// The only upstream paths this app needs. Anything else is refused.
export const ROUTES = [
  {
    name: 'pool',
    re: new RegExp(`^/networks/solana/pools/${ADDR}$`),
    params: { include: INCLUDE },
    ttl: 300,
  },
  {
    name: 'tokenPools',
    re: new RegExp(`^/networks/solana/tokens/${ADDR}/pools$`),
    params: { sort: /^h24_volume_usd_desc$/, include: INCLUDE, page: PAGE },
    ttl: 300,
  },
  {
    name: 'searchPools',
    re: /^\/search\/pools$/,
    params: { query: /^[^\u0000-\u001f<>]{1,64}$/u, network: /^solana$/, include: INCLUDE, page: PAGE },
    required: ['query'],
    ttl: 120,
  },
  {
    name: 'trendingPools',
    re: /^\/networks\/solana\/trending_pools$/,
    params: { include: INCLUDE, duration: /^(5m|1h|6h|24h)$/, page: PAGE },
    ttl: 300,
  },
];

export function matchRoute(path, query) {
  if (typeof path !== 'string' || path.length > 200) return null;
  const route = ROUTES.find((r) => r.re.test(path));
  if (!route) return null;
  const clean = {};
  for (const [k, v] of Object.entries(query)) {
    if (k === 'path') continue;
    const rule = Object.hasOwn(route.params, k) ? route.params[k] : null; // not inherited keys such as "constructor"
    if (!rule || typeof v !== 'string' || !rule.test(v)) return null;
    clean[k] = v;
  }
  for (const k of route.required || []) if (!(k in clean)) return null;
  return { route, clean };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'method', message: 'Only GET is allowed.' });
  }
  const q = queryOf(req);
  const m = matchRoute(q.path, q);
  if (!m) return sendJson(res, 400, { error: 'bad_request', message: 'That request is not one this site makes.' });

  const wait = rateGuard(req, 'cg', 90);
  if (wait) return sendJson(res, 429, { error: 'rate_limited', message: `Too many requests from your connection. Wait ${wait} seconds and try again.`, retryAfter: wait });

  try {
    const key = m.route.name + '|' + q.path + '|' + JSON.stringify(Object.entries(m.clean).sort());
    const data = await memo(key, m.route.ttl * 1000, () => upstream(q.path, m.clean, undefined, clientIp(req)));
    res.setHeader('X-Data-Source', sourceName());
    return sendJson(res, 200, data, m.route.ttl);
  } catch (e) {
    return sendError(res, e);
  }
}
