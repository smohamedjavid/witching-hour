// Server-side only. Talks to CoinGecko (paid key) or, without a key, to the public GeckoTerminal API.
// The key lives in process.env.COINGECKO_API_KEY and is only ever sent as a request header to CoinGecko.
// It is never put in a URL, a response body, an error message or a log line.

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3/onchain';
const FREE_BASE = 'https://api.geckoterminal.com/api/v2';

export const sourceName = () => (process.env.COINGECKO_API_KEY ? 'pro' : 'free');

export class ApiError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

// Per-instance breaker on calls to the data provider, so allowlisted cache-busting cannot burn the monthly budget.
// Counts upstream calls in a rolling hour; past the limit, no more upstream calls until old ones age out.
// Limit: UPSTREAM_HOURLY_LIMIT (default 1500). The list never holds more than the limit.
const budgetCalls = [];
export const DEFAULT_HOURLY_LIMIT = 1500;
export const BUSY_MESSAGE = "This site has used its data allowance for the hour. Try again later.";

/** Returns 0 and records a call when an upstream call may go ahead, otherwise the seconds until one may. */
export function takeUpstreamBudget(now = Date.now()) {
  const env = Number(process.env.UPSTREAM_HOURLY_LIMIT);
  const limit = Number.isFinite(env) && env >= 1 ? Math.floor(env) : DEFAULT_HOURLY_LIMIT;
  while (budgetCalls.length && now - budgetCalls[0] >= 3600000) budgetCalls.shift();
  if (budgetCalls.length >= limit) return Math.max(1, Math.ceil((3600000 - (now - budgetCalls[budgetCalls.length - limit])) / 1000));
  budgetCalls.push(now);
  return 0;
}
export const _resetBudget = () => { budgetCalls.length = 0; };

// Per-client share of the upstream budget, checked before the global breaker, so one client cannot spend the
// whole hour for everyone. Counts each client's real upstream calls in a rolling hour.
// Limit: UPSTREAM_CLIENT_HOURLY_LIMIT (default 240; a pool load or look-up costs about 5 to 12 calls).
// At most MAX_CLIENTS clients are tracked; past that the least recently seen are dropped first.
const clientCalls = new Map();
export const DEFAULT_CLIENT_HOURLY_LIMIT = 240;
export const MAX_CLIENTS = 5000;
export const CLIENT_BUSY_MESSAGE = 'Too many requests from your connection this hour. Try again later.';

const envLimit = (name, d) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : d;
};

/**
 * Ask to make one upstream call for this client. Returns null when it may go ahead (both counts recorded),
 * or { status: 429 | 503, wait } when it may not (nothing recorded).
 */
export function takeUpstream(ip, now = Date.now()) {
  const limit = envLimit('UPSTREAM_CLIENT_HOURLY_LIMIT', DEFAULT_CLIENT_HOURLY_LIMIT);
  const key = String(ip || 'unknown');
  const list = (clientCalls.get(key) || []).filter((t) => now - t < 3600000);
  clientCalls.delete(key); // re-insert so the map stays ordered by last use
  if (list.length >= limit) {
    clientCalls.set(key, list);
    return { status: 429, wait: Math.max(1, Math.ceil((3600000 - (now - list[list.length - limit])) / 1000)) };
  }
  const wait = takeUpstreamBudget(now);
  if (wait) {
    if (list.length) clientCalls.set(key, list);
    return { status: 503, wait };
  }
  list.push(now);
  clientCalls.set(key, list);
  while (clientCalls.size > MAX_CLIENTS) clientCalls.delete(clientCalls.keys().next().value);
  return null;
}
export const _budgetCounts = () => ({ global: budgetCalls.length, clients: clientCalls.size });
export const _resetClients = () => clientCalls.clear();

