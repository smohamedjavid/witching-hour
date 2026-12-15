// Solana addresses: base58, 32 to 44 characters. Shared by the page and the tests.

export const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
// Inside a link the address sits between separators; a run of letters and numbers that merely contains one is not an address.
const ADDRESS_IN_TEXT = /(?<![A-Za-z0-9])[1-9A-HJ-NP-Za-km-z]{32,44}(?![A-Za-z0-9])/g;

/** Pull an address out of whatever was pasted: a bare address or a link that contains one. */
export function extractAddress(text) {
  const t = String(text || '').trim();
  if (ADDRESS_RE.test(t)) return t;
  if (/\s/.test(t)) return null;
  const all = t.match(ADDRESS_IN_TEXT);
  return all ? all[all.length - 1] : null;
}
