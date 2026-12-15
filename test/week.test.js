import test from 'node:test';
import assert from 'node:assert/strict';
import { thinFlags, combineWeek } from '../public/js/lib/week.js';
import { checkWallet } from '../public/js/lib/walletinput.js';

const flat = (v) => Array.from({ length: 168 }, () => ({ median: v, nodata: false, standout: null }));
// a token that is thin at hours-of-day `h0..h1` on every day
const thinAt = (h0, h1, { real = false } = {}) =>
  Array.from({ length: 168 }, (_, s) => {
    const h = s % 24;
    const t = h >= h0 && h <= h1;
    return { median: t ? 10 : 100, nodata: false, standout: t && real ? 'low' : null };
  });

test('thinFlags: half of the token\'s own typical hour, or a real low, is thin', () => {
  const f = thinFlags(thinAt(2, 4));
  assert.equal(f.typical, 100);
  assert.equal(f.thin[3], 1);
  assert.equal(f.thin[10], 0);
  assert.equal(f.real[3], 0);
  const r = thinFlags(thinAt(2, 4, { real: true }));
  assert.equal(r.real[3], 1);
  assert.equal(thinFlags(flat(5)).thin.reduce((a, b) => a + b, 0), 0);
});

test('combineWeek weighs tokens by value and names the stretch where most of the value is thin', () => {
  const r = combineWeek([
    { value: 900, cells: thinAt(2, 4) },
    { value: 100, cells: thinAt(14, 16) },
  ]);
  assert.equal(r.total, 1000);
  assert.ok(Math.abs(r.cells[3].share - 0.9) < 1e-9);
  assert.ok(Math.abs(r.cells[15].share - 0.1) < 1e-9);
  assert.equal(r.cells[3].bin, 5);
  assert.equal(r.stretch.start, 2);
  assert.ok(Math.abs(r.stretch.share - 0.9) < 1e-9);
  assert.equal(r.hours, 21); // 3 hours a day, 7 days: the hours where more than half the value is thin
});

test('combineWeek marks an hour solid only when at least half the value has it as a real low', () => {
  const r = combineWeek([
    { value: 600, cells: thinAt(2, 4, { real: true }) },
    { value: 400, cells: thinAt(2, 4) }, // thin, but could be luck
  ]);
  assert.equal(r.cells[3].solid, true);
  assert.equal(r.cells[3].standout, 'low');
  const lucky = combineWeek([
    { value: 400, cells: thinAt(2, 4, { real: true }) },
    { value: 600, cells: thinAt(2, 4) },
  ]);
  assert.equal(lucky.cells[3].solid, false);
  assert.equal(lucky.cells[3].share, 1);
});

test('combineWeek with a single token and no thin hours is all pale', () => {
  const r = combineWeek([{ value: 5, cells: flat(7) }]);
  assert.ok(r.cells.every((c) => c.bin === 0 && !c.solid));
  assert.equal(r.hours, 0);
});

test('wallet box: address passes; seed phrases, keys and junk are refused with a message', () => {
  const a = 'HN7cABqLq46Es1jh92dQQisAq662SmxELLLsHHe4YWrH';
  assert.deepEqual(checkWallet(' ' + a + ' '), { kind: 'address', address: a });
  const seed = checkWallet('legal winner thank year wave sausage worth useful legal winner thank yellow');
  assert.equal(seed.kind, 'secret');
  assert.match(seed.message, /seed phrase or a private key/);
  assert.equal(checkWallet('5'.repeat(88)).kind, 'secret');
  assert.equal(checkWallet('[12,45,200,3,9,1,2,3]').kind, 'secret');
  assert.equal(checkWallet('').kind, 'bad');
  assert.equal(checkWallet('my wallet').kind, 'bad');
  assert.equal(checkWallet(a.slice(0, -1) + '0').kind, 'bad');
  assert.match(checkWallet('hello').message, /not a Solana wallet address/);
});
