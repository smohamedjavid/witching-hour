// Sessions: share of volume and of the largest falls in Asia, Europe and US hours.
// Sessions are fixed eight-hour thirds of the UTC day (defined on the methods page), whatever zone the visitor picked.

export const SESSIONS = [
  { id: 'asia', name: 'Asia', fromUtc: 0, toUtc: 8 },
  { id: 'europe', name: 'Europe', fromUtc: 8, toUtc: 16 },
  { id: 'us', name: 'US', fromUtc: 16, toUtc: 24 },
];

export function sessionOfUtcHour(h) {
  return h < 8 ? 0 : h < 16 ? 1 : 2;
}

/**
 * A "fall" is a traded hour that closed below its open: 1 - close/open.
 * The largest falls are the top 5 percent of traded hours by fall size, but at least `minFalls` hours
 * (or all falling hours, if there are fewer).
 * Returns { totalVolume, falls: n, rows: [{ id, name, volume, volumeShare, falls, fallShare, hours }] } or null without data.
 */
export function sessionShares(obs, { fallShare = 0.05, minFalls = 10 } = {}) {
  if (!obs.n) return null;
  const vol = [0, 0, 0];
  const hours = [0, 0, 0];
  const fallsList = [];
  for (let i = 0; i < obs.n; i++) {
    const ts = obs.t0 + i * 3600;
    const sess = sessionOfUtcHour(Math.floor(ts / 3600) % 24);
    vol[sess] += obs.vol[i];
    hours[sess]++;
    const o = obs.open[i];
    if (o === o) {
      const fall = 1 - obs.close[i] / o;
      if (fall > 0) fallsList.push({ fall, sess });
    }
  }
  const totalVolume = vol[0] + vol[1] + vol[2];
  if (!(totalVolume > 0)) return null;
  const want = Math.max(minFalls, Math.ceil(obs.tradedHours * fallShare));
  fallsList.sort((a, b) => b.fall - a.fall);
  const top = fallsList.slice(0, want);
  const fallCount = [0, 0, 0];
  for (const f of top) fallCount[f.sess]++;
  const rows = SESSIONS.map((s, k) => ({
    id: s.id,
    name: s.name,
    volume: vol[k],
    volumeShare: vol[k] / totalVolume,
    falls: fallCount[k],
    fallShare: top.length ? fallCount[k] / top.length : NaN,
    hours: hours[k],
  }));
  return {
    totalVolume,
    falls: top.length,
    smallestFall: top.length ? top[top.length - 1].fall : NaN,
    rows,
  };
}
