import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGame } from '../js/pgn.js';
import { isObvious, looseTarget, sacrificeOf } from '../js/tactics.js';
import { OPERA } from './helpers.js';

const opera = parseGame(OPERA).plies;
const move = (number, color) => opera.find((p) => p.moveNumber === number && p.color === color);
const last = (pgn) => parseGame(pgn).plies.at(-1);

test('finds real sacrifices in the Opera Game', () => {
  assert.equal(sacrificeOf(move(10, 'w')), 'n', '10. Nxb5 gives a knight for a pawn');
  assert.equal(sacrificeOf(move(16, 'w')), 'q', '16. Qb8+ gives the queen');
  assert.equal(sacrificeOf(move(13, 'w')), 'r', '13. Rxd7 gives a rook for a knight');
  assert.equal(sacrificeOf(move(5, 'w')), null, '5. Qxf3 takes back');
});

test('a defended piece is not on offer', () => {
  assert.equal(sacrificeOf(last('1. e4 e5 2. Nf3 Nc6 3. Bb5')), null);
  assert.equal(sacrificeOf(last('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6')), null, 'an even trade');
  assert.equal(looseTarget(last('1. e4 e5 2. Nf3 Nc6 3. Nxe5').fenAfter).piece, 'n');
});

test('spots obvious moves', () => {
  assert.ok(isObvious(move(5, 'w'), move(4, 'b')), 'taking back');
  assert.ok(isObvious(last('1. e4 e5 2. Qh5 Nc6 3. Qxh7 Rxh7')), 'taking a free queen');
  assert.ok(isObvious(last('1. e4 e5 2. Nf3 d6 3. Bb5+ c6')), 'leaving check');
  assert.ok(!isObvious(move(10, 'w'), move(9, 'b')));
});
