// Board facts the labels need: is a piece really being offered, and was the
// move an obvious one?
import { Chess } from '../vendor/chess.js/chess.js';

export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

/** What the side to move wins by capturing on one square, if both sides capture sensibly. */
function exchange(chess, square) {
  const takes = chess.moves({ verbose: true }).filter((m) => m.to === square && m.captured);
  if (!takes.length) return 0;
  const cheapest = takes.reduce((a, b) => (VALUE[b.piece] < VALUE[a.piece] ? b : a));
  chess.move(cheapest);
  const gain = VALUE[cheapest.captured] - Math.max(0, exchange(chess, square));
  chess.undo();
  return gain;
}

/** The most valuable piece (not pawn) the side to move can win outright, or null. */
export function looseTarget(fen) {
  const chess = new Chess(fen);
  let best = null;
  const squares = new Set();
  for (const m of chess.moves({ verbose: true })) {
    if (m.captured && m.captured !== 'p') squares.add(m.to);
  }
  for (const square of squares) {
    const gain = exchange(chess, square);
    if (gain > 0 && (!best || gain > best.gain)) best = { square, gain, piece: chess.get(square).type };
  }
  return best;
}

/**
 * The piece a move offers, or null. Counts only if the opponent could really
 * come out ahead by taking it, after what the move itself won. A knight for two
 * pawns counts; an even trade does not.
 */
export function sacrificeOf(ply) {
  if (ply.promotion) return null;
  const target = looseTarget(ply.fenAfter);
  if (!target) return null;
  return target.gain - (ply.captured ? VALUE[ply.captured] : 0) >= 1 ? target.piece : null;
}

/** Moves nobody gets credit for finding: leaving check, taking back, taking for free, queening. */
export function isObvious(ply, previous) {
  if (ply.promotion === 'q') return true;
  const chess = new Chess(ply.fenBefore);
  if (chess.inCheck()) return true;
  if (!ply.captured) return false;
  if (previous?.captured && previous.to === ply.to) return true;
  return exchange(chess, ply.to) >= 2;
}
