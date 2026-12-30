import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js/chess.js';
import { explain } from '../js/explain.js';
import { ideaOf } from '../js/ideas.js';
import { parseGame } from '../js/pgn.js';

/** A one-move game in the shape the page uses for moves tried on the board. */
function setup(fen, san, { line = '', best = null, label = 'best', before = { cp: 0 }, after = { cp: 0 }, last = null } = {}) {
  const chess = new Chess(fen);
  const plies = [];
  for (const move of [last, san].filter(Boolean)) {
    const legalMoves = chess.moves().length;
    const m = chess.move(move);
    plies.push({
      index: plies.length, san: m.san, uci: m.lan, from: m.from, to: m.to, captured: m.captured, promotion: m.promotion,
      color: m.color, moveNumber: Number(m.before.split(' ')[5]), fenBefore: m.before, fenAfter: m.after, legalMoves,
    });
  }
  const ply = plies.at(-1);
  const lans = (start, sans) => {
    const board = new Chess(start);
    return sans.split(' ').filter(Boolean).map((s) => board.move(s).lan);
  };
  const reply = lans(ply.fenAfter, line);
  const top = best ? lans(ply.fenBefore, best) : [ply.uci, ...reply];
  const evals = [
    { score: before, best: top[0], lines: [{ score: before, pv: top }] },
    { score: after, best: reply[0] ?? null, lines: reply.length ? [{ score: after, pv: reply }] : [] },
  ];
  if (last) evals.unshift(null);
  const moves = plies.map(() => null);
  moves[moves.length - 1] = { label, loss: 0, curve: 0.00368, best: top[0], offered: null };
  return { game: { plies }, evals, moves, index: plies.length - 1 };
}
const idea = (...args) => ideaOf(setup(...args));

test('forks, once the line shows them working', () => {
  const fen = 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 40';
  assert.equal(idea(fen, 'Nc7+', { line: 'Kd7 Nxa8' }), 'Forks the king on e8 and the rook on a8.');
  assert.equal(idea(fen, 'Nc7+'), 'Gives check with the knight and attacks the rook on a8.', 'no line to prove it');
  assert.equal(
    idea('4k3/8/8/8/3n4/8/8/R3K3 b - - 0 40', 'Nc2+', { line: 'Kd2 Nxa1' }),
    'Forks the king on e1 and the rook on a1.', 'the same for Black',
  );
  assert.equal(
    idea('4k3/8/2n1n3/8/3P4/8/8/4K3 w - - 0 40', 'd5', { line: 'Kd7 dxe6+' }),
    'Forks the knight on e6 and the knight on c6.', 'by a pawn',
  );
});

test('no fork when the piece can be taken or is pinned to its king', () => {
  const guarded = idea('r3k3/3q4/8/3N4/8/8/8/4K3 w - - 0 40', 'Nc7+', { line: 'Qxc7' });
  assert.doesNotMatch(guarded, /[Ff]ork|attacks/, 'the queen just takes the knight');
  // The rook shields its own king on the e-file, so it could never take the knight on a4.
  assert.equal(idea('k3r3/8/8/8/n7/3P4/4R3/4K3 w - - 0 40', 'Re4', { line: 'Rxe4+' }), null);
});

test('pins and skewers', () => {
  assert.equal(
    idea('3qk3/8/5n2/8/8/8/8/2B1K3 w - - 0 40', 'Bg5'),
    'Pins the knight on f6 to the queen on d8.',
  );
  assert.equal(
    idea('3qk3/8/5n2/6B1/8/8/8/4K3 w - - 0 40', 'Bh4'),
    'Keeps the knight on f6 pinned to the queen on d8.',
  );
  assert.equal(
    idea('4k3/8/2n5/8/8/8/8/4KB2 w - - 0 40', 'Bb5'),
    'Pins the knight on c6 to the king on e8.',
  );
  assert.doesNotMatch(
    idea('4k3/3p4/2n5/8/8/8/8/4KB2 w - - 0 40', 'Bb5') ?? '', /[Pp]ins/, 'a pawn stands between them',
  );
  assert.doesNotMatch(
    idea('3qk3/8/5n1p/8/8/8/8/2B1K3 w - - 0 40', 'Bg5', { line: 'hxg5' }) ?? '', /[Pp]ins/, 'the bishop can be taken',
  );
  assert.equal(
    idea('8/8/8/4k2r/8/8/8/R3K3 w - - 0 40', 'Ra5+', { line: 'Kf4 Rxh5' }),
    'Skewers the king on e5 and the rook on h5 behind it.',
  );
});

