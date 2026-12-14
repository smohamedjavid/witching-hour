// Run the statistics for one or more pools from the command line, using the local dev server's history endpoint.
//   node scripts/scan.mjs <pool> [<pool> ...] [--zone=UTC] [--shuffles=1000]
// Start the dev server first (npm run dev). Prints, for each measure, the shuffle-test verdict and the hours that stand out.

import { buildObservations, MEASURES } from '../public/js/lib/hourweek.js';
import { shuffleTest, pWords } from '../public/js/lib/shuffle.js';
import { seedFromString } from '../public/js/lib/stats.js';
import { DAY_SHORT } from '../public/js/lib/time.js';

const args = process.argv.slice(2);
const opt = (name, d) => (args.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || d;
const zone = opt('zone', 'UTC');
const shuffles = Number(opt('shuffles', 1000));
const base = opt('base', 'http://localhost:8801');
const pools = args.filter((a) => !a.startsWith('--'));

for (const pool of pools) {
  let candles = [];
  let cursor = null;
  for (let guard = 0; guard < 12; guard++) {
    const r = await fetch(`${base}/api/history?pool=${pool}${cursor ? `&cursor=${cursor}` : ''}`);
    const j = await r.json();
    if (!r.ok) {
      console.log(pool, 'error', j.message);
      break;
    }
    candles = candles.concat(j.candles);
    if (j.complete) break;
    cursor = j.cursor;
  }
  const obs = buildObservations(candles, zone, Math.floor(Date.now() / 1000));
  console.log(`\n${pool}  ${obs.spanDays.toFixed(0)} days, ${obs.weeksFull} full weeks, traded in ${obs.tradedHours} of ${obs.n} hours${obs.stale ? ' (stale)' : ''}`);
  for (const m of MEASURES) {
    const res = shuffleTest(obs, m, { shuffles, seed: seedFromString(pool + '|' + m) });
    if (res.status !== 'ok') {
      console.log(`  ${m}: not enough weeks`);
      continue;
    }
    const st = res.cells.filter((c) => c.standout).map((c) => `${DAY_SHORT[Math.floor(c.slot / 24)]}${String(c.slot % 24).padStart(2, '0')}${c.standout === 'high' ? '+' : '-'}`);
    console.log(`  ${m.padEnd(6)} ${res.verdict.padEnd(6)} p=${res.p.toFixed(4)} high ${res.highCount} low ${res.lowCount} strict ${res.strictCount} gap ${res.observedGap.toPrecision(3)} (shuffled 95th ${res.shuffleGap95.toPrecision(3)}), ${st.length} hours stand out ${st.slice(0, 14).join(' ')}`);
    console.log(`         ${pWords(res)}`);
  }
}
