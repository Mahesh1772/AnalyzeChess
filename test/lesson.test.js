import test from 'node:test';
import assert from 'node:assert/strict';
import { judged } from '../js/lesson.js';
import { parseGame } from '../js/pgn.js';

// White is about to be mated because of g4. The review knew two better moves, d4 and e4.
const game = parseGame('1. f3 e5 2. g4 Qh4# 0-1');
const at = (cp, ...pv) => ({ score: { cp }, best: pv[0], depth: 12, pass: 3, lines: [{ score: { cp }, depth: 12, pv }] });
const evals = [
  at(20, 'e2e4'), at(-60, 'e7e5'),
  { ...at(-70, 'e2e4', 'd7d5'), lines: [{ score: { cp: -70 }, depth: 12, pv: ['e2e4', 'd7d5'] }, { score: { cp: -80 }, depth: 12, pv: ['d2d4', 'e5d4'] }] },
  { score: { mate: -1 }, best: 'd8h4', depth: 12, pass: 3, lines: [{ score: { mate: -1 }, depth: 12, pv: ['d8h4'] }] },
  { score: { mated: 'w' }, best: null, lines: [], depth: 0, pass: 3 },
];
const never = () => assert.fail('the review already knows this one');

test('judges a move by what the review knows, without the engine', async () => {
  const best = await judged({ game, evals }, 2, 'e2e4', { look: never });
  assert.deepEqual([best.label, best.right, best.ply.san], ['best', true, 'e4']);
  assert.deepEqual(best.evals[3].lines[0].pv, ['d7d5'], 'the line goes on after the move');
  assert.equal((await judged({ game, evals }, 2, 'd2d4', { look: never })).right, true, 'any good move counts');
  const again = await judged({ game, evals }, 2, 'g2g4', { look: never });
  assert.deepEqual([again.right, again.evals[3]], [false, evals[3]]);
});

test('asks the engine about any other move', async () => {
  let asked;
  const look = (cp) => async (position) => ((asked = position), { best: 'd7d5', lines: [{ score: { cp }, depth: 14, pv: ['d7d5'] }] });
  assert.equal((await judged({ game, evals }, 2, 'g1h3', { look: look(-90) })).right, true);
  assert.deepEqual([asked.moves, asked.turn], [['f2f3', 'e7e5', 'g1h3'], 'b']);
  assert.equal((await judged({ game, evals }, 2, 'g1h3', { look: look(-500) })).right, false);
});

test('a move that ends the game needs no engine', async () => {
  const mate = await judged({ game, evals }, 3, 'd8h4', { look: never });
  assert.deepEqual([mate.right, mate.evals[4].score], [true, { mated: 'w' }]);
});
