import test from 'node:test';
import assert from 'node:assert/strict';
import { furthest, judged, spoken, stepFrom, whereText } from '../js/lesson.js';
import { parseGame } from '../js/pgn.js';
import { sentences, speakable } from '../js/voice.js';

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

test('an open question hides the rest of the game', () => {
  assert.equal(furthest({ kind: 'test', i: 20, plies: 60, solved: false }), 20);
  assert.equal(furthest({ kind: 'test', i: 20, plies: 60, solved: true }), 60);
  assert.equal(furthest({ kind: 'teach', i: 20, plies: 60, solved: false }), 60);
});

test('steps through the game, and past a move that was tried', () => {
  assert.deepEqual([stepFrom(5, -1, 9), stepFrom(5, 1, 9)], [4, 6]);
  assert.deepEqual([stepFrom(0, -1, 9), stepFrom(9, 1, 9)], [0, 9], 'stays at the ends');
  assert.deepEqual([stepFrom(5.5, -1, 9), stepFrom(5.5, 1, 9)], [5, 6], 'the question, or what was played');
  assert.equal(stepFrom(5.5, 1, 5), 5.5, 'nothing past an open question');
});

test('says where in the game someone is', () => {
  const step = { kind: 'test', slip: { i: 2, color: 'w' }, game };
  const say = (at, more) => whereText(step, { at, ...more }, 'Ann');
  assert.equal(say(0), 'The start of your game against Ann');
  assert.equal(say(1), 'Your game against Ann, move 1');
  assert.equal(say(2), 'White to play');
  assert.equal(whereText({ ...step, kind: 'teach' }, { at: 3 }, 'Ann'), 'Your game against Ann, move 2');
  assert.equal(say(2.5, { tried: 'e4' }), 'Your move, e4');
  assert.equal(say(2.5, { tried: 'e4', answer: true }), 'The answer, e4');
  assert.equal(say(2.5, { tried: 'e4', line: 'What follows' }), 'Looking at an engine line: what follows');
});

test('has something natural to say at every point', () => {
  const heard = (text) => sentences(speakable(text));
  assert.deepEqual(heard(spoken.mistake({ san: 'Nxe5', label: 'blunder', idea: null, aloud: ['Rook gone.'], habit: 'Look first.' })),
    ['You played knight takes e5, which is a blunder.', 'Rook gone.', 'The habit: Look first.']);
  assert.deepEqual(heard(spoken.question('b')), ['You are Black.', 'What would you play?', 'Make a move on the board.']);
  const good = { san: 'Qb8+', label: 'best', idea: 'It checks.', aloud: [], inGame: 'In the game you played Kf1, a mistake.' };
  assert.deepEqual(heard(spoken.solved(good)),
    ['Yes, that works.', 'queen to b8, check, is the best move.', 'It checks.', 'In the game you played king to f1, a mistake.']);
  assert.equal(heard(spoken.solved({ ...good, answer: true }))[0], 'queen to b8, check, is the best move.');
  assert.equal(spoken.wrong({ san: 'Kf1', label: 'mistake', why: null, rest: 'The strongest answer is Qe2.' }),
    'Kf1 is a mistake. The strongest answer is Qe2.');
  assert.equal(spoken.result({ score: '2 of 4 solved at the first try', habit: 'Look first.' }),
    '2 of 4 solved at the first try. For your next game: Look first.');
});
