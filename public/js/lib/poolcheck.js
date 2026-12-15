// Plain checks on a pool record (as parsed from the data service): is the history long enough, and does it look like a real market.

export const MIN_HISTORY_DAYS = 28;
export const IMPLAUSIBLE_LIQUIDITY_TO_VOLUME = 50;
export const IMPLAUSIBLE_LIQUIDITY_FLOOR = 1e6; // below this a high ratio is just a quiet small pool
export const IMPLAUSIBLE_YOUNG_LIQUIDITY = 1e8;

const DAY = 86400000;

/** Days since the pool was created, or NaN when the date is unknown. */
export function ageDays(pool, now = Date.now()) {
  const t = pool?.createdAt ? Date.parse(pool.createdAt) : NaN;
  return Number.isFinite(t) ? Math.max(0, (now - t) / DAY) : NaN;
}

/** True when the pool is known to be younger than the 28 days the shuffle test needs. */
export function shortHistory(pool, now = Date.now()) {
  const a = ageDays(pool, now);
  return Number.isFinite(a) && a < MIN_HISTORY_DAYS;
}

/**
 * True when the liquidity cannot be real next to the trading: more than 50 times a day's volume (and over $1 million),
 * or over $100 million in a pool opened within the last year.
 */
export function looksWrong(pool, now = Date.now()) {
  const reserve = pool?.reserveUsd;
  if (!Number.isFinite(reserve) || reserve <= 0) return false;
  const vol = Number.isFinite(pool.volume24) ? pool.volume24 : 0;
  if (reserve > IMPLAUSIBLE_LIQUIDITY_FLOOR && reserve > IMPLAUSIBLE_LIQUIDITY_TO_VOLUME * vol) return true;
  const a = ageDays(pool, now);
  return reserve >= IMPLAUSIBLE_YOUNG_LIQUIDITY && Number.isFinite(a) && a < 365;
}

/** Real pools first, then by volume; ones that look wrong go last. */
export function sortPools(list, now = Date.now()) {
  return [...list].sort((a, b) => {
    const wa = looksWrong(a, now) ? 1 : 0;
    const wb = looksWrong(b, now) ? 1 : 0;
    if (wa !== wb) return wa - wb;
    return (b.volume24 || 0) - (a.volume24 || 0);
  });
}

/** Trending list order: pools with 28 days or more first (busiest first inside each group), short ones after. */
export function sortTrending(list, now = Date.now()) {
  return [...list].sort((a, b) => {
    const sa = shortHistory(a, now) ? 1 : 0;
    const sb = shortHistory(b, now) ? 1 : 0;
    if (sa !== sb) return sa - sb;
    return (b.volume24 || 0) - (a.volume24 || 0);
  });
}
