// Trying out moves that were not played: the board rules for it, and an engine
// that looks at whatever position is on the board.
import { Chess } from '../vendor/chess.js/chess.js';
import { plyFrom } from './pgn.js';
import { evalFrom } from './review.js';

const asMove = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

/**
 * The game with other moves from some point on. It has the same shape as a
 * parsed game, so labels and explanations work on it as they are.
 * `from` is how many of its moves are still the real game's.
 */
export function branchOf(game, ucis) {
  let from = 0;
  while (from < ucis.length && game.plies[from]?.uci === ucis[from]) from++;
  const plies = game.plies.slice(0, from);
  const chess = new Chess(plies.at(-1)?.fenAfter ?? game.startFen);
  for (const uci of ucis.slice(from)) plies.push(plyFrom(chess.move(asMove(uci)), plies.length));
  return { headers: game.headers, startFen: game.startFen, isStandardStart: game.isStandardStart, plies, from };
}

/** Where each piece can go, the way the board wants it. */
export function destsOf(fen) {
  const dests = new Map();
  for (const { from, to } of new Chess(fen).moves({ verbose: true })) {
    const found = dests.get(from);
    if (!found) dests.set(from, [to]);
    else if (!found.includes(to)) found.push(to); // A promotion is four moves to one square.
  }
  return dests;
}

export const isPromotion = (fen, from, to) =>
  new Chess(fen).moves({ verbose: true }).some((m) => m.from === from && m.to === to && m.promotion);

/** The evaluation of a position where play is over, or null. The engine has nothing to say about those. */
export function endOf(fen) {
  const chess = new Chess(fen);
  const score = chess.isCheckmate() ? { mated: chess.turn() }
    : chess.isStalemate() || chess.isInsufficientMaterial() ? { cp: 0 } : null;
  return score && { score, best: null, lines: [], depth: 0, pass: 3 };
}

const FULL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const countOf = (fen) => {
  const count = {};
  for (const ch of fen.split(' ')[0]) count[ch] = (count[ch] ?? 0) + 1;
  return count;
};

/** The pieces each side has taken since `startFen`, most valuable first, and how many points it is ahead. */
export function takenBy(startFen, fen) {
  const [start, now] = [countOf(startFen), countOf(fen)];
  const letter = (type, color) => (color === 'w' ? type.toUpperCase() : type);
  const points = (color) => Object.keys(FULL).reduce((sum, t) => sum + FULL[t] * (now[letter(t, color)] ?? 0), 0);
  const missing = (type, color) => (start[letter(type, color)] ?? 0) - (now[letter(type, color)] ?? 0);
  const side = (color, foe) => {
    // A pawn that became a queen is gone from the board, but nobody took it.
    const promoted = ['q', 'r', 'b', 'n'].reduce((sum, t) => sum + Math.max(0, -missing(t, foe)), 0);
    return {
      pieces: ['q', 'r', 'b', 'n', 'p'].flatMap((t) =>
        Array(Math.max(0, missing(t, foe) - (t === 'p' ? promoted : 0))).fill(t)),
      lead: Math.max(0, points(color) - points(foe)),
    };
  };
  return { w: side('w', 'b'), b: side('b', 'w') };
}

// A first answer comes in a blink, then it sharpens for as long as someone is looking.
const STEPS = [100_000, 500_000, 2_000_000];

/**
 * Looks at positions on request, nearest first, a little deeper each round.
 *   start()    gives an engine when there is something to look at
 *   drop()     throws that engine away: a search can't be interrupted, and a
 *              new engine is ready long before a deep search would be over
 *   onFound()  something new is known
 */
export function explorer({ start, drop, onFound, steps = STEPS }) {
  const known = new Map();
  let wanted = [];
  let working = false;
  let current = null; // the search in hand
  let closed = false;
  let failed = false;
  const keyOf = (moves) => moves.join(' ');
  const passOf = (position) => known.get(keyOf(position.moves))?.pass ?? 0;

  function next() {
    for (let step = 1; step <= steps.length; step++) {
      const position = wanted.find((p) => passOf(p) < step);
      if (position) return { position, step };
    }
    return null;
  }

  async function work() {
    if (working || closed) return;
    working = true;
    try {
      for (let job = next(); job && !closed; job = next()) {
        const engine = await start();
        if (closed) return;
        const { startFen, moves, turn } = job.position;
        current = job;
        let found;
        try {
          found = await engine.evaluate({ startFen, moves, turn, nodes: steps[job.step - 1], keep: true });
        } catch (err) {
          if (job.dropped) continue;
          throw err;
        } finally {
          current = null;
        }
        if (closed) return;
        known.set(keyOf(moves), evalFrom(found, job.step));
        onFound();
      }
    } catch (err) {
      if (closed) return;
      console.error(err);
      failed = true;
      onFound();
    } finally {
      working = false;
    }
  }

  return {
    /** @param positions { startFen, moves, turn }[], the most wanted first. Replaces the earlier request. */
    look(positions) {
      wanted = positions;
      if (current?.step > 1 && !current.dropped && !positions.some((p) => keyOf(p.moves) === keyOf(current.position.moves))) {
        current.dropped = true;
        drop();
      }
      if (!failed) work();
    },
    get: (moves) => known.get(keyOf(moves)) ?? null,
    /** Has this position had its longest look? */
    settled: (moves) => (known.get(keyOf(moves))?.pass ?? 0) >= steps.length,
    get failed() {
      return failed;
    },
    close() {
      closed = true;
      wanted = [];
    },
  };
}
