// Uses the real engine, so these take a few seconds.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { parseGame } from '../js/pgn.js';
import { review } from '../js/review.js';
import { explain } from '../js/explain.js';
import { isError } from '../js/score.js';
import { parseInfo, toWhite } from '../js/engine.js';
import { book, nodeEngine, OPERA } from './helpers.js';

let engines = [];
before(async () => {
  engines = await Promise.all([1, 2, 3, 4].map(() => nodeEngine()));
});
after(() => engines.forEach((e) => e.close()));

const run = (pgn, extra) => {
  const game = parseGame(pgn);
  return review({ game, engines, nodes: 60_000, recheck: 240_000, isBook: book.has, ...extra }).then((r) => ({
    ...r,
    game,
    why: (index) => explain({ game, evals: r.evals, moves: r.moves, index }).reasons.join(' '),
  }));
};

test('reads engine output', () => {
  const info = parseInfo('info depth 12 seldepth 18 multipv 2 score cp -31 nodes 9 nps 9 time 1 pv e7e5 g1f3');
  assert.deepEqual([info.depth, info.multipv, info.pv], [12, 2, ['e7e5', 'g1f3']]);
  assert.deepEqual(toWhite(info, 'b'), { cp: 31 });
  assert.equal(parseInfo('info depth 12 score cp 20 lowerbound nodes 1 pv e2e4'), null);
  assert.equal(parseInfo('info depth 0 score mate 0'), null);
});

test('reviews a real game from start to checkmate', async () => {
  const phases = new Set();
  const { game, moves, evals, accuracy, why } = await run(OPERA, { onUpdate: (u) => phases.add(u.phase) });
  assert.deepEqual([...phases], ['scan', 'recheck', 'done']);
  assert.ok(evals.every(Boolean) && moves.every(Boolean));
  assert.equal(book.nameFor(game).name, 'Philidor Defense');
  assert.equal(moves[0].label, 'book');
  assert.ok(isError(moves[17].label), '9... b5 loses');
  assert.ok(isError(moves[19].label), '10... cxb5 loses faster');
  assert.equal(moves[30].label, 'best', '16. Qb8+ is the winning sacrifice');
  assert.equal(moves[32].label, 'best');
  assert.equal(why(32), 'Checkmate.');
  assert.ok(accuracy.w > accuracy.b);
  // Anything called an error was checked at the deeper setting, on both sides.
  moves.forEach((m, i) => {
    if (['inaccuracy', 'mistake', 'blunder'].includes(m.label)) assert.ok(evals[i].deep && evals[i + 1].deep);
  });
});

test('names the reason for a blunder', async () => {
  const mate = await run('1. f3 e5 2. g4 Qh4#');
  assert.equal(mate.moves[2].label, 'blunder');
  assert.match(mate.why(2), /lets Black force checkmate in 1, starting with Qh4#/);

  const missed = await run('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. d3');
  assert.match(missed.why(5), /lets White force checkmate in 1/);
  assert.match(missed.why(6), /White had a forced checkmate in 1, starting with Qxf7#/);

  const queen = await run('1. e4 e5 2. Qh5 Nc6 3. Qxh7 Nf6');
  assert.equal(queen.moves[4].label, 'blunder');
  assert.match(queen.why(4), /White ends up losing a queen/);
});

test('gives the same answer every time', async () => {
  const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2';
  const [a, b] = [await run(pgn), await run(pgn)];
  assert.deepEqual(a.evals.map((e) => e.score), b.evals.map((e) => e.score));
  assert.deepEqual(a.accuracy, b.accuracy);
});

test('handles odd starts, forced moves and drawn endings', async () => {
  const forced = await run('[FEN "r5k1/5ppp/8/8/8/8/5PPP/1R4K1 b - - 0 30"]\n\n30... Ra1 31. Rxa1 h6');
  assert.equal(forced.game.plies[0].color, 'b');
  assert.equal(forced.moves[0].label, 'blunder');
  assert.ok(forced.accuracy.w > forced.accuracy.b);

  const draw = await run('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8');
  assert.deepEqual(draw.evals.at(-1).score, { cp: 0 });
});

test('stops when asked', async () => {
  const stop = new AbortController();
  await assert.rejects(
    run(OPERA, { signal: stop.signal, onUpdate: (u) => u.done === 2 && stop.abort() }),
    { name: 'AbortError' },
  );
});
