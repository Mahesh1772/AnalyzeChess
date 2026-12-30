import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js/chess.js';
import { describeChange, explain, materialSwing, playLine } from '../js/explain.js';
import { parseGame } from '../js/pgn.js';
import { judge } from '../js/review.js';

const after = (moves) => {
  const chess = new Chess();
  moves.split(' ').forEach((m) => chess.move(m));
  return chess.fen();
};

test('plays engine lines and stops at anything illegal', () => {
  const line = playLine(new Chess().fen(), ['e2e4', 'e7e5', 'a1a8', 'g1f3']);
  assert.deepEqual(line.map((m) => m.san), ['e4', 'e5']);
  assert.deepEqual(playLine('7k/P7/8/8/8/8/8/K7 w - - 0 1', ['a7a8q']).map((m) => m.san), ['a8=Q+']);
});

test('an even trade is no swing', () => {
  const fen = after('e4 e5 Nf3 Nc6 Bb5 a6');
  const swing = materialSwing(fen, ['b5c6', 'd7c6', 'e1g1'], 'w');
  assert.equal(swing.points, 0);
  assert.deepEqual([swing.lost, swing.won], [{ b: 1 }, { n: 1 }]);
});

test('counts a piece lost for a pawn', () => {
  const fen = after('e4 e5 Nf3 Nc6');
  const swing = materialSwing(fen, ['f3e5', 'c6e5', 'd2d4', 'e5g6'], 'w');
  assert.equal(swing.points, -2);
  assert.deepEqual([swing.lost, swing.won], [{ n: 1 }, { p: 1 }]);
});

test('does not count a capture that can be taken back', () => {
  const fen = after('e4 e5 Nf3 Nc6');
  assert.equal(materialSwing(fen, ['f3e5'], 'w'), null);
});

test('describes how the evaluation moved', () => {
  const change = (a, b) => describeChange({ cp: a }, { cp: b });
  assert.equal(change(34, -26), 'The position stays about equal (+0.3 to -0.3).');
  assert.equal(change(0, -40), 'The position stays about equal (0.0 to -0.4).');
  assert.equal(change(150, 250), "White's advantage grows from +1.5 to +2.5.");
  assert.equal(change(-280, -130), "Black's advantage shrinks from -2.8 to -1.3.");
  assert.equal(change(30, -120), 'The position goes from about equal (+0.3) to clearly better for Black (-1.2).');
  assert.equal(
    describeChange({ cp: 1150 }, { mate: 2 }),
    'The position goes from winning for White (+11.5) to a forced mate for White (M2).',
  );
});

test('what only repeats the label is on screen, not aloud', () => {
  const game = parseGame('1. e4 e5 2. Nf3 Nc6 *');
  const evals = (best) => game.plies.map((p, i) => ({
    score: { cp: 30 }, best: best ?? p.uci, depth: 20, pass: 3,
    lines: [{ score: { cp: 30 }, depth: 20, pv: [best ?? p.uci] }, { score: { cp: 20 }, depth: 20, pv: [i % 2 ? 'a7a6' : 'a2a3'] }],
  })).concat({ score: { cp: 30 }, best: 'f1b5', depth: 20, pass: 3, lines: [{ score: { cp: 30 }, depth: 20, pv: ['f1b5'] }] });
  const about = (index, found, isBook) => {
    const moves = judge(game, found, isBook);
    return { label: moves[index].label, ...explain({ game, evals: found, moves, index }) };
  };
  const best = about(2, evals());
  assert.deepEqual([best.label, best.reasons, best.aloud], ['best', ["The engine's first choice."], []]);
  const excellent = about(2, evals('b1c3'));
  assert.equal(excellent.label, 'excellent');
  assert.deepEqual([excellent.reasons, excellent.aloud], [["Practically as good as the engine's first choice, Nc3."], []]);
  const book = about(2, evals(), () => true);
  assert.deepEqual([book.label, book.reasons, book.aloud], ['book', ['A known opening move.'], []]);
  const slightlyWorse = evals('b1c3');
  slightlyWorse[2].score = slightlyWorse[2].lines[0].score = { cp: 75 };
  const good = about(2, slightlyWorse);
  assert.equal(good.label, 'good');
  assert.deepEqual([good.reasons.join(' '), good.aloud], ['A reasonable move. Nc3 was a little stronger.', ['Nc3 was a little stronger.']]);
});

test('a forced move is only called forced once aloud', () => {
  const game = parseGame('[SetUp "1"]\n[FEN "7k/8/8/8/8/8/6q1/7K w - - 0 1"]\n\n1. Kxg2 *');
  const evals = [0, 1].map((i) => ({ score: { cp: 0 }, best: i ? 'h8g8' : 'h1g2', depth: 9, pass: 3, lines: [{ score: { cp: 0 }, depth: 9, pv: [i ? 'h8g8' : 'h1g2'] }] }));
  const { reasons, aloud } = explain({ game, evals, moves: judge(game, evals), index: 0 });
  assert.deepEqual([reasons, aloud], [['The only legal move.'], []]);
});
