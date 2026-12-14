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

/** GET a path (starting with "/networks/...") from the data provider and return parsed JSON. */
export async function upstream(path, query = {}, timeoutMs = 6500) {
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
const hits = new Map();

export function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  const first = Array.isArray(xf) ? xf[0] : typeof xf === 'string' ? xf.split(',')[0] : '';
  return (first || req.socket?.remoteAddress || 'unknown').trim();
}

/** Returns 0 when the request may go ahead, otherwise the number of seconds to wait. */
export function rateGuard(req, bucket, limitPerMinute) {
  const now = Date.now();
  const k = bucket + '|' + clientIp(req);
  const arr = (hits.get(k) || []).filter((t) => now - t < 60000);
  if (arr.length >= limitPerMinute) {
    hits.set(k, arr);
    return Math.max(1, Math.ceil((60000 - (now - arr[0])) / 1000));
  }
  arr.push(now);
  hits.set(k, arr);
  if (hits.size > 5000) for (const [kk, v] of hits) if (!v.length || now - v[v.length - 1] > 60000) hits.delete(kk);
  return 0;
}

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
