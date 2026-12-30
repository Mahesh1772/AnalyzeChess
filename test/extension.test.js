import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseGame } from '../js/pgn.js';
import { decodeMoves, fromPage, fromServer, NoReview } from '../extension/pgn.js';
import { cleanSite, reviewUrl, unreachable } from '../extension/site.js';
import '../extension/page.js'; // A plain script, which leaves its functions on one global.

const page = globalThis.chessPage;
const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// ---- A stand-in for the page: just enough of the DOM for page.js ----

const text = (value) => ({ nodeType: 3, textContent: value });
function el(content, attributes = {}, found = {}) {
  const childNodes = [content].flat().map((c) => (typeof c === 'string' ? text(c) : c));
  return {
    nodeType: 1,
    childNodes,
    textContent: childNodes.map((c) => c.textContent).join(''),
    getAttribute: (name) => attributes[name] ?? null,
    checkVisibility: () => !attributes.hidden,
    disabled: !!attributes.disabled,
    href: attributes.href,
    querySelector: (selector) => found[selector] ?? null,
  };
}
const icon = (letter, name) => el('', { 'data-figurine': letter, class: `icon-font-chess ${name}` });

/** `parts` is keyed like SELECTORS. Asking for anything in `forbidden` fails the test. */
function fakePage(parts, forbidden = []) {
  const { SELECTORS } = page;
  const bySelector = new Map();
  for (const [key, value] of Object.entries(parts)) bySelector.set([SELECTORS[key]].flat()[0], [value].flat());
  const querySelectorAll = (selector) => {
    for (const key of forbidden) assert.ok(![SELECTORS[key]].flat().includes(selector), `${key} was read during a game`);
    return bySelector.get(selector) ?? [];
  };
  return { querySelectorAll, querySelector: (selector) => querySelectorAll(selector)[0] ?? null };
}

const PRIVATE = ['moves', 'moveText', 'blackBelow', 'top', 'bottom', 'reviewLink', 'endReason'];
const board = el('');
const verdictOf = (parts, asked) => page.verdict(page.signs(fakePage(parts, PRIVATE)), asked);

// ---- Is the game over? ----

test('a game in progress gives nothing, whatever chess.com says about it', () => {
  const playing = { board, resign: el('Resign') };
  for (const server of [null, 'missing', 'playing', 'finished']) {
    for (const waited of [false, true]) {
      for (const named of [false, true]) {
        assert.equal(verdictOf(playing, { server, waited, named }), 'no');
        assert.equal(verdictOf({ board }, { server, waited, named }), 'no');
      }
    }
  }
});

test('one sign alone is not enough, and a sign of play overrules the others', () => {
  const result = el('1-0');
  const endBox = el('White Won');
  assert.equal(verdictOf({ board, result }), 'no');
  assert.equal(verdictOf({ board, endBox }), 'no');
  assert.equal(verdictOf({ board, result, endBox, resign: el('Resign') }), 'no');
  assert.equal(verdictOf({ board, result, endBox, resign: el('Resign') }, { server: 'finished', named: true }), 'no');
  // A live game being played is "missing" at chess.com, so a leftover box from the last game proves nothing.
  assert.equal(verdictOf({ board, endBox }, { server: 'missing', named: true, waited: true }), 'no');
  // A finished game that a link points to may not be the one on the board.
  assert.equal(verdictOf({ board, endBox }, { server: 'finished', named: false }), 'no');
});

test('chess.com saying the game goes on is final', () => {
  const over = { board, result: el('1-0'), endBox: el('White Won') };
  assert.equal(verdictOf(over, { server: 'playing', named: true }), 'ask');
  assert.equal(verdictOf(over, { server: 'playing', named: true, waited: true }), 'no');
});

test('hidden or unreadable signs do not count', () => {
  assert.equal(verdictOf({ board, result: el('1-0', { hidden: true }), endBox: el('White Won') }), 'no');
  assert.equal(verdictOf({ board, result: el('*'), endBox: el('White Won') }), 'no');
  assert.equal(verdictOf({ board, result: el('1-0'), endBox: el('White Won', { hidden: true }) }), 'no');
  assert.equal(page.readResult('1-0 0-1'), null);
});

