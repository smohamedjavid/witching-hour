// Browser side of the data calls. Everything goes to this site's own /api; the key stays on the server.

export class DataError extends Error {
  constructor(code, message, retryAfter) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ADDRESS_IN_TEXT = /[1-9A-HJ-NP-Za-km-z]{32,44}/g;

/** Pull an address out of whatever was pasted: a bare address or a link that contains one. */
export function extractAddress(text) {
  const t = String(text || '').trim();
  if (ADDRESS_RE.test(t)) return t;
  if (/\s/.test(t)) return null;
  const all = t.match(ADDRESS_IN_TEXT);
  return all ? all[all.length - 1] : null;
}

async function getJson(url, { signal } = {}) {
  let r;
  try {
    r = await fetch(url, { signal, headers: { accept: 'application/json' } });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new DataError(
      offline ? 'offline' : 'network',
      offline ? 'You appear to be offline. Check your connection and try again.' : 'Could not reach the site’s data service. Check your connection and try again.',
    );
  }
  let body = null;
  try {
    body = await r.json();
  } catch {
    /* not JSON */
  }
  if (!r.ok) {
    throw new DataError(body?.error || 'server', body?.message || 'The data service answered with an error. Try again in a moment.', body?.retryAfter);
  }
  if (body == null) throw new DataError('server', 'The data service sent something unreadable. Try again in a moment.');
  return body;
}

const cg = (path, params = {}, opts) => getJson('/api/cg?' + new URLSearchParams({ path, ...params }), opts);
const INCLUDE = 'base_token,quote_token,dex';

/** JSON:API pool object (+ included tokens and dex) to a plain record. */
export function parsePool(item, included = []) {
  const a = item.attributes || {};
  const find = (rel) => {
    const id = item.relationships?.[rel]?.data?.id;
    return included.find((x) => x.id === id)?.attributes || {};
  };
  const base = find('base_token');
  const quote = find('quote_token');
  const dex = find('dex');
  const num = (x) => (x === null || x === undefined || x === '' ? NaN : Number(x));
  return {
    address: a.address || String(item.id || '').replace(/^solana_/, ''),
    name: a.name || `${base.symbol || '?'} / ${quote.symbol || '?'}`,
    baseSymbol: base.symbol || (a.name || '').split('/')[0].trim() || 'token',
    baseName: base.name || '',
    baseAddress: base.address || '',
    quoteSymbol: quote.symbol || '',
    dex: dex.name || '',
    createdAt: a.pool_created_at || null,
    reserveUsd: num(a.reserve_in_usd),
    volume24: num(a.volume_usd?.h24),
    priceUsd: num(a.base_token_price_usd),
  };
}

export async function getPool(address, opts) {
  const j = await cg(`/networks/solana/pools/${address}`, { include: INCLUDE }, opts);
  if (!j.data) throw new DataError('not_found', 'Nothing found for that address on Solana.');
  return parsePool(j.data, j.included);
}

export async function getTokenPools(address, opts) {
  const j = await cg(`/networks/solana/tokens/${address}/pools`, { sort: 'h24_volume_usd_desc', include: INCLUDE }, opts);
  const list = (j.data || []).map((d) => parsePool(d, j.included));
  list.sort((a, b) => (b.volume24 || 0) - (a.volume24 || 0));
  return list;
}

export async function searchPools(query, opts) {
  const j = await cg('/search/pools', { query, network: 'solana', include: INCLUDE }, opts);
  return (j.data || []).map((d) => parsePool(d, j.included));
}

export async function trendingPools(opts) {
  const j = await cg('/networks/solana/trending_pools', { include: INCLUDE }, opts);
  return (j.data || []).map((d) => parsePool(d, j.included));
}

/**
 * The pool's full hourly history. One request normally; if the server could not finish inside its time budget
 * it hands back a cursor and we ask again, joining the pieces. onProgress({ candles, requests }) is called after each piece.
 */
export async function getHistory(pool, { signal, onProgress, onWait } = {}) {
  const byTime = new Map();
  let cursor = null;
  let source = 'pro';
  let softWaits = 0;
  for (let requests = 1; requests <= 14; requests++) {
    const url = '/api/history?pool=' + encodeURIComponent(pool) + (cursor ? '&cursor=' + cursor : '');
    let j;
    try {
      j = await getJson(url, { signal });
    } catch (e) {
      if (e instanceof DataError && e.code === 'rate_limited' && byTime.size && softWaits < 3) {
        softWaits++;
        const wait = Math.min(30, e.retryAfter || 10);
        onWait?.(wait);
        await sleep(wait * 1000, signal);
        requests--;
        continue;
      }
      throw e;
    }
    source = j.source || source;
    for (const r of j.candles) byTime.set(r[0], r);
    onProgress?.({ candles: byTime.size, requests });
    if (j.complete) break;
    if (j.softError?.retryAfter && softWaits < 3) {
      softWaits++;
      onWait?.(Math.min(30, j.softError.retryAfter));
      await sleep(Math.min(30, j.softError.retryAfter) * 1000, signal);
    }
    cursor = j.cursor;
    if (!cursor) break;
  }
  const candles = [...byTime.values()].sort((a, b) => a[0] - b[0]);
  return { candles, source };
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}
