// Runs the whole review: every position once, then a deeper second look
// wherever the score moved.
import { classify, gameAccuracy, isError, winPercent } from './score.js';

export const PRESETS = {
  quick: { engine: 'compact', nodes: 250_000, recheck: 1_000_000 },
  thorough: { engine: 'compact', nodes: 1_000_000, recheck: 4_000_000 },
  maximum: { engine: 'full', nodes: 1_500_000, recheck: 6_000_000 },
};

// Win chances that shift this much across a move get a deeper look, in either
// direction. A drop may be an error. A rise means the first look was too shallow,
// since nobody can improve on best play, and may hide an error one move earlier.
const RECHECK_FROM = 3;

/** Positions 0..n. Position i is the board before move i. */
export function positionsOf(game) {
  const ucis = game.plies.map((p) => p.uci);
  const last = game.plies.at(-1);
  const positions = game.plies.map((p, i) => ({ fen: p.fenBefore, turn: p.color, moves: ucis.slice(0, i) }));
  positions.push({ fen: last.fenAfter, turn: last.color === 'w' ? 'b' : 'w', moves: ucis });
  return positions;
}

/** Score of a finished position. No search needed. */
function finalScore(game) {
  if (!game.ending) return null;
  const loser = game.plies.at(-1).color === 'w' ? 'b' : 'w';
  return game.ending === 'checkmate' ? { mated: loser } : { cp: 0 };
}

/** Labels for each move whose two positions have been evaluated. */
export function judge(game, evals, isBook = () => false) {
  let inBook = game.isStandardStart;
  return game.plies.map((ply, i) => {
    inBook = inBook && isBook(ply.fenAfter);
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) return null;
    return {
      ...classify({
        before: before.score,
        after: after.score,
        color: ply.color,
        isBest: before.best === ply.uci,
        isBook: inBook,
        legalMoves: ply.legalMoves,
      }),
      best: before.best,
    };
  });
}

/** Hand out jobs to the engines until none are left. */
async function runAll(engines, jobs, work) {
  let next = 0;
  await Promise.all(
    engines.map(async (engine) => {
      while (next < jobs.length) await work(engine, jobs[next++]);
    }),
  );
}

export async function review({ game, engines, nodes, recheck, isBook, onUpdate = () => {}, signal }) {
  const positions = positionsOf(game);
  const evals = new Array(positions.length).fill(null);
  const ended = finalScore(game);
  if (ended) evals[positions.length - 1] = { score: ended, best: null, lines: [], depth: 0, deep: true };

  const search = async (engine, i, budget, deep) => {
    signal?.throwIfAborted();
    const { moves, turn } = positions[i];
    const found = await engine.evaluate({ startFen: game.startFen, moves, turn, nodes: budget });
    signal?.throwIfAborted();
    // Prefer the line for the move the engine finally settled on.
    const top = found.lines.find((l) => l.pv[0] === found.best) ?? found.lines[0];
    evals[i] = { score: top.score, best: top.pv[0], lines: found.lines, depth: top.depth, deep };
  };

  const pending = positions.map((_, i) => i).filter((i) => !evals[i]);
  let done = 0;
  const report = (phase, total) =>
    onUpdate({ phase, done, total, evals, moves: judge(game, evals, isBook) });
  report('scan', pending.length);
  await runAll(engines, pending, async (engine, i) => {
    await search(engine, i, nodes, false);
    done++;
    report('scan', pending.length);
  });

  // A deeper look can shift a neighbouring move, so repeat until nothing new turns up.
  done = 0;
  let total = 0;
  for (;;) {
    const jobs = new Set();
    judge(game, evals, isBook).forEach((move, i) => {
      const shift = Math.abs(winPercent(evals[i].score) - winPercent(evals[i + 1].score));
      if (!isError(move.label) && shift < RECHECK_FROM) return;
      for (const k of [i, i + 1]) if (!evals[k].deep) jobs.add(k);
    });
    if (!jobs.size) break;
    total += jobs.size;
    report('recheck', total);
    await runAll(engines, [...jobs], async (engine, i) => {
      await search(engine, i, recheck, true);
      done++;
      report('recheck', total);
    });
  }

  const moves = judge(game, evals, isBook);
  const accuracy = gameAccuracy(evals.map((e) => e.score), game.plies[0].color);
  onUpdate({ phase: 'done', done: total, total, evals, moves, accuracy });
  return { evals, moves, accuracy };
}
