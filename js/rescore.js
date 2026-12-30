// Reviewing a game again with a deeper setting: which settings are left, and
// how the evaluations of both reviews go together while the new one is made.
import { DEPTH } from './history.js';
import { judge, PRESETS } from './review.js';
import { gameAccuracy } from './score.js';

/** The settings that look deeper than a review that went as far as `depth`, lightest first. */
export const deeperThan = (depth) => Object.keys(PRESETS).filter((name) => DEPTH[name] > depth);

/**
 * The review on the screen with whatever the new one knows better by now. `before` is the earlier
 * review, `evals` what the new one has found so far.
 */
export function merged(game, before, evals, isBook) {
  const isBetter = (now, was) => {
    // The first pass is quicker than anything a finished review was made with.
    if (!now?.lines.length || now.pass < 2) return false;
    // One that was finished early may have been meant to go deeper than this one will.
    return before.status !== 'stopped' || was.pass < 2 || now.depth >= was.depth;
  };
  const mixed = before.evals.map((was, i) => (isBetter(evals[i], was) ? evals[i] : was));
  if (mixed.every((e, i) => e === before.evals[i])) return { evals: before.evals, moves: before.moves, accuracy: before.accuracy };
  const moves = judge(game, mixed, isBook);
  return { evals: mixed, moves, accuracy: gameAccuracy(moves, game.plies.map((p) => p.color)) };
}
