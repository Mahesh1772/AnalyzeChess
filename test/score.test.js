import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, formatScore, gameAccuracy, moveAccuracy, winPercent } from '../js/score.js';

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not close to ${b}`);
const label = (before, after, color = 'w', extra = {}) =>
  classify({ before, after, color, legalMoves: 30, ...extra }).label;

test('win chances', () => {
  near(winPercent({ cp: 0 }), 50);
  near(winPercent({ cp: 100 }), 59.1, 0.05);
  near(winPercent({ cp: -100 }), 40.9, 0.05);
  assert.equal(winPercent({ mate: 3 }), winPercent({ cp: 1000 }));
  assert.equal(winPercent({ mated: 'w' }), winPercent({ cp: -5000 }));
});

test('labels follow the drop in win chances, for both sides', () => {
  assert.equal(label({ cp: 0 }, { cp: -10 }), 'excellent');
  assert.equal(label({ cp: 0 }, { cp: -40 }), 'good');
  assert.equal(label({ cp: 0 }, { cp: -60 }), 'inaccuracy');
  assert.equal(label({ cp: 0 }, { cp: -120 }), 'mistake');
  assert.equal(label({ cp: 0 }, { cp: -200 }), 'blunder');
  assert.equal(label({ cp: 0 }, { cp: 200 }, 'b'), 'blunder');
  assert.equal(label({ cp: 0 }, { cp: -200 }, 'b'), 'excellent');
});

test('the same centipawns matter less in a decided game', () => {
  assert.equal(label({ cp: 1200 }, { cp: 1000 }), 'excellent');
});

test('forced mates', () => {
  assert.equal(label({ cp: 0 }, { mate: -2 }), 'blunder');
  assert.equal(label({ cp: -800 }, { mate: -2 }), 'mistake');
  assert.equal(label({ cp: -1200 }, { mate: -2 }), 'inaccuracy');
  assert.equal(label({ mate: 2 }, { cp: 100 }), 'blunder');
  assert.equal(label({ mate: 2 }, { cp: 1500 }), 'inaccuracy');
  assert.equal(label({ mate: 2 }, { mate: -1 }), 'blunder');
  assert.equal(label({ mate: 2 }, { mate: 5 }), 'excellent');
  assert.equal(label({ mate: 1 }, { mated: 'b' }), 'best');
  assert.equal(label({ mate: -1 }, { mated: 'w' }, 'b', { isBook: true }), 'best');
});

test('best, forced and book', () => {
  assert.equal(label({ cp: 0 }, { cp: -60 }, 'w', { isBest: true }), 'best');
  assert.equal(label({ cp: 0 }, { cp: -400 }, 'w', { legalMoves: 1 }), 'forced');
  assert.equal(label({ cp: 0 }, { cp: -30 }, 'w', { isBook: true }), 'book');
  assert.equal(label({ cp: 0 }, { cp: -300 }, 'w', { isBook: true }), 'blunder');
});

test('accuracy', () => {
  assert.equal(moveAccuracy(50, 60), 100);
  near(moveAccuracy(50, 50), 100);
  near(moveAccuracy(60, 50), 64.57, 0.1);
  const even = gameAccuracy(Array.from({ length: 21 }, () => ({ cp: 20 })));
  assert.deepEqual(even, { w: 100, b: 100 });
  const oneSided = gameAccuracy([0, 0, 0, 0, 500, 500, 500].map((cp) => ({ cp })));
  assert.equal(oneSided.w, 100);
  assert.ok(oneSided.b < 60);
  // The same game with Black moving first swaps who is to blame.
  assert.ok(gameAccuracy([0, 0, 0, 0, -500, -500, -500].map((cp) => ({ cp })), 'b').b === 100);
  assert.deepEqual(gameAccuracy([{ cp: 0 }]), { w: null, b: null });
  const one = gameAccuracy([{ cp: 0 }, { cp: 0 }]);
  assert.equal(one.w, 100);
  assert.equal(one.b, null);
});

test('score text', () => {
  assert.deepEqual(
    [{ cp: 134 }, { cp: -36 }, { cp: 3 }, { mate: 4 }, { mate: -2 }, { mated: 'b' }].map(formatScore),
    ['+1.3', '-0.4', '0.0', 'M4', '-M2', '1-0'],
  );
});
