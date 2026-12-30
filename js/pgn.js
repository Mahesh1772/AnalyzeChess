// Turns pasted PGN text into a list of positions the engine can look at.
import { Chess, DEFAULT_POSITION } from '../vendor/chess.js/chess.js';

export class PgnError extends Error {}

const TAG = /^\s*\[\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/;
const STANDARD_VARIANTS = new Set(['', 'standard', 'chess', 'from position', 'normal']);

/** Split a file that may hold several games. A tag line after moves starts a new game. */
export function splitGames(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const games = [];
  let current = [];
  let sawMoves = false;
  let inComment = false;
  for (const line of lines) {
    const isTag = !inComment && TAG.test(line);
    if (isTag && sawMoves) {
      games.push(current.join('\n'));
      current = [];
      sawMoves = false;
    }
    current.push(line);
    if (!isTag) {
      if (line.trim()) sawMoves = true;
      for (const ch of line) {
        if (ch === '{') inComment = true;
        else if (ch === '}') inComment = false;
      }
    }
  }
  if (current.join('').trim()) games.push(current.join('\n'));
  return games.map((g) => g.trim()).filter(Boolean);
}

export function readHeaders(pgn) {
  const headers = {};
  for (const line of pgn.split('\n')) {
    const m = TAG.exec(line);
    if (m) headers[m[1]] = m[2].replace(/\\(["\\])/g, '$1');
    else if (line.trim()) break;
  }
  return headers;
}

/** Where a game was played, which decides how its ratings are read. */
export const siteOf = (headers) =>
  /lichess/i.test(`${headers.Site ?? ''} ${headers.Event ?? ''}`) ? 'lichess' : 'chess.com';

/** The same game with ratings typed in by hand. Null means the rating is unknown. */
export function withRatings(game, { white, black, site }) {
  const headers = { ...game.headers, RatingSite: site };
  for (const [tag, rating] of [['WhiteElo', white], ['BlackElo', black]]) {
    if (rating === null || rating === undefined) delete headers[tag];
    else headers[tag] = String(rating);
  }
  return { ...game, headers };
}

// Blank lines, stray tags and "0-0" castling are common in hand-copied games.
function normalise(pgn, headers) {
  const body = pgn
    .split('\n')
    .filter((line) => !TAG.test(line))
    .join('\n')
    .replace(/\u2026/g, '...')
    .replace(/[\u2013\u2014]/g, '-')
    .trim();
  // Fix zeros used for castling, but only outside comments.
  const moves = body
    .split(/(\{[^}]*\})/)
    .map((part) =>
      part.startsWith('{')
        ? part
        : part.replace(/\b0-0-0\b/g, 'O-O-O').replace(/\b0-0\b(?!-)/g, 'O-O'),
    )
    .join('');
  const tags = headers.FEN
    ? `[SetUp "1"]\n[FEN "${headers.FEN}"]\n\n`
    : '';
  return { text: tags + moves, moves };
}

/** One move as the rest of the site knows it, from a chess.js move. */
export const plyFrom = (m, i) => ({
  index: i,
  san: m.san,
  uci: m.from + m.to + (m.promotion ?? ''),
  from: m.from,
  to: m.to,
  captured: m.captured,
  promotion: m.promotion,
  color: m.color,
  moveNumber: Number(m.before.split(' ')[5]),
  fenBefore: m.before,
  fenAfter: m.after,
  legalMoves: new Chess(m.before).moves().length,
});

export function parseGame(pgn) {
  const trimmed = pgn.trim();
  if (!trimmed) throw new PgnError('Paste a game first.');
  if (/^https?:\/\/\S+$/.test(trimmed)) {
    throw new PgnError(
      'That is a link, not a game. Open the game, choose Share, then copy the PGN and paste it here.',
    );
  }
  const headers = readHeaders(trimmed);
  const variant = (headers.Variant ?? '').trim().toLowerCase();
  if (!STANDARD_VARIANTS.has(variant)) {
    throw new PgnError(`This is a ${headers.Variant} game. Only standard chess can be reviewed.`);
  }

  const { text, moves } = normalise(trimmed, headers);
  if (!moves) throw new PgnError('There are player details here but no moves. Copy the whole PGN.');

  const chess = new Chess();
  try {
    chess.loadPgn(text);
  } catch (err) {
    throw new PgnError(describeParseError(err));
  }
  const history = chess.history({ verbose: true });
  if (!history.length) throw new PgnError('No moves found. Paste the full PGN, including the moves.');

  const startFen = history[0].before;
  const plies = history.map(plyFrom);

  return {
    headers,
    startFen,
    isStandardStart: startFen === DEFAULT_POSITION,
    plies,
    result: headers.Result && headers.Result !== '*' ? headers.Result : resultFrom(moves),
    ending: endingOf(chess),
  };
}

function describeParseError(err) {
  const message = String(err?.message ?? err);
  const bad = /Invalid move in PGN: (.+)$/.exec(message);
  if (bad) return `The move "${bad[1]}" is not legal at that point in the game. Check that the PGN was copied in full.`;
  if (/FEN/i.test(message)) return 'The starting position (FEN) in this PGN is not valid.';
  return 'This does not read as a PGN. It should look like: 1. e4 e5 2. Nf3 Nc6 ...';
}

function resultFrom(moves) {
  const m = /(1-0|0-1|1\/2-1\/2)\s*$/.exec(moves);
  return m ? m[1] : '*';
}

/** How the final position itself ends the game, or null when play could go on. */
function endingOf(chess) {
  if (chess.isCheckmate()) return 'checkmate';
  if (chess.isStalemate()) return 'stalemate';
  if (chess.isInsufficientMaterial()) return 'insufficient';
  if (chess.isThreefoldRepetition()) return 'repetition';
  if (chess.isDrawByFiftyMoves()) return 'fifty';
  return null;
}
