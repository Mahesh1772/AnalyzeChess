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
  return review({ game, engines, draft: 15_000, nodes: 60_000, recheck: 240_000, isBook: book.has, ...extra }).then((r) => ({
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
  const updates = [];
  const { game, moves, evals, accuracy, why } = await run(OPERA, {
    onUpdate: (u) => updates.push({ ...u, moves: [...u.moves] }),
  });
  assert.deepEqual([...new Set(updates.map((u) => u.phase))], ['draft', 'scan', 'recheck', 'done']);
  assert.ok(evals.every(Boolean) && moves.every(Boolean));
  assert.equal(book.nameFor(game).name, 'Philidor Defense');
  assert.equal(moves[0].label, 'book');
  assert.ok(isError(moves[17].label), '9... b5 loses');
  assert.equal(moves[18].label, 'brilliant', '10. Nxb5 gives up a knight');
  assert.match(why(18), /sound sacrifice\. Black can win a knight/);
  assert.equal(moves[30].label, 'brilliant', '16. Qb8+ gives up the queen');
  assert.equal(moves[32].label, 'best');
  assert.equal(why(32), 'Checkmate.');
  assert.ok(accuracy.w > accuracy.b);
  // Anything called an error was checked at the deepest setting, on both sides.
  moves.forEach((m, i) => {
    if (isError(m.label)) assert.ok(evals[i].pass === 3 && evals[i + 1].pass === 3);
  });

  // The draft is a complete review, and progress only ever moves forward.
  const drafted = updates.find((u) => u.phase === 'scan');
  assert.ok(drafted.moves.every(Boolean) && drafted.accuracy.w > 0);
  updates.forEach((u, i) => assert.ok(i === 0 || u.progress >= updates[i - 1].progress));
  assert.equal(updates.at(-1).progress, 1);
});

test('names the reason for a blunder', async () => {
  const mate = await run('1. f3 e5 2. g4 Qh4#');
  assert.equal(mate.moves[2].label, 'blunder');
  assert.match(mate.why(2), /lets Black force checkmate in 1, starting with Qh4#/);

  const missed = await run('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. d3');
  assert.match(missed.why(5), /lets White force checkmate in 1/);
  assert.equal(missed.moves[6].label, 'blunder', 'it hangs the queen too');
  assert.match(missed.why(6), /White had a forced checkmate in 1, starting with Qxf7#/);

  const letGo = await run('1. e4 e5 2. Nf3 Qg5 3. Nc3');
  assert.equal(letGo.moves[4].label, 'miss');
  assert.match(letGo.why(4), /misses Nxg5, which wins a queen/);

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