/** GET a path (starting with "/networks/...") from the data provider and return parsed JSON. */
/** `client` is the caller's address (clientIp), for its share of the hourly budget. */
export async function upstream(path, query = {}, timeoutMs = 6500, client = 'unknown') {
  const refused = takeUpstream(client);
  if (refused?.status === 429) throw new ApiError(429, 'rate_limited', CLIENT_BUSY_MESSAGE, refused.wait);
  if (refused) throw new ApiError(503, 'busy', BUSY_MESSAGE, refused.wait);
  const key = process.env.COINGECKO_API_KEY;
  const url = new URL((key ? PRO_BASE : FREE_BASE) + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  const headers = key ? { 'x-cg-pro-api-key': key, accept: 'application/json' } : { accept: 'application/json;version=20230302' };
  let r;
  try {
    r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
      throw new ApiError(504, 'timeout', 'The data provider took too long to answer. Try again in a moment.');
    }
    throw new ApiError(502, 'upstream', 'Could not reach the data provider. Try again in a moment.');
  }
  if (r.status === 404) throw new ApiError(404, 'not_found', 'Nothing found for that address on Solana.');
  if (r.status === 429) {
    const ra = Number(r.headers.get('retry-after'));
    throw new ApiError(429, 'rate_limited', 'The data provider is rate limiting requests right now. Wait a few seconds and try again.', Number.isFinite(ra) && ra > 0 ? ra : 15);
  }
  if (r.status === 401 || r.status === 403) {
    throw new ApiError(502, 'upstream_auth', 'The data provider refused the server credentials. The site owner needs to check the API key.');
  }
  if (!r.ok) throw new ApiError(502, 'upstream', `The data provider answered with an error (${r.status}). Try again in a moment.`);
  try {
    return await r.json();
  } catch {
    throw new ApiError(502, 'upstream', 'The data provider sent something unreadable. Try again in a moment.');
  }
}

// ---- small in-memory cache with in-flight de-duplication ----
const store = new Map();
const MAX_ENTRIES = 300;

export async function memo(key, ttlMs, fn) {
  const hit = store.get(key);
  const now = Date.now();
  if (hit && hit.expires > now) return hit.promise;
  const promise = fn();
  store.set(key, { expires: now + ttlMs, promise });
  promise.catch(() => {
    if (store.get(key)?.promise === promise) store.delete(key);
  });
  if (store.size > MAX_ENTRIES) {
    for (const [k, v] of store) {
      if (v.expires <= now || store.size > MAX_ENTRIES) store.delete(k);
      if (store.size <= MAX_ENTRIES * 0.8) break;
    }
  }
  return promise;
}

// ---- per-IP rate guard (sliding one-minute window) ----
// Hard cap on the number of addresses tracked; the least recently seen are dropped first, whatever their window.
const hits = new Map();
export const MAX_TRACKED = 5000;

/**
 * The caller's address. On Vercel (process.env.VERCEL is set) the platform overwrites x-forwarded-for with the
 * client's address, so its first entry is trusted; x-real-ip, also set by Vercel, is the fallback.
 * Anywhere else (the local dev server) those headers come from the client, so the socket address is used.
 */
export function clientIp(req) {
  const h = req.headers || {};
  let ip = '';
  if (process.env.VERCEL) {
    const xf = h['x-forwarded-for'];
    ip = (Array.isArray(xf) ? xf[0] : typeof xf === 'string' ? xf : '').split(',')[0].trim() || String(h['x-real-ip'] || '').trim();
  }
  return (ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

/** Returns 0 when the request may go ahead, otherwise the number of seconds to wait. */
export function rateGuard(req, bucket, limitPerMinute) {
  const now = Date.now();
  const k = bucket + '|' + clientIp(req);
  const arr = (hits.get(k) || []).filter((t) => now - t < 60000);
  hits.delete(k); // re-insert so the map stays ordered by last use
  if (arr.length >= limitPerMinute) {
    hits.set(k, arr);
    return Math.max(1, Math.ceil((60000 - (now - arr[0])) / 1000));
  }
  arr.push(now);
  hits.set(k, arr);
  while (hits.size > MAX_TRACKED) hits.delete(hits.keys().next().value);
  return 0;
}
export const _hitCount = () => hits.size;

// ---- response helpers ----
export function sendJson(res, status, body, cacheSeconds = 0) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Cache-Control',
    cacheSeconds > 0 ? `public, max-age=30, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds * 2}` : 'no-store',
  );
  res.end(JSON.stringify(body));
}

export function sendError(res, e) {
  if (e instanceof ApiError) {
    if (e.retryAfter) res.setHeader('Retry-After', String(e.retryAfter));
    return sendJson(res, e.status, { error: e.code, message: e.message, retryAfter: e.retryAfter || undefined });
  }
  return sendJson(res, 500, { error: 'server', message: 'Something went wrong on the server. Try again in a moment.' });
}

export function queryOf(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const u = new URL(req.url, 'http://local');
  return Object.fromEntries(u.searchParams);
}