test('two signs that agree mean the game is over', () => {
  for (const result of ['1-0', '0-1', '\u00bd-\u00bd', ' 1/2-1/2 ']) {
    assert.equal(verdictOf({ board, result: el(result), endBox: el('Game over') }), 'over');
  }
  assert.equal(verdictOf({ board, result: el('1-0') }, { server: 'finished', named: true }), 'over');
  assert.equal(verdictOf({ board, endBox: el('Draw') }, { server: 'finished', named: true }), 'over');
  // The resign button may stay on the page, as long as it can't be used.
  assert.equal(verdictOf({ board, result: el('1-0'), endBox: el(''), resign: el('Resign', { disabled: true }) }), 'over');
});

test('a game chess.com has not published yet is asked about again, then judged by the page', () => {
  const over = { board, result: el('0-1'), endBox: el('Black Won') };
  assert.equal(verdictOf(over, { server: 'missing', named: true }), 'ask');
  assert.equal(verdictOf(over, { server: 'missing', named: true, waited: true }), 'over');
});

test('an aborted game is not offered', () => {
  const aborted = { board, result: el('1-0'), endBox: el('Game Aborted'), endTitle: el('Game Aborted') };
  assert.equal(verdictOf(aborted), 'no');
  assert.equal(verdictOf(aborted, { server: 'finished', named: true }), 'no');
});

test('a new game in the same tab is a game in progress again', () => {
  assert.equal(verdictOf({ board, result: el('1-0'), endBox: el('White Won') }), 'over');
  assert.equal(verdictOf({ board, resign: el('Resign') }), 'no');
});

test('knows which pages have games, and which game', () => {
  for (const path of ['/game/live/1', '/game/1', '/play/computer', '/play/online/new', '/daily/game/1']) assert.ok(page.isGamePage(path), path);
  for (const path of ['/', '/puzzles/rush', '/analysis', '/games/archive', '/gamesomething']) assert.ok(!page.isGamePage(path), path);
  assert.ok(page.isReviewPage('/analysis/game/live/12/review'));
  assert.ok(!page.isReviewPage('/analysis'));
  const id = (path) => page.gameRef(`https://www.chess.com${path}`);
  assert.deepEqual(id('/game/live/184654081790?move=3'), { kind: 'live', id: '184654081790' });
  assert.deepEqual(id('/game/184654081790'), { kind: 'live', id: '184654081790' });
  assert.deepEqual(id('/game/daily/9876'), { kind: 'daily', id: '9876' });
  assert.deepEqual(id('/analysis/game/live/123/review'), { kind: 'live', id: '123' });
  assert.equal(id('/play/computer'), null);
});

// ---- The PGN, from the page ----

const names = { white: { name: 'anna', rating: 1500 }, black: { name: 'ben', rating: 1480 } };
const fromMoves = (moves, more) => fromPage({ moves: moves.split(' '), result: '1-0', players: names, url: 'https://www.chess.com/play/computer', ...more });
const sans = (game) => parseGame(game.pgn).plies.map((p) => p.san).join(' ');

test('reads moves written as text, icons and figurine characters', () => {
  const move = (...content) => page.readMove(el(content));
  assert.equal(move('Nf3 '), 'Nf3');
  assert.equal(move(icon('N', 'knight-white'), 'f3'), 'Nf3');
  assert.equal(move(icon(null, 'queen-black'), 'xd5+'), 'Qxd5+');
  assert.equal(move('\u265exe5+'), 'Nxe5+');
  assert.equal(move('0-0-0'), 'O-O-O');
  assert.equal(move('e8=', icon('Q', 'queen-white'), '#'), 'e8=Q#');
  assert.equal(move(icon('R', 'rook-white'), 'ad1'), 'Rad1');
  // The move is read from its own box, without the notes beside it.
  assert.equal(page.readMove(el('e4 Book', {}, { [page.SELECTORS.moveText]: el('e4 ') })), 'e4');
});

test('builds a full PGN from the page after checkmate', () => {
  const game = fromPage(
    { moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], result: '1-0', players: names, reason: 'by checkmate', ref: { kind: 'live', id: '77' } },
    new Date(2026, 11, 30),
  );
  const parsed = parseGame(game.pgn);
  assert.equal(parsed.ending, 'checkmate');
  assert.equal(parsed.result, '1-0');
  assert.deepEqual(
    ['White', 'Black', 'WhiteElo', 'BlackElo', 'Date', 'Link', 'Termination'].map((tag) => parsed.headers[tag]),
    ['anna', 'ben', '1500', '1480', '2026.12.30', 'https://www.chess.com/game/live/77', 'anna won by checkmate'],
  );
  assert.equal(game.players, 'anna (1500) vs ben (1480)');
  assert.equal(game.outcome, 'anna won by checkmate');
});