test('uncovered attacks and double checks', () => {
  assert.equal(
    idea('4k3/8/8/8/4N3/8/8/K3R3 w - - 0 40', 'Nd6+'),
    'Gives a double check with the rook on e1 and the knight on d6.',
  );
  assert.match(idea('4k3/8/8/8/4N3/8/8/K3R3 w - - 0 40', 'Ng3+'), /^Uncovers a check from the rook on e1\.$/);
  assert.equal(
    idea('3q1k2/8/8/8/3N4/8/8/2KR4 w - - 0 40', 'Nb3'),
    'Uncovers an attack on the queen on d8 by the rook on d1.',
  );
  assert.doesNotMatch(
    idea('3q1k2/8/3p4/8/3N4/8/8/2KR4 w - - 0 40', 'Nb3') ?? '', /queen/, 'a pawn still blocks the file',
  );
});

test('captures', () => {
  assert.equal(
    idea('4k3/8/8/4n3/8/5N2/8/4K3 w - - 0 40', 'Nxe5', { line: 'Ke7' }), 'Wins the undefended knight on e5.',
  );
  assert.equal(
    idea('4k3/8/3p4/4n3/8/5N2/8/4K3 w - - 0 40', 'Nxe5', { line: 'dxe5' }), 'Trades knights.',
  );
  assert.equal(
    idea('6k1/5pp1/1b5r/8/8/8/3B1PP1/6K1 w - - 0 40', 'Bxh6', { line: 'gxh6' }), 'Wins a rook for a bishop.',
  );
  assert.equal(
    idea('4k3/3p4/2n5/1B6/8/8/8/4K3 w - - 0 40', 'Bxc6', { line: 'dxc6' }), 'Trades the bishop for the knight on c6.',
  );
  assert.equal(
    idea('4k3/3p4/2n5/1B6/8/8/8/4K3 w - - 0 40', 'dxc6', { last: 'Bxc6', line: 'Kd2' }),
    'Takes back on c6, trading a knight for a bishop.',
  );
  assert.match(
    idea('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 40', 'exd6', { line: 'Kd7' }), /the pawn on d5 en passant/,
  );
});

test('a sacrifice says how it is answered', () => {
  assert.equal(
    idea('r5k1/8/8/8/8/3B4/7P/R5K1 w - - 0 40', 'Bh7+', { line: 'Kxh7 Rxa8' }), 'Offers the bishop: Kxh7 is met by Rxa8.',
  );
});

test('answers to threats', () => {
  const scholar = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
  assert.equal(
    idea(scholar, 'g6'), 'Stops the threat of checkmate on f7.', 'even though it also attacks the queen',
  );
  assert.equal(
    idea('4k3/8/8/3p4/4N3/8/8/4K3 w - - 0 40', 'Nc3'), 'Moves the knight out of danger and attacks the pawn on d5.',
  );
  assert.equal(
    idea('4k3/8/8/3r4/8/8/3N4/K6R w - - 0 40', 'Rh2'), 'Defends the knight on d2.',
  );
  assert.equal(
    idea('r5k1/8/8/8/8/8/3N4/R6K w - - 0 40', 'Nb3'), 'Defends the rook on a1.',
  );
  assert.equal(
    idea('6k1/6b1/8/8/8/8/3N4/R5K1 w - - 0 40', 'Nb3'), null, 'bishop takes rook would still win material',
  );
  assert.equal(
    idea('6k1/6b1/8/8/8/2P5/8/R5K1 w - - 0 40', 'c4', { label: 'blunder', line: 'Bxa1' }),
    'Opens the line from the bishop on g7 to the rook on a1.',
  );
  assert.equal(
    idea('6k1/6b1/8/8/8/8/2P5/R5K1 w - - 0 40', 'c3'), 'Shields the rook on a1 from the bishop on g7.',
  );
  assert.equal(
    idea('4k3/1p6/2p5/8/8/1Q1P4/8/4K3 b - - 0 40', 'c5'), null, 'nothing on b7 is saved by this',
  );
  assert.equal(idea('4r1k1/8/8/8/8/8/8/4K2B w - - 0 40', 'Kd2'), 'Moves the king out of check.');
  assert.equal(idea('4r1k1/8/8/8/8/8/8/4K2B w - - 0 40', 'Be4'), 'Blocks the check from the rook on e8.');
});

test('threats of checkmate', () => {
  assert.equal(
    idea('5rk1/5ppp/8/8/8/8/1B3PPP/3Q2K1 w - - 0 40', 'Qd4'), 'Threatens checkmate on g7.',
  );
  assert.doesNotMatch(
    idea('5rk1/5ppp/4n3/8/8/8/1B3PPP/3Q2K1 w - - 0 40', 'Qd4', { line: 'Nxd4' }) ?? '', /checkmate/, 'the queen is taken',
  );
});

