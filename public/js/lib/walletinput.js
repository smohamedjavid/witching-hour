// What was pasted into the wallet box. Only a public address goes any further; anything that looks like a secret is
// refused here, in the browser, and is never sent anywhere.

import { ADDRESS_RE } from './address.js';

const SECRET_MESSAGE = 'That looks like a seed phrase or a private key. Never paste one into any website. Paste only the public address of the wallet, the one you would give someone to send you tokens.';

export function checkWallet(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { kind: 'bad', message: 'Paste the public address of a Solana wallet.' };
  const words = text.split(/\s+/);
  if (words.length >= 11 && words.every((w) => /^[A-Za-z]{3,10}$/.test(w))) return { kind: 'secret', message: SECRET_MESSAGE };
  if (/^\[[\d,\s]+\]$/.test(text)) return { kind: 'secret', message: SECRET_MESSAGE };
  if (/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(text)) return { kind: 'secret', message: SECRET_MESSAGE };
  if (ADDRESS_RE.test(text)) return { kind: 'address', address: text };
  if (/\s/.test(text)) return { kind: 'bad', message: 'A wallet address is one word with no spaces. Paste only the address.' };
  if (/^[A-Za-z0-9]{30,}$/.test(text)) return { kind: 'bad', message: 'That looks like an address, but it is not a valid Solana one. Addresses are 32 to 44 letters and numbers, and never contain 0, O, I or l. Copy it again in full.' };
  return { kind: 'bad', message: 'That is not a Solana wallet address. It is 32 to 44 letters and numbers, for example the one your wallet app shows under Receive.' };
}