test('keeps the result of games decided off the board', () => {
  const ended = (result, reason) => {
    const game = fromMoves('e4 e5 Nf3', { result, reason });
    return [parseGame(game.pgn).result, game.outcome];
  };
  assert.deepEqual(ended('0-1', 'by resignation'), ['0-1', 'ben won by resignation']);
  assert.deepEqual(ended('1-0', 'by timeout'), ['1-0', 'anna won by timeout']);
  assert.deepEqual(ended('1/2-1/2', 'by agreement'), ['1/2-1/2', 'Draw by agreement']);
  assert.deepEqual(ended('0-1', null), ['0-1', 'ben won']);
});

test('handles promotions, underpromotions and disambiguation', () => {
  const promotion = 'a4 b5 axb5 a6 bxa6 Nc6 a7 Rb8 a8=N Nf6';
  assert.equal(sans(fromMoves(promotion)), promotion);
  const twoKnights = 'Nf3 d5 d3 e6 Nbd2 Nf6';
  assert.equal(sans(fromMoves(twoKnights)), twoKnights);
});

test('turns down moves that do not make a game, and games with nothing in them', () => {
  assert.throws(() => fromMoves('e4 e5 Ke3'), (e) => !(e instanceof NoReview));
  assert.throws(() => fromMoves('e4 e5 Nd2'), 'Nd2 is not possible yet');
  assert.throws(() => fromMoves('e4'), NoReview);
  assert.throws(() => fromMoves('e4 e5', { result: null }), NoReview);
});

test('names the right player when Black is at the bottom, at the rating the game was played', () => {
  const { SELECTORS } = page;
  const box = (name, parts) => el('', {}, { [SELECTORS.name]: el(name), ...parts });
  const top = box(' anna ', { [SELECTORS.rating]: el('(1,500)') });
  const bottom = box('ben', { [SELECTORS.newRating]: el('1488'), [SELECTORS.ratingChange]: el('+8') });
  const [anna, ben] = [{ name: 'anna', rating: 1500 }, { name: 'ben', rating: 1480 }];
  assert.deepEqual(page.players(fakePage({ top, bottom, blackBelow: el('') })), { white: anna, black: ben });
  assert.deepEqual(page.players(fakePage({ top, bottom })), { white: ben, black: anna });
  const lost = box('ben', { [SELECTORS.newRating]: el('1472'), [SELECTORS.ratingChange]: el('\u22128') });
  assert.equal(page.players(fakePage({ top, bottom: lost })).white.rating, 1480);
  assert.deepEqual(page.players(fakePage({})), { white: { name: null, rating: null }, black: { name: null, rating: null } });
});

test('names from the page cannot break the PGN', () => {
  const odd = { white: { name: 'a"] [Result "0-1', rating: null }, black: { name: 'b\\\nc', rating: null } };
  const { headers, result } = parseGame(fromMoves('e4 e5', { players: odd }).pgn);
  assert.equal(result, '1-0');
  assert.equal(headers.White, 'a ] [Result  0-1');
  assert.equal(headers.Black, 'b c');
});

// ---- The PGN, from chess.com's own data ----

// The move codes of a real game that ended in checkmate, and its last position.
const MATE = 'lBZJmCJCbs5QnvCvdvQBvt6LtHBHsH!TcMYQHs0SftLtkt7tgv86en9InwtUvKUMwvMKoE7tvoTCsmCMpFKm';
const LAST = '2k4r/pp3ppp/2p1p3/2b3n1/6PP/3r4/PP2q1K1/R6R w - - 0 22';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const serverData = (more = {}, headers = {}) => ({
  game: {
    isFinished: true, moveList: MATE, typeName: 'Standard Chess', endTime: 1790861375, ...more,
    pgnHeaders: {
      Event: 'Live Chess', Site: 'Chess.com', Date: '2026.10.01', White: 'anna', Black: 'ben', Result: '0-1',
      WhiteElo: 1484, BlackElo: 1507, TimeControl: '600', Termination: 'ben won by checkmate', SetUp: '1', FEN: START, ...headers,
    },
  },
  players: { top: { username: 'anna', color: 'white', rating: 1476 }, bottom: { username: 'ben', color: 'black', rating: 1515 } },
});
const REF = { kind: 'live', id: '184654081790' };

