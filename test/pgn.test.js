import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGame, PgnError, siteOf, splitGames, withRatings } from '../js/pgn.js';
import { OPERA } from './helpers.js';

const sans = (pgn) => parseGame(pgn).plies.map((p) => p.san).join(' ');

test('reads a full game', () => {
  const game = parseGame(OPERA);
  assert.equal(game.plies.length, 33);
  assert.equal(game.headers.White, 'Paul Morphy');
  assert.equal(game.ending, 'checkmate');
  assert.equal(game.result, '1-0');
  assert.ok(game.isStandardStart);
  assert.equal(game.plies[22].uci, 'e1c1');
});

test('reads a chess.com export with clocks', () => {
  const game = parseGame(`[Event "Live Chess"]\r\n[Site "Chess.com"]\r\n[White "a"]\r\n[Black "b"]\r\n[Result "0-1"]\r\n[TimeControl "600"]\r\n[Termination "b won by resignation"]\r\n\r\n1. e4 {[%clk 0:09:58.1]} 1... e5 {[%clk 0:09:59]} 2. Nf3 {[%clk 0:09:50]} 2... Nc6 {[%clk 0:09:44.3]} 0-1\r\n`);
  assert.equal(game.plies.map((p) => p.san).join(' '), 'e4 e5 Nf3 Nc6');
  assert.equal(game.result, '0-1');
});

test('reads a Lichess export with evals, glyphs and variations', () => {
  assert.equal(
    sans('1. e4 { [%eval 0.18] [%clk 0:03:00] } 1... f6? { Mistake. e5 was best. } (1... e5 2. Nf3) 2. d4 $1 g5?? 3. Qh5# 1-0'),
    'e4 f6 d4 g5 Qh5#',
  );
});

test('accepts bare moves, zero castling and odd dashes', () => {
  assert.equal(sans('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 Nf6'), 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6');
  assert.equal(parseGame('1. e4 e5 1/2\u20131/2').result, '1/2-1/2');
  assert.equal(parseGame('1. e4 e5 {he said 0-0} 0-1').result, '0-1');
});

test('keeps a custom starting position, including Black to move', () => {
  const game = parseGame('[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 30"]\n\n30... Kd7 31. e4');
  assert.equal(game.isStandardStart, false);
  assert.deepEqual(game.plies.map((p) => [p.color, p.moveNumber, p.san]), [['b', 30, 'Kd7'], ['w', 31, 'e4']]);
});

test('splits several games, and ignores tag-like text in comments', () => {
  assert.equal(splitGames(`${OPERA}\n\n${OPERA}\n\n${OPERA}`).length, 3);
  assert.equal(splitGames('[White "a"]\n\n1. e4 {note\n[White "x"]\nend} e5').length, 1);
  assert.equal(splitGames('  \n ').length, 0);
});

test('detects draws on the board', () => {
  assert.equal(parseGame('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8').ending, 'repetition');
});

test('explains what is wrong with bad input', () => {
  const fails = (text, pattern) =>
    assert.throws(() => parseGame(text), (e) => e instanceof PgnError && pattern.test(e.message), text);
  fails('', /Paste a game/);
  fails('https://www.chess.com/game/live/123', /link/);
  fails('[White "a"]\n[Black "b"]\n', /no moves/);
  fails('1. e4 e5 2. Ke3', /"Ke3" is not legal/);
  fails('hello there', /PGN|not legal/);
  fails('[Variant "Crazyhouse"]\n\n1. e4 e5', /Crazyhouse/);
  fails('[Variant "Chess960"]\n\n1. e4 e5', /standard chess/);
});

test('tells which site a game came from', () => {
  assert.equal(siteOf({ Site: 'https://lichess.org/abcd' }), 'lichess');
  assert.equal(siteOf({ Event: 'Rated Blitz game', Site: 'Chess.com' }), 'chess.com');
  assert.equal(siteOf({}), 'chess.com');
  const game = withRatings(parseGame('1. e4 e5'), { white: 900, black: null, site: 'chess.com' });
  assert.deepEqual([game.headers.WhiteElo, game.headers.BlackElo], ['900', undefined]);
});
