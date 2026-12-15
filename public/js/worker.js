// Runs the shuffle tests and the out-of-sample check off the main thread so the page stays smooth.
import { analyzeMeasure } from './lib/analyze.js';

self.onmessage = (e) => {
  const { id, obs, measures, pool, shuffles } = e.data;
  const results = {};
  for (const m of measures) results[m] = analyzeMeasure(obs, m, pool, { shuffles, profiles: true });
  self.postMessage({ id, results });
};