test("builds the PGN from chess.com's data, with every detail", () => {
  const game = fromServer(serverData(), REF);
  const { plies, headers, ending, isStandardStart } = parseGame(game.pgn);
  assert.equal(plies.length, 42);
  assert.equal(plies.at(-1).fenAfter, LAST);
  assert.equal(ending, 'checkmate');
  assert.ok(isStandardStart);
  assert.deepEqual(
    ['White', 'Black', 'WhiteElo', 'BlackElo', 'Result', 'Date', 'TimeControl', 'Link'].map((tag) => headers[tag]),
    ['anna', 'ben', '1484', '1507', '0-1', '2026.10.01', '600', 'https://www.chess.com/game/live/184654081790'],
  );
  assert.equal(game.outcome, 'ben won by checkmate');
});

test('takes the players from elsewhere in the data if the headers lack them', () => {
  const data = serverData();
  for (const tag of ['White', 'Black', 'WhiteElo', 'BlackElo']) delete data.game.pgnHeaders[tag];
  assert.equal(fromServer(data, REF).players, 'anna (1476) vs ben (1515)');
});

test('decodes promotions in all three directions and pieces', () => {
  const one = (code) => decodeMoves(code)[0];
  assert.deepEqual(one('mC'), { from: 'e2', to: 'e4', promotion: undefined });
  assert.deepEqual(one('0~'), { from: 'e7', to: 'e8', promotion: 'q' });
  assert.deepEqual(one('0{'), { from: 'e7', to: 'd8', promotion: 'q' });
  assert.deepEqual(one('0}'), { from: 'e7', to: 'f8', promotion: 'q' });
  assert.deepEqual(one('m^'), { from: 'e2', to: 'e1', promotion: 'n' });
  assert.deepEqual(one('m@'), { from: 'e2', to: 'd1', promotion: 'b' });
  assert.throws(() => decodeMoves('&B')); // A piece dropped from hand, in another variant.
  assert.throws(() => decodeMoves('mCJ'));
});

test("chess.com's data for an unfinished, aborted or variant game gives no PGN", () => {
  const refuses = (data, pattern) => assert.throws(() => fromServer(data, REF), (e) => e instanceof NoReview && pattern.test(e.message));
  refuses(serverData({ isFinished: false }), /not over/);
  refuses(serverData({ isFinished: undefined }), /not over/);
  refuses(null, /not over/);
  refuses(serverData({ moveList: '' }), /before there was anything/);
  refuses(serverData({}, { Result: '*' }), /before there was anything/);
  refuses(serverData({ typeName: 'Chess960' }), /Chess960/);
  refuses(serverData({}, { Variant: 'Crazyhouse' }), /Crazyhouse/);
});

test('keeps a custom starting position', () => {
  const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
  const game = parseGame(fromServer(serverData({ moveList: 'mC80' }, { FEN: fen, Result: '1-0' }), REF).pgn);
  assert.equal(game.startFen, fen);
  assert.deepEqual(game.plies.map((p) => p.san), ['e4', 'Ke7']);
});

// ---- Handing over to the site, and the manifest ----

test('hands the whole PGN over after the #, where servers never see it', () => {
  const { pgn } = fromServer(serverData({}, { White: 'Zo\u00eb & #1' }), REF);
  const url = new URL(reviewUrl('http://localhost:8000', pgn));
  assert.equal(url.origin + url.pathname + url.search, 'http://localhost:8000/');
  assert.equal(decodeURIComponent(url.hash.slice('#pgn='.length)), pgn);
  assert.equal(parseGame(pgn).headers.White, 'Zo\u00eb & #1');
});

test('tidies the site address, and explains when it does not answer', () => {
  assert.equal(cleanSite(' http://localhost:8000/ '), 'http://localhost:8000');
  assert.equal(cleanSite('localhost:9000'), 'http://localhost:9000');
  assert.equal(cleanSite('https://me.github.io/AnalyzeChess/index.html#x'), 'https://me.github.io/AnalyzeChess');
  for (const bad of ['', 'javascript://alert(1)', 'file:///c:/x', 'not an address']) assert.equal(cleanSite(bad), null, bad);
  assert.match(unreachable('http://localhost:8000'), /isn't running.*py serve\.py/);
  assert.match(unreachable('https://me.github.io/x'), /Can't reach/);
});

test('asks for no more than it needs, and carries the same chess.js as the site', () => {
  const manifest = JSON.parse(file('../extension/manifest.json'));
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.equal(manifest.host_permissions ?? manifest.optional_host_permissions, undefined);
  assert.deepEqual(manifest.content_scripts.flatMap((s) => s.matches), ['https://www.chess.com/*']);
  const lines = (path) => file(path).replace(/\r/g, ''); // Git may change the line ends of one of them.
  assert.equal(lines('../extension/vendor/chess.js'), lines('../vendor/chess.js/chess.js'));
});
