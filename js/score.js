// Turning engine scores into win chances, move labels and accuracy.
//
// Labels use the "expected points" cutoffs chess.com publishes: how much of
// your winning chances a move gave away, where the chances depend on your
// rating as well as the engine score.
// https://support.chess.com/en/articles/8572705
//
// Chess.com does not publish the curve itself, so ours was measured: see CURVES.
//
// Scores are always from White's side:
//   { cp: 35 }     White is better by 0.35 pawns
//   { mate: 3 }    White mates in 3   ({ mate: -3 }: Black mates in 3)
//   { mated: 'b' } Black has been checkmated on the board

import { siteOf } from './pgn.js';

export const LABELS = [
  'brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced',
  'inaccuracy', 'miss', 'mistake', 'blunder',
];
const ERRORS = new Set(['inaccuracy', 'miss', 'mistake', 'blunder']);
export const isError = (label) => ERRORS.has(label);

/** Winning chances lost (0 to 100) at which each label starts. */
export const CUTOFFS = { good: 2, inaccuracy: 5, mistake: 10, blunder: 20 };

// Accuracy: how fast it falls, and the most one move can cost.
const DECAY = 0.09;
const MAX_LOSS = 39;

// A forced mate counts as this many centipawns.
const CEILING = 1500;

// How steeply an advantage turns into points, by Lichess rating. Fitted to the
// results of 71,960 analysed Lichess games from September 2025 (3+0 or slower,
// players within 150 points). Stronger players convert the same lead more often.
const CURVES = [
  [786, 0.00198], [1010, 0.00219], [1205, 0.00245], [1405, 0.00277], [1598, 0.00304],
  [1797, 0.00335], [1991, 0.00343], [2187, 0.0037], [2447, 0.0038],
];
const UNKNOWN_RATING = 1500;
/** Used where no player is involved, such as the evaluation bar. */
export const DEFAULT_CURVE = 0.00368;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function curveForRating(rating) {
  if (rating <= CURVES[0][0]) return CURVES[0][1];
  for (let i = 1; i < CURVES.length; i++) {
    const [r0, k0] = CURVES[i - 1];
    const [r1, k1] = CURVES[i];
    if (rating <= r1) return k0 + ((k1 - k0) * (rating - r0)) / (r1 - r0);
  }
  return CURVES.at(-1)[1];
}

/** Chess.com ratings run about 400 lower than Lichess for newer players, evening out near 2500. */
const toLichess = (rating) => rating + clamp((400 * (2500 - rating)) / 1500, 0, 400);

/** One curve per player, from the ratings in the PGN. */
export function curvesFor(headers) {
  const read = (tag) => {
    const n = Number.parseInt(headers[tag], 10);
    return n >= 100 && n <= 4000 ? n : null;
  };
  const white = read('WhiteElo');
  const black = read('BlackElo');
  const onLichess = (headers.RatingSite ?? siteOf(headers)) === 'lichess';
  const curve = (own, other) => {
    const rating = own ?? other;
    if (rating === null) return curveForRating(UNKNOWN_RATING);
    return curveForRating(onLichess ? rating : toLichess(rating));
  };
  return { w: curve(white, black), b: curve(black, white) };
}

/** Centipawns with mates pinned to the ceiling, White's side. */
export function asCp(score) {
  if (score.mated) return score.mated === 'b' ? CEILING : -CEILING;
  if (score.mate !== undefined) return score.mate > 0 ? CEILING : -CEILING;
  return clamp(score.cp, -CEILING, CEILING);
}

/** White's winning chances, 0 to 100. */
export const winPercent = (score, curve = DEFAULT_CURVE) => 100 / (1 + Math.exp(-curve * asCp(score)));

/** The same number seen by one side. */
export const winFor = (score, color, curve = DEFAULT_CURVE) =>
  color === 'w' ? winPercent(score, curve) : 100 - winPercent(score, curve);

/** Who has a forced mate: 'w', 'b' or null. */
export function mateFor(score) {
  if (score.mated) return score.mated === 'b' ? 'w' : 'b';
  if (score.mate !== undefined) return score.mate > 0 ? 'w' : 'b';
  return null;
}

/** Percentage points of winning chances the move gave away. Never negative. */
export function lossOf(before, after, color, curve = DEFAULT_CURVE) {
  return Math.max(0, winFor(before, color, curve) - winFor(after, color, curve));
}

/**
 * Label for one move. `before` and `after` are the scores around it.
 *   second     score after the runner-up move, if there was one
 *   foeLoss    winning chances the opponent gave away on the move before
 *   obvious    the move answers check, takes back, or takes something for free
 *   sacrifice  the move really offers a piece
 */
export function classify({
  before, after, color, curve = DEFAULT_CURVE, isBest, isBook, legalMoves,
  second = null, foeLoss = 0, obvious = false, sacrifice = false,
}) {
  const loss = lossOf(before, after, color, curve);
  if (after.mated && after.mated !== color) return { label: 'best', loss: 0 };
  // An opening line only counts as book while it holds up.
  if (isBook && loss < CUTOFFS.inaccuracy) return { label: 'book', loss };
  if (legalMoves === 1) return { label: 'forced', loss: 0 };

  const now = winFor(after, color, curve);
  const otherwise = second ? winFor(second, color, curve) : null;
  if ((isBest || loss < CUTOFFS.good) && otherwise !== null) {
    // Neither label applies if any sensible move was winning anyway.
    const mattered = otherwise < 85;
    if (sacrifice && mattered && now >= 50) return { label: 'brilliant', loss: isBest ? 0 : loss };
    const gap = winFor(before, color, curve) - otherwise;
    if (isBest && mattered && !obvious && gap >= CUTOFFS.mistake && now >= 45) return { label: 'great', loss: 0 };
  }
  if (isBest) return { label: 'best', loss: 0 };
  if (loss < CUTOFFS.good) return { label: 'excellent', loss };
  if (loss < CUTOFFS.inaccuracy) return { label: 'good', loss };
  if (loss < CUTOFFS.mistake) return { label: 'inaccuracy', loss };
  // A chance let go, rather than damage done: the opponent had slipped (or mate
  // was there to be found) and the player is no worse than before the slip.
  const chance = foeLoss >= CUTOFFS.mistake || mateFor(before) === color;
  if (chance && now >= 45) return { label: 'miss', loss };
  return { label: loss < CUTOFFS.blunder ? 'mistake' : 'blunder', loss };
}

/**
 * Accuracy, 0 to 100, for each player: 100 for perfect play, falling with the
 * average winning chances lost per move. The rate and the cap were fitted to
 * the accuracy chess.com itself reports for a sample of public reviewed games.
 * On games left out of the fit it lands about 5 points from chess.com's number.
 */
export function gameAccuracy(moves, colors) {
  const total = (color) => {
    const losses = moves.filter((m, i) => m && colors[i] === color).map((m) => Math.min(m.loss, MAX_LOSS));
    if (!losses.length) return null;
    return 100 * Math.exp((-DECAY * losses.reduce((a, b) => a + b, 0)) / losses.length);
  };
  return { w: total('w'), b: total('b') };
}

/** "+1.3", "-0.4", "M5", "-M2", "1-0" */
export function formatScore(score) {
  if (score.mated) return score.mated === 'b' ? '1-0' : '0-1';
  if (score.mate !== undefined) return `${score.mate < 0 ? '-' : ''}M${Math.abs(score.mate)}`;
  const pawns = score.cp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : '-'}${Math.abs(pawns).toFixed(1)}`;
}
