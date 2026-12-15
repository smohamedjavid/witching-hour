// Puts the shuffle verdict and the out-of-sample check side by side, and takes the cautious reading when they disagree.

const sgn = (x, d = 2) => (x < 0 ? '-' : '') + Math.abs(x).toFixed(d);

/**
 * shuffle: result of shuffleTest (status, verdict). oos: result of outOfSample.
 * Returns { state, cautious, label, text }.
 * state: 'both' (real and held), 'neither' (luck on both), 'conflict-held' (shuffle says luck, later weeks repeat it),
 *        'conflict-failed' (shuffle says real, later weeks did not repeat it), 'one-test' (no check on later weeks),
 *        'none' (not enough weeks for either).
 * cautious is true when the page should not call the pattern real.
 */
export function combine(shuffle, oos) {
  if (!shuffle || shuffle.status !== 'ok') return { state: 'none', cautious: true, label: 'Not enough weeks to tell', text: '' };
  const shuffleReal = shuffle.verdict === 'real' || shuffle.verdict === 'likely';
  if (!oos || oos.status !== 'ok') {
    return {
      state: 'one-test',
      cautious: !shuffleReal,
      label: shuffleReal ? (shuffle.verdict === 'real' ? 'Real' : 'Probably real') : 'Could be luck',
      text: `The earlier-against-later check needs 8 full weeks and this pool has ${oos?.weeksFull ?? shuffle.weeksFull}, so the pattern has not been tested on weeks it was not found in.`,
    };
  }
  const nums = oos.flat
    ? 'one half of the weeks has no variation to compare'
    : `rank correlation ${sgn(oos.rho)}; shuffled weeks stayed under ${sgn(oos.threshold)} in 19 of 20 tries`;
  if (shuffleReal && oos.held) {
    return { state: 'both', cautious: false, label: shuffle.verdict === 'real' ? 'Real, and it held' : 'Probably real, and it held', text: `Held: the pattern from the first ${oos.weeksEarly} weeks showed up again in the last ${oos.weeksLate} weeks (${nums}).` };
  }
  if (shuffleReal && !oos.held) {
    return {
      state: 'conflict-failed',
      cautious: true,
      label: 'Real in the whole history, did not hold',
      text: `Did not hold: the pattern from the first ${oos.weeksEarly} weeks did not show up again in the last ${oos.weeksLate} weeks (${nums}). The two checks disagree, so read the pattern as unproven: it may belong to the earlier weeks only.`,
    };
  }
  if (!shuffleReal && oos.held) {
    return {
      state: 'conflict-held',
      cautious: true,
      label: 'Could be luck, though it held',
      text: `Held: the hour-by-hour order of the first ${oos.weeksEarly} weeks shows up again in the last ${oos.weeksLate} weeks, more than shuffled weeks give (${nums}). The two checks disagree, since the shuffle test over the whole history cannot rule out luck, so read it as luck until more weeks come in.`,
    };
  }
  return { state: 'neither', cautious: true, label: 'Could be luck, and it did not hold', text: `Did not hold: the hour-by-hour order of the first ${oos.weeksEarly} weeks does not show up again in the last ${oos.weeksLate} weeks (${nums}).` };
}
