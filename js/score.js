// Turning engine scores into win chances, move labels and accuracy.
//
// The win-chance curve, the 5 / 10 / 15 point cutoffs, the mate rules and the
// accuracy formulas follow Lichess (lila: AccuracyPercent.scala, Advice.scala;
// scalachess: eval.scala).
//
// Scores are always from White's side:
//   { cp: 35 }     White is better by 0.35 pawns
//   { mate: 3 }    White mates in 3   ({ mate: -3 }: Black mates in 3)
//   { mated: 'b' } Black has been checkmated on the board

const CP_CEILING = 1000;

export const LABELS = ['book', 'best', 'excellent', 'good', 'forced', 'inaccuracy', 'mistake', 'blunder'];
export const isError = (label) => label === 'inaccuracy' || label === 'mistake' || label === 'blunder';

const chances = (cp) => 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Centipawns with mates pinned to the ceiling, White's side. */
export function asCp(score) {
  if (score.mated) return score.mated === 'b' ? CP_CEILING : -CP_CEILING;
  if (score.mate !== undefined) return score.mate > 0 ? CP_CEILING : -CP_CEILING;
  return clamp(score.cp, -CP_CEILING, CP_CEILING);
}

/** White's winning chances, 0 to 100. */
export const winPercent = (score) => 50 + 50 * chances(asCp(score));

/** The same number seen by one side. */
export const winFor = (score, color) => (color === 'w' ? winPercent(score) : 100 - winPercent(score));

/** Who has a forced mate: 'w', 'b' or null. */
export function mateFor(score) {
  if (score.mated) return score.mated === 'b' ? 'w' : 'b';
  if (score.mate !== undefined) return score.mate > 0 ? 'w' : 'b';
  return null;
}

const cpFor = (score, color) => (score.cp === undefined ? 0 : color === 'w' ? score.cp : -score.cp);

/** Percentage points of winning chances the move gave away. Never negative. */
export function lossOf(before, after, color) {
  return Math.max(0, winFor(before, color) - winFor(after, color));
}

/** Label for one move. `before` and `after` are the scores around it. */
export function classify({ before, after, color, isBest, isBook, legalMoves }) {
  const loss = lossOf(before, after, color);
  const byLoss = labelFromScores(before, after, color);
  if (after.mated && after.mated !== color) return { label: 'best', loss: 0 };
  // An opening line only counts as book while it holds up.
  if (isBook && !byLoss) return { label: 'book', loss };
  if (legalMoves === 1) return { label: 'forced', loss: 0 };
  if (isBest) return { label: 'best', loss: 0 };
  if (byLoss) return { label: byLoss, loss };
  return { label: loss < 2 ? 'excellent' : 'good', loss };
}

function labelFromScores(before, after, color) {
  const had = mateFor(before);
  const has = mateFor(after);
  const other = color === 'w' ? 'b' : 'w';
  if (!had && has === other) {
    // Walked into a forced mate. Matters less if the game was already lost.
    const cp = cpFor(before, color);
    return cp < -999 ? 'inaccuracy' : cp < -700 ? 'mistake' : 'blunder';
  }
  if (had === color && has !== color) {
    // Let a forced mate slip. Matters less if still completely winning.
    const cp = has ? -Infinity : cpFor(after, color);
    return cp > 999 ? 'inaccuracy' : cp > 700 ? 'mistake' : 'blunder';
  }
  if (had || has) return null;
  const drop = (chances(cpFor(before, color)) - chances(cpFor(after, color))) * 50;
  if (drop >= 15) return 'blunder';
  if (drop >= 10) return 'mistake';
  if (drop >= 5) return 'inaccuracy';
  return null;
}

/** Accuracy of a single move, 0 to 100, from the mover's win chances around it. */
export function moveAccuracy(winBefore, winAfter) {
  if (winAfter >= winBefore) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (winBefore - winAfter)) - 3.166924740191411;
  return clamp(raw + 1, 0, 100);
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
function deviation(xs) {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/**
 * Accuracy for both players over a whole game.
 * `scores` holds every position from the start to the end (moves + 1 entries).
 * Moves in sharp stretches of the game weigh more, as on Lichess.
 */
export function gameAccuracy(scores, firstColor = 'w') {
  const wins = scores.map(winPercent);
  const moves = wins.length - 1;
  if (moves < 1) return { w: null, b: null };
  const size = clamp(Math.floor(moves / 10), 2, 8);
  const windows = [];
  for (let i = 0; i < Math.min(size, wins.length) - 2; i++) windows.push(wins.slice(0, size));
  for (let i = 0; i + size <= wins.length; i++) windows.push(wins.slice(i, i + size));

  const rows = { w: [], b: [] };
  for (let i = 0; i < moves; i++) {
    const color = (i % 2 === 0) === (firstColor === 'w') ? 'w' : 'b';
    const [a, b] = color === 'w' ? [wins[i], wins[i + 1]] : [100 - wins[i], 100 - wins[i + 1]];
    rows[color].push({ acc: moveAccuracy(a, b), weight: clamp(deviation(windows[i]), 0.5, 12) });
  }
  const total = (list) => {
    if (!list.length) return null;
    const weighted =
      list.reduce((s, r) => s + r.acc * r.weight, 0) / list.reduce((s, r) => s + r.weight, 0);
    const harmonic = list.length / list.reduce((s, r) => s + 1 / Math.max(1, r.acc), 0);
    return (weighted + harmonic) / 2;
  };
  return { w: total(rows.w), b: total(rows.b) };
}

/** "+1.3", "-0.4", "M5", "-M2", "1-0" */
export function formatScore(score) {
  if (score.mated) return score.mated === 'b' ? '1-0' : '0-1';
  if (score.mate !== undefined) return `${score.mate < 0 ? '-' : ''}M${Math.abs(score.mate)}`;
  const pawns = score.cp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : '-'}${Math.abs(pawns).toFixed(1)}`;
}