test('checkmate and forced checkmate', () => {
  const smothered = '6rk/6pp/8/4N3/8/8/8/K7 w - - 0 40';
  assert.equal(
    idea(smothered, 'Nf7#', { after: { mated: 'b' } }), 'A smothered mate: the king is boxed in by its own pieces.',
  );
  assert.equal(
    idea('6k1/5ppp/8/8/8/8/8/K3R3 w - - 0 40', 'Re8#', { after: { mated: 'b' } }), 'Leaves the king on g8 no way out.',
  );
  const quiet = '6k1/5ppp/8/8/8/8/8/K2R4 w - - 0 40';
  assert.equal(idea(quiet, 'Ka2', { after: { mate: 3 } }), 'Forces checkmate within 3 moves.');
  assert.equal(
    idea(quiet, 'Ka2', { before: { mate: 2 }, after: { mate: 1 } }), 'Sets up checkmate next move.',
  );
  assert.doesNotMatch(idea(quiet, 'Ka2', { after: { mate: -3 } }) ?? '', /checkmate/, "the other side's mate");
});

test('pawns', () => {
  const start = new Chess().fen();
  assert.equal(idea(start, 'e4'), 'Takes space in the centre and opens lines for the queen and bishop.');
  assert.equal(idea('8/P6k/8/8/8/8/8/K7 w - - 0 40', 'a8=Q'), 'Promotes to a queen.');
  assert.equal(idea('8/5P1k/8/8/8/8/8/K7 w - - 0 40', 'f8=N+'), 'Promotes to a knight with check.');
  assert.equal(idea('7k/8/8/2P5/8/8/8/K7 w - - 0 40', 'c6'), 'Advances the passed pawn to c6.');
  assert.equal(idea('7k/8/8/8/2p5/8/8/K7 b - - 0 40', 'c3'), 'Advances the passed pawn to c3.');
  assert.equal(idea('7k/3p4/8/2P5/8/8/8/K7 w - - 0 40', 'c6', { line: 'dxc6' }), 'Challenges the pawn on d7.');
  assert.equal(
    idea('4r1k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 40', 'h3'), 'Gives the king an escape square on h2.',
  );
  assert.equal(
    idea('4k3/8/2n5/8/8/8/P7/4K3 w - - 0 40', 'a3'), 'Keeps the knight on c6 out of b4.',
  );
});

