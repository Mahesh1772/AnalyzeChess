import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGame, withRatings } from '../js/pgn.js';
import { classify, curveForRating, curvesFor, formatScore, gameAccuracy, winPercent } from '../js/score.js';

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not close to ${b}`);
const label = (before, after, color = 'w', extra = {}) =>
  classify({ before, after, color, legalMoves: 30, ...extra }).label;

test('win chances', () => {
  near(winPercent({ cp: 0 }), 50);
  near(winPercent({ cp: 100 }), 59.1, 0.05);
  near(winPercent({ cp: -100 }), 40.9, 0.05);
  assert.equal(winPercent({ mate: 3 }), winPercent({ mate: 9 }));
  assert.ok(winPercent({ mate: 3 }) > 99);
  assert.ok(winPercent({ mated: 'w' }) < 1);
});

test('the same lead is worth less to weaker players', () => {
  const at = (rating) => winPercent({ cp: 300 }, curveForRating(rating));
  assert.ok(at(800) < at(1200) && at(1200) < at(1800) && at(1800) < at(2400));
  assert.equal(at(100), at(786));
  assert.equal(at(3000), at(2447));
});

test('reads ratings from the PGN', () => {
  const lichess = curvesFor({ Site: 'https://lichess.org/abc', WhiteElo: '1500', BlackElo: '2200' });
  assert.equal(lichess.w, curveForRating(1500));
  assert.equal(lichess.b, curveForRating(2200));
  // Chess.com ratings sit lower than Lichess ones for the same strength.
  assert.ok(curvesFor({ Site: 'Chess.com', WhiteElo: '1000' }).w > curveForRating(1000));
  // One rating stands in for both, and none falls back to a club player.
  const one = curvesFor({ WhiteElo: '1200', BlackElo: '?' });
  assert.equal(one.w, one.b);
  assert.equal(curvesFor({}).w, curveForRating(1500));
});

test('ratings typed in by hand replace the ones in the PGN', () => {
  const game = parseGame('[Site "https://lichess.org/abc"]\n[WhiteElo "2400"]\n[BlackElo "2300"]\n\n1. e4 e5');
  const typed = (ratings) => curvesFor(withRatings(game, ratings).headers);
  assert.equal(typed({ white: 1500, black: 1800, site: 'lichess' }).b, curveForRating(1800));
  // The chosen site wins over the one in the PGN.
  assert.ok(typed({ white: 1000, black: null, site: 'chess.com' }).w > curveForRating(1000));
  assert.equal(typed({ white: null, black: null, site: 'chess.com' }).w, curveForRating(1500));
  assert.equal(game.headers.WhiteElo, '2400', 'the original is left alone');
});

test('labels use the published cutoffs of 2, 5, 10 and 20 points', () => {
  // With this curve, centipawns convert to exact point losses from an even game.
  const curve = 0.004;
  const after = (points) => ({ cp: -Math.log((50 + points) / (50 - points)) / curve });
  const at = (points) => label({ cp: 0 }, after(points), 'w', { curve });
  assert.deepEqual(
    [1.9, 2.1, 4.9, 5.1, 9.9, 10.1, 19.9, 20.1].map(at),
    ['excellent', 'good', 'good', 'inaccuracy', 'inaccuracy', 'mistake', 'mistake', 'blunder'],
  );
  assert.equal(label({ cp: 0 }, { cp: 300 }, 'b'), 'blunder');
  assert.equal(label({ cp: 0 }, { cp: -300 }, 'b'), 'excellent');
  assert.equal(label({ cp: 1200 }, { cp: 1000 }), 'excellent', 'little is lost in a decided game');
});

test('forced mates', () => {
  assert.equal(label({ cp: 0 }, { mate: -2 }), 'blunder');
  assert.equal(label({ cp: -1200 }, { mate: -2 }), 'excellent', 'already lost');
  assert.equal(label({ mate: 2 }, { mate: -1 }), 'blunder');
  assert.equal(label({ mate: 2 }, { mate: 5 }), 'excellent');
  assert.equal(label({ mate: 1 }, { mated: 'b' }), 'best');
  assert.equal(label({ mate: -1 }, { mated: 'w' }, 'b', { isBook: true }), 'best');
});

test('a miss is a chance let go, not damage done', () => {
  assert.equal(label({ cp: 500 }, { cp: 0 }, 'w', { foeLoss: 25 }), 'miss');
  assert.equal(label({ cp: 500 }, { cp: 0 }), 'blunder', 'the opponent had not slipped');
  assert.equal(label({ cp: 500 }, { cp: -300 }, 'w', { foeLoss: 25 }), 'blunder', 'now worse');
  assert.equal(label({ mate: 2 }, { cp: 100 }), 'miss', 'let a mate go');
});

test('best, forced and book', () => {
  assert.equal(label({ cp: 0 }, { cp: -60 }, 'w', { isBest: true }), 'best');
  assert.equal(label({ cp: 0 }, { cp: -400 }, 'w', { legalMoves: 1 }), 'forced');
  assert.equal(label({ cp: 0 }, { cp: -30 }, 'w', { isBook: true }), 'book');
  assert.equal(label({ cp: 0 }, { cp: -400 }, 'w', { isBook: true }), 'blunder');
});

test('great and brilliant', () => {
  const best = { isBest: true, second: { cp: -200 } };
  assert.equal(label({ cp: 100 }, { cp: 100 }, 'w', best), 'great');
  assert.equal(label({ cp: 100 }, { cp: 100 }, 'w', { ...best, obvious: true }), 'best');
  assert.equal(label({ cp: 100 }, { cp: 100 }, 'w', { isBest: true, second: { cp: 60 } }), 'best');
  assert.equal(label({ cp: -500 }, { cp: -500 }, 'w', { isBest: true, second: { cp: -900 } }), 'best', 'still losing');
  assert.equal(label({ cp: 1400 }, { cp: 1400 }, 'w', { isBest: true, second: { cp: 700 } }), 'best', 'winning anyway');
  assert.equal(label({ cp: 100 }, { cp: 100 }, 'w', { ...best, sacrifice: true }), 'brilliant');
  assert.equal(label({ cp: 100 }, { cp: 95 }, 'w', { second: { cp: 100 }, sacrifice: true }), 'brilliant', 'nearly best');
  assert.equal(label({ cp: -200 }, { cp: -200 }, 'w', { ...best, sacrifice: true }), 'best', 'in a bad position');
  assert.equal(label({ cp: 900 }, { cp: 900 }, 'w', { isBest: true, second: { cp: 800 }, sacrifice: true }), 'best');
});

test('accuracy', () => {
  const lost = (...losses) => losses.map((loss) => ({ loss }));
  const colors = ['w', 'b', 'w', 'b'];
  assert.deepEqual(gameAccuracy(lost(0, 0, 0, 0), colors), { w: 100, b: 100 });
  const { w, b } = gameAccuracy(lost(0, 5, 0, 15), colors);
  assert.equal(w, 100);
  near(b, 100 * Math.exp(-0.9));
  assert.deepEqual(gameAccuracy(lost(0), ['b']), { w: null, b: 100 });
  // One disaster can't cost more than the cap.
  assert.equal(gameAccuracy(lost(39), ['w']).w, gameAccuracy(lost(95), ['w']).w);
});

test('score text', () => {
  assert.deepEqual(
    [{ cp: 134 }, { cp: -36 }, { cp: 3 }, { mate: 4 }, { mate: -2 }, { mated: 'b' }].map(formatScore),
    ['+1.3', '-0.4', '0.0', 'M4', '-M2', '1-0'],
  );
});
