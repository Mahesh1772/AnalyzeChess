import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGame } from '../js/pgn.js';
import { judge } from '../js/review.js';
import { branchOf, destsOf, endOf, explorer, isPromotion, takenBy } from '../js/explore.js';
import { OPERA } from './helpers.js';

const opera = parseGame(OPERA);
const START = opera.startFen;
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test('branches off the game where the moves differ', () => {
  const branch = branchOf(opera, ['e2e4', 'e7e5', 'f1c4', 'g8f6']);
  assert.equal(branch.from, 2);
  assert.deepEqual(branch.plies.map((p) => p.san), ['e4', 'e5', 'Bc4', 'Nf6']);
  assert.equal(branch.plies[0], opera.plies[0], 'the shared moves are the same objects');
  assert.deepEqual(branch.plies.map((p) => p.index), [0, 1, 2, 3]);
  assert.equal(branch.plies[2].fenBefore, opera.plies[1].fenAfter);
  assert.equal(opera.plies.length, 33, 'the real game is left alone');
  assert.equal(branchOf(opera, ['d2d4']).from, 0);
  assert.throws(() => branchOf(opera, ['e2e5']));
});

test('a branch can be labelled like a game', () => {
  const branch = branchOf(opera, ['e2e4', 'e7e5', 'd1h5', 'e8e7', 'h5e5']);
  const score = (cp, best) => ({ score: { cp }, best, lines: [{ score: { cp }, pv: [best] }] });
  const evals = [null, null, null, score(-20, 'b8c6'), score(900, 'h5e5'), { score: { mated: 'b' }, best: null, lines: [] }];
  assert.deepEqual(judge(branch, evals).map((m) => m?.label), [undefined, undefined, undefined, 'blunder', 'best']);
});

test('knows where pieces can go', () => {
  const dests = destsOf(START);
  assert.deepEqual(dests.get('g1').sort(), ['f3', 'h3']);
  assert.equal(dests.has('a1'), false);
  const promoting = '7k/P7/8/8/8/8/8/K7 w - - 0 1';
  assert.deepEqual(destsOf(promoting).get('a7'), ['a8']);
  assert.ok(isPromotion(promoting, 'a7', 'a8'));
  assert.ok(!isPromotion(START, 'e2', 'e4'));
});

test('recognises positions where play is over', () => {
  assert.deepEqual(endOf(opera.plies.at(-1).fenAfter).score, { mated: 'b' });
  assert.deepEqual(endOf('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').score, { cp: 0 }, 'stalemate');
  assert.deepEqual(endOf('7k/8/6K1/8/8/8/8/8 b - - 0 1').score, { cp: 0 }, 'bare kings');
  assert.equal(endOf(START), null);
});

test('counts what has been taken', () => {
  assert.deepEqual(takenBy(START, START), { w: { pieces: [], lead: 0 }, b: { pieces: [], lead: 0 } });
  // After 5... dxe5 a bishop went for a knight and a pawn for a pawn.
  const even = takenBy(START, opera.plies[9].fenAfter);
  assert.deepEqual(even, { w: { pieces: ['b', 'p'], lead: 0 }, b: { pieces: ['n', 'p'], lead: 0 } });
  const promoted = takenBy('7k/P7/8/8/8/8/8/K7 w - - 0 1', 'Q6k/8/8/8/8/8/8/K7 b - - 0 1');
  assert.equal(promoted.w.lead, 9);
  assert.deepEqual([promoted.w.pieces, promoted.b.pieces], [[], []], 'nobody took the pawn that promoted');
});

/** An engine that answers when told to, so the order of work can be watched. */
function slowEngine() {
  const asked = [];
  return {
    asked,
    evaluate: ({ moves, nodes }) => new Promise((resolve, reject) => {
      asked.push({ moves: moves.join(' '), nodes, reject,
        answer: () => resolve({ best: 'e2e4', lines: [{ score: { cp: nodes }, depth: 1, pv: ['e2e4'] }] }) });
    }),
  };
}
const position = (...moves) => ({ startFen: START, moves, turn: 'w' });

test('looks at the nearest position first, then deeper', async () => {
  const engine = slowEngine();
  let started = 0;
  let news = 0;
  const explore = explorer({ start: async () => (started++, engine), onFound: () => news++, steps: [1, 2] });
  await settle();
  assert.equal(engine.asked.length, 0, 'nothing runs until asked');
  explore.look([position('a'), position('b')]);
  for (let i = 0; i < 4; i++) {
    await settle();
    engine.asked.at(-1).answer();
  }
  await settle();
  assert.deepEqual(engine.asked.map((a) => a.moves + a.nodes), ['a1', 'b1', 'a2', 'b2']);
  assert.equal(news, 4);
  assert.equal(explore.get(['a']).score.cp, 2);
  assert.ok(explore.settled(['a']));
  assert.equal(explore.get(['c']), null);
});

test('turns to a new position after the search in hand', async () => {
  const engine = slowEngine();
  const explore = explorer({ start: async () => engine, onFound() {}, steps: [1, 2] });
  explore.look([position('a')]);
  await settle();
  explore.look([position('b')]);
  await settle();
  assert.equal(engine.asked.length, 1, 'one search at a time');
  engine.asked[0].answer();
  await settle();
  assert.equal(engine.asked[1].moves, 'b');
  explore.close();
  engine.asked[1].answer();
  await settle();
  assert.equal(explore.get(['b']), null, 'nothing is kept after closing');
});

test('drops a deep search nobody is waiting for any more', async () => {
  const engines = [slowEngine(), slowEngine()];
  let started = 0;
  let engine = null;
  const drop = () => {
    engine.asked.at(-1).reject(new Error('closed'));
    engine = null;
  };
  const explore = explorer({ start: async () => (engine ??= engines[started++]), drop, onFound() {}, steps: [1, 2] });
  explore.look([position('a')]);
  await settle();
  engine.asked[0].answer();
  await settle();
  explore.look([position('a'), position('b')]);
  assert.equal(started, 1, 'still wanted, so it carries on');
  explore.look([position('b')]);
  await settle();
  assert.equal(started, 2);
  assert.deepEqual(engines[1].asked.map((a) => a.moves + a.nodes), ['b1']);
  assert.ok(!explore.failed);
  assert.equal(explore.get(['a']).score.cp, 1, 'what was known is kept');
});

test('says so when the engine fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  let news = 0;
  const explore = explorer({ start: async () => { throw new Error('no engine'); }, onFound: () => news++ });
  explore.look([position('a')]);
  await settle();
  assert.ok(explore.failed);
  assert.equal(news, 1);
});
