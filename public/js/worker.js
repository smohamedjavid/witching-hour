// Runs the shuffle tests off the main thread so the page stays smooth.
import { shuffleTest } from './lib/shuffle.js';

self.onmessage = (e) => {
  const { id, obs, measures, seeds, shuffles } = e.data;
  const results = {};
  for (const m of measures) results[m] = shuffleTest(obs, m, { shuffles, seed: seeds[m] });
  self.postMessage({ id, results });
};
