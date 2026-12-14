// Number formatting. Kept pure so the tests can pin down how numbers are read.

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export function fmtInt(n) {
  return Number.isFinite(n) ? nf0.format(n) : 'n/a';
}

/** Dollar amounts: $0, <$1 stays "$0.xx", then $12, $1.2k, $34k, $1.2M. */
export function fmtUsd(v) {
  if (!Number.isFinite(v)) return 'n/a';
  const a = Math.abs(v);
  if (a === 0) return '$0';
  if (a < 1) return '$' + v.toFixed(2);
  if (a < 1000) return '$' + Math.round(v);
  if (a < 10000) return '$' + trim((v / 1000).toFixed(1)) + 'k';
  if (a < 1e6) return '$' + Math.round(v / 1000) + 'k';
  if (a < 1e7) return '$' + trim((v / 1e6).toFixed(1)) + 'M';
  return '$' + Math.round(v / 1e6) + 'M';
}

/** Full dollar figure with separators, for read-outs. */
export function fmtUsdFull(v) {
  return Number.isFinite(v) ? '$' + nf0.format(Math.round(v)) : 'n/a';
}

function trim(s) {
  return s.replace(/\.0$/, '');
}

/** A fraction as a percent: 0.0312 -> "3.1%". Small values keep a second digit: 0.0042 -> "0.42%". */
export function fmtPct(frac, signed = false) {
  if (!Number.isFinite(frac)) return 'n/a';
  const p = frac * 100;
  const a = Math.abs(p);
  let s;
  if (a === 0) s = '0%';
  else if (a < 1) s = trim(p.toFixed(2)) + '%';
  else if (a < 10) s = trim(p.toFixed(1)) + '%';
  else s = Math.round(p) + '%';
  if (signed && p > 0) s = '+' + s;
  return s.replace('-', '−');
}

/** "3 times", "1.4 times", "about the same". */
export function fmtTimes(ratio) {
  if (!Number.isFinite(ratio)) return 'many times';
  if (ratio < 1.15) return 'about the same';
  if (ratio < 10) return trim(ratio.toFixed(1)) + ' times';
  return Math.round(ratio) + ' times';
}

export function fmtDays(days) {
  if (days < 1) return 'less than a day';
  if (days < 14) return Math.floor(days) + (Math.floor(days) === 1 ? ' day' : ' days');
  if (days < 70) return Math.floor(days / 7) + ' weeks';
  return Math.round(days / 30.4) + ' months';
}

export function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}
