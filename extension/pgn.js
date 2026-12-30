// Builds the PGN of a finished game, from chess.com's own data or from the moves on the page.
// Both ways replay the game with chess.js, so a game that was misread is turned down, not passed on.
import { Chess, DEFAULT_POSITION } from './vendor/chess.js';

/** A reason to show the user. Anything else that goes wrong only means "this source didn't work". */
export class NoReview extends Error {}

// chess.com writes a move as two characters: from and to. The first 64 are the squares a1, b1 ... h8.
// The last 12 stand for a promotion: queen, knight, rook, bishop, each to the left, straight or right.
const CODE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$';

export function decodeMoves(text) {
  const square = (i) => 'abcdefgh'[i % 8] + (Math.floor(i / 8) + 1);
  const moves = [];
  for (let i = 0; i < text.length; i += 2) {
    const from = CODE.indexOf(text[i]);
    let to = text[i + 1] ? CODE.indexOf(text[i + 1]) : -1;
    if (from < 0 || from > 63 || to < 0) throw new Error('Unknown move code');
    let promotion;
    if (to > 63) {
      const n = to - 64;
      promotion = 'qnrb'[Math.floor(n / 3)];
      to = from + (from < 16 ? -8 : 8) + (n % 3) - 1;
    }
    moves.push({ from: square(from), to: square(to), promotion });
  }
  return moves;
}

const clean = (value) => String(value).replace(/["\\\r\n]+/g, ' ').trim();

/** Replays the moves and returns what the card shows, plus the PGN. */
function build({ moves, headers, fen = DEFAULT_POSITION, how }) {
  const result = headers.Result;
  if (!['1-0', '0-1', '1/2-1/2'].includes(result) || moves.length < 2) {
    throw new NoReview('This game ended before there was anything to review.');
  }
  const chess = new Chess(fen);
  for (const move of moves) chess.move(move); // Throws on an illegal move.
  for (const [tag, value] of Object.entries(headers)) {
    if (value !== null && value !== undefined && clean(value)) chess.setHeader(tag, clean(value));
  }
  const { White = 'White', Black = 'Black', WhiteElo, BlackElo } = headers;
  const winner = { '1-0': White, '0-1': Black }[result];
  const rated = (name, rating) => (rating ? `${name} (${rating})` : name);
  return {
    pgn: chess.pgn({ maxWidth: 100 }),
    plies: moves.length,
    result,
    names: [White, Black],
    players: `${rated(White, WhiteElo)} vs ${rated(Black, BlackElo)}`,
    // chess.com's own words when they fit, such as "anna won by resignation".
    outcome: how || (winner ? `${winner} won` : 'Draw'),
  };
}

/** From the JSON behind chess.com's own game page, /callback/live/game/{id}. */
export function fromServer(data, { kind, id }) {
  const game = data?.game;
  if (game?.isFinished !== true) throw new NoReview('This game is not over yet.');
  const { SetUp, FEN, Variant, ...rest } = game.pgnHeaders ?? {};
  const type = String(Variant ?? game.typeName ?? '');
  if (type && !/^(standard|standard chess|chess|live chess|daily chess)$/i.test(type)) {
    throw new NoReview(`This is a ${type} game. Only standard chess can be reviewed.`);
  }
  const headers = { Site: 'Chess.com', ...rest, Link: `https://www.chess.com/game/${kind}/${id}` };
  for (const { color, username, rating } of Object.values(data.players ?? {})) {
    const side = { white: 'White', black: 'Black' }[color];
    if (!side) continue;
    headers[side] ||= username;
    headers[`${side}Elo`] ||= rating;
  }
  return build({
    moves: decodeMoves(game.moveList ?? ''),
    headers,
    fen: FEN || game.initialSetup || undefined,
    how: rest.Termination || game.resultMessage,
  });
}

/** From the move list on the page. It has no time control, and only today's date to go by. */
export function fromPage({ moves, result, players, reason, ref, url }, now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const { white, black } = players;
  const names = { White: white.name || 'White', Black: black.name || 'Black' };
  const winner = { '1-0': names.White, '0-1': names.Black }[result];
  const how = `${winner ? `${winner} won` : 'Draw'} ${/^by /i.test(reason ?? '') ? reason : ''}`.trim();
  return build({
    moves,
    headers: {
      Event: ref?.kind === 'daily' ? "Let's Play!" : ref ? 'Live Chess' : 'Chess.com game',
      Site: 'Chess.com',
      Date: `${now.getFullYear()}.${two(now.getMonth() + 1)}.${two(now.getDate())}`,
      ...names,
      Result: result,
      WhiteElo: white.rating,
      BlackElo: black.rating,
      Termination: how,
      Link: ref ? `https://www.chess.com/game/${ref.kind}/${ref.id}` : url,
    },
    how,
  });
}
