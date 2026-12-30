// Runs the whole review in three passes, so there is something to read within
// seconds:
//   draft    a fast look at every position, enough for a provisional review
//   scan     the full search, most eventful moments first
//   recheck  a much deeper search wherever the score moved
import { classify, curvesFor, gameAccuracy, isError, lossOf, winPercent } from './score.js';
import { isObvious, sacrificeOf } from './tactics.js';

/** Engine nodes per position for each pass. */
export const PRESETS = {
  quick: { engine: 'compact', draft: 50_000, nodes: 250_000, recheck: 1_000_000 },
  thorough: { engine: 'compact', draft: 80_000, nodes: 1_000_000, recheck: 4_000_000 },
  maximum: { engine: 'full', draft: 80_000, nodes: 1_500_000, recheck: 6_000_000 },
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

/** Which moves follow known openings, unbroken from the first move. */
function bookMoves(game, isBook) {
  let inBook = game.isStandardStart;
  return game.plies.map((ply) => (inBook = inBook && isBook(ply.fenAfter)));
}

// Labels are worked out again after every position, so anything that depends
// only on the moves themselves is kept. Without this, long games freeze the page.
const boardFacts = new WeakMap();
function factsAbout(ply, previous) {
  let facts = boardFacts.get(ply);
  if (!facts) {
    facts = { offered: sacrificeOf(ply), obvious: isObvious(ply, previous) };
    boardFacts.set(ply, facts);
  }
  return facts;
}

/** Labels for each move whose two positions have been evaluated. */
export function judge(game, evals, isBook = () => false, book = bookMoves(game, isBook)) {
  const curves = curvesFor(game.headers);
  let foeLoss = 0;
  return game.plies.map((ply, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    if (!before || !after) {
      foeLoss = 0;
      return null;
    }
    const curve = curves[ply.color];
    const isBest = before.best === ply.uci;
    const second = before.lines.find((l) => l.pv[0] !== before.best)?.score ?? null;
    // Only strong moves can earn a special label, so only they need the board work.
    const strong = !book[i] && ply.legalMoves > 1 && (isBest || lossOf(before.score, after.score, ply.color, curve) < 2);
    const facts = strong ? factsAbout(ply, game.plies[i - 1]) : null;
    const move = classify({
      before: before.score,
      after: after.score,
      color: ply.color,
      curve,
      isBest,
      isBook: book[i],
      legalMoves: ply.legalMoves,
      second,
      foeLoss,
      obvious: Boolean(facts?.obvious),
      sacrifice: Boolean(facts?.offered),
    });
    foeLoss = move.loss;
    return { ...move, best: before.best, curve, offered: move.label === 'brilliant' ? facts.offered : null };
  });
}

/** An engine's answer, as the review keeps it. */
export function evalFrom(found, pass) {
  // Prefer the line for the move the engine finally settled on.
  const top = found.lines.find((l) => l.pv[0] === found.best) ?? found.lines[0];
  return { score: top.score, best: top.pv[0], lines: found.lines, depth: top.depth, pass };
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

export async function review({ game, engines, draft = 80_000, nodes, recheck, isBook, onUpdate = () => {}, signal }) {
  const positions = positionsOf(game);
  const evals = new Array(positions.length).fill(null);
  const ended = finalScore(game);
  if (ended) evals[positions.length - 1] = { score: ended, best: null, lines: [], depth: 0, pass: 3 };
  const inBook = bookMoves(game, isBook ?? (() => false));
  const colors = game.plies.map((p) => p.color);

  const search = async (engine, i, budget, pass) => {
    signal?.throwIfAborted();
    const { moves, turn } = positions[i];
    const found = await engine.evaluate({ startFen: game.startFen, moves, turn, nodes: budget });
    signal?.throwIfAborted();
    evals[i] = evalFrom(found, pass);
  };
  const shiftAt = (i) => Math.abs(winPercent(evals[i].score) - winPercent(evals[i + 1].score));
  /** Positions on either side of every move that needs the deeper look. */
  const eventful = () => {
    const found = new Set();
    judge(game, evals, isBook, inBook).forEach((move, i) => {
      if (!isError(move.label) && shiftAt(i) < RECHECK_FROM) return;
      for (const k of [i, i + 1]) if (evals[k].pass < 3) found.add(k);
    });
    return [...found];
  };

  const open = positions.map((_, i) => i).filter((i) => !evals[i]);
  let shown = [];
  let accuracy = null;
  let spent = 0;
  let expected = open.length * (draft + nodes) + open.length * 0.4 * recheck;
  let progress = 0;
  const report = (phase, done, total) => {
    // While passes overlap, a move is only relabelled once both of its
    // positions have had the same care. Otherwise labels would flicker.
    const fresh = judge(game, evals, isBook, inBook);
    shown = fresh.map((m, i) => (m && (!shown[i] || evals[i].pass === evals[i + 1].pass || evals[i + 1].pass === 3) ? m : (shown[i] ?? null)));
    if (phase !== 'draft' || done === total) accuracy = gameAccuracy(shown, colors);
    progress = Math.min(0.99, Math.max(progress, spent / expected));
    onUpdate({ phase, done, total, progress, evals, moves: shown, accuracy });
  };
  const pass = async (phase, jobs, budget, level) => {
    let done = 0;
    report(phase, 0, jobs.length);
    await runAll(engines, jobs, async (engine, i) => {
      await search(engine, i, budget, level);
      spent += budget;
      report(phase, ++done, jobs.length);
    });
  };

  await pass('draft', open, draft, 1);

  // Quiet opening moves don't need more than the draft. Everything else does,
  // starting where the score moved most.
  const weight = (i) => Math.max(i > 0 ? shiftAt(i - 1) : 0, i < game.plies.length ? shiftAt(i) : 0);
  const quietBook = (i) => inBook[i] && (i === 0 || inBook[i - 1]) && weight(i) < RECHECK_FROM;
  const scan = open.filter((i) => !quietBook(i)).sort((a, b) => weight(b) - weight(a));
  expected = spent + scan.length * nodes + eventful().length * recheck;
  await pass('scan', scan, nodes, 2);

  // A deeper look can shift a neighbouring move, so repeat until nothing new turns up.
  for (;;) {
    const jobs = eventful();
    if (!jobs.length) break;
    expected = spent + jobs.length * recheck;
    await pass('recheck', jobs, recheck, 3);
  }

  const moves = judge(game, evals, isBook, inBook);
  accuracy = gameAccuracy(moves, colors);
  onUpdate({ phase: 'done', done: 0, total: 0, progress: 1, evals, moves, accuracy });
  return { evals, moves, accuracy };
}