test('rooks, knights and castling', () => {
  assert.equal(idea('4k3/pp6/8/8/8/8/PP6/R3K3 w Q - 0 40', 'Rd1'), 'Puts the rook on the open d-file.');
  assert.equal(idea('3k4/ppp5/8/8/8/8/PP6/R3K3 w Q - 0 40', 'Rc1'), 'Puts the rook on the half-open c-file.');
  assert.equal(idea('6k1/8/8/8/3P4/8/8/3RK3 w - - 0 40', 'Rd2'), null, 'its own pawn is on the file');
  assert.equal(idea('6k1/4p3/8/2p5/4P3/2N5/8/4K3 w - - 0 40', 'Nd5'), 'Attacks the pawn on e7.');
  assert.equal(idea('6k1/8/8/2p5/4P3/2N5/8/4K3 w - - 0 40', 'Nd5'), 'Puts the knight on an outpost on d5.');
  assert.doesNotMatch(
    idea('6k1/2p5/2p5/8/4P3/2N5/8/4K3 w - - 0 40', 'Nd5', { line: 'cxd5' }) ?? '', /outpost/, 'a pawn can take it',
  );
  assert.equal(
    idea('4k3/pppppppp/8/8/8/8/PPPPPPPP/4K2R w K - 0 5', 'O-O'), 'Castles and tucks the king behind its pawns.',
  );
  assert.equal(
    idea('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'Bc4'),
    'Develops the bishop and clears the way to castle kingside.',
  );
  assert.doesNotMatch(
    idea('4k3/8/8/2b5/8/8/3PP3/4KB1R w K - 0 9', 'Bg2') ?? '', /castle/, 'the bishop on c5 covers g1',
  );
});

test('says nothing when there is nothing to show', () => {
  assert.equal(idea('6k1/8/8/8/8/8/8/K3Q3 w - - 0 40', 'Qe2'), null);
  const unfinished = setup('6k1/8/8/8/8/8/8/K3Q3 w - - 0 40', 'Qe2');
  unfinished.evals[1] = null;
  assert.equal(ideaOf(unfinished), null, 'the engine has not got there yet');
});

test('what is wrong with a move', () => {
  const bad = (fen, san, extra) => idea(fen, san, { label: 'blunder', ...extra });
  assert.equal(
    bad('4k3/7r/8/8/8/3Q4/8/4K3 w - - 0 40', 'Qh3', { line: 'Rxh3' }), 'Puts the queen on h3, where nothing defends it.',
  );
  assert.equal(
    bad('4k3/8/8/2p5/8/8/3PN3/2B1K3 w - - 0 40', 'Nd4', { line: 'cxd4' }), 'Puts the knight on d4, where nothing defends it.',
  );
  assert.equal(
    bad('4k3/8/8/2p5/8/2P1N3/8/4K3 w - - 0 40', 'Nd1', { line: 'Kd7' }), null, 'the line loses nothing',
  );
  // The knight on f3 was the only guard of the one on d4.
  assert.equal(
    bad('3rk3/8/8/8/3N4/5N2/8/4K3 w - - 0 40', 'Ng5', { line: 'Rxd4' }), 'Leaves the knight on d4 undefended.',
  );
  assert.equal(
    bad('r3k3/7p/8/3N4/8/8/8/4K3 b - - 0 40', 'h6', { line: 'Nc7+ Kd7 Nxa8' }), 'Allows a fork of the king on e8 and the rook on a8.',
  );
});

test('a tactic allowed, and one missed', () => {
  const allowed = idea('1r2k3/7p/8/3N4/8/8/8/4K3 b - - 0 40', 'Rc8', { label: 'good', line: 'Nc7+' });
  assert.doesNotMatch(allowed ?? '', /Allows/, 'only errors are explained this way');
  assert.equal(
    idea('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 40', 'Kd2', { label: 'miss', best: 'Nc7+ Kd7 Nxa8', line: 'Ra2+' }),
    'There was a fork of the king on e8 and the rook on a8.',
  );
  assert.equal(
    idea('4k3/8/8/4q3/8/5N2/8/6K1 w - - 0 40', 'Kf1', { label: 'miss', best: 'Nxe5 Ke7', line: 'Qd5' }),
    'The queen on e5 was undefended.',
  );
});

test('checkmates allowed', () => {
  const allows = { label: 'blunder', after: { mate: 1 }, before: { cp: 0 } };
  assert.equal(
    idea('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 4 4', 'Ng4', { ...allows, line: 'Qxf7#' }),
    'Overlooks the threat of checkmate on f7.',
  );
  assert.equal(
    idea('6k1/5ppp/5n2/8/8/3Q4/2B2PPP/6K1 b - - 0 40', 'Nd5', { ...allows, line: 'Qxh7+' }), null, 'only a check',
  );
  assert.equal(
    idea('5rk1/5ppp/5n2/8/8/3Q4/2B2PPP/6K1 b - - 0 40', 'Nd5', { ...allows, line: 'Qxh7#' }),
    'Takes the knight away from guarding h7.',
  );
});

test('stalemate', () => {
  const data = setup('k7/8/1K6/8/8/8/8/2Q5 w - - 0 40', 'Qc7', { label: 'blunder', best: 'Qc8#', before: { mate: 1 } });
  assert.equal(ideaOf(data), 'Stalemate: Black has no legal move, so the game is drawn.');
});

test('holds up on a whole game with no engine lines', () => {
  const { plies } = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 5. O-O');
  const evals = [...plies, null].map(() => ({ score: { cp: 0 }, best: null, lines: [] }));
  const moves = plies.map(() => ({ label: 'book' }));
  const all = plies.map((_, index) => ideaOf({ game: { plies }, evals, moves, index }));
  assert.equal(all[2], 'Develops the knight and attacks the pawn on e5.');
  assert.equal(all[3], 'Develops the knight and defends the pawn on e5.');
  assert.equal(all[5], 'Attacks the bishop on b5 with the pawn.');
  assert.equal(all[6], 'Takes the knight on c6.');
  assert.equal(all[7], 'Takes back on c6, trading a knight for a bishop.');
  all.filter(Boolean).forEach((text) => assert.match(text, /^[A-Z][^.]*\.$/));
});

test('explain leads with the idea and does not repeat it', () => {
  const missed = explain(
    setup('4k3/8/8/4q3/8/5N2/8/6K1 w - - 0 40', 'Kf1', { label: 'miss', best: 'Nxe5 Ke7', line: 'Qd5', before: { cp: 300 } }),
  );
  assert.equal(missed.idea, 'The queen on e5 was undefended.');
  assert.equal(missed.reasons[0], 'It misses Nxe5, which wins a queen.');
});

test('explain says what the better move was for', () => {
  const start = '4k3/pppp1ppp/8/4p3/8/8/PPPP1PPP/4K1N1 w - - 0 5';
  const slip = explain(setup(start, 'Kd1', { label: 'inaccuracy', best: 'Nf3 Kd8', line: 'Kd8' }));
  assert.equal(slip.reasons[0], 'Nf3 was better: it develops the knight and attacks the pawn on e5.');
  // Both king moves only answer the check, so the reason stays plain.
  const checked = setup('4r1k1/8/8/8/8/8/8/4K3 w - - 0 40', 'Kd1', { label: 'inaccuracy', best: 'Kd2 Kf7', line: 'Kf7' });
  assert.equal(explain(checked).reasons[0], 'Kd2 was better.');
});
