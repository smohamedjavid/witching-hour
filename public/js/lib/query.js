// What a person typed in the finder box, checked before anything is sent anywhere.

import { ADDRESS_RE, extractAddress } from './address.js';

const NAME_RE = /^[\p{L}\p{N} ._\-$&'/]{2,64}$/u;
const ALNUM_RUN = /^[A-Za-z0-9]{30,}$/;

/**
 * Returns { kind: 'address', address } | { kind: 'name', text } | { kind: 'bad', message }.
 * The message says what is wrong and what to do about it.
 */
export function checkQuery(raw) {
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return { kind: 'bad', message: 'Paste a Solana pool or token address, or type a name such as bonk.' };
  const address = extractAddress(text);
  if (address) return { kind: 'address', address };
  const shown = text.length > 40 ? text.slice(0, 40) + '…' : text;
  if (ALNUM_RUN.test(text)) {
    return { kind: 'bad', message: `That looks like an address, but it is not a valid Solana one. Addresses are 32 to 44 letters and numbers, and never contain 0, O, I or l. Copy it again in full.` };
  }
  if (text.length > 64) return { kind: 'bad', message: 'That is too long to be a name. Type a ticker such as bonk, or paste a Solana address.' };
  if (!NAME_RE.test(text)) {
    return { kind: 'bad', message: `“${shown}” has characters a pool name does not have. Use letters and numbers, such as bonk, or paste a Solana address.` };
  }
  if (text.length < 2) return { kind: 'bad', message: 'Type at least two letters, or paste an address.' };
  return { kind: 'name', text };
}
