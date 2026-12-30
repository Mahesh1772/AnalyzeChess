// Gets someone's finished games from Chess.com's public API. It needs no key and
// only has what anyone can see on the site. We are not affiliated with Chess.com.
// https://support.chess.com/en/articles/9650547
//
// Their rule is one request at a time, so nothing here runs in parallel.

const API = 'https://api.chess.com/pub/player/';
const TIMEOUT = 20_000;
/** How far back to look. Each month played is one request. */
const MONTHS = 12;
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Something the person can read and act on. */
export class ImportError extends Error {}

/** The name in what someone typed, which may be a link to their profile. Null if it can't be one. */
export function usernameIn(text) {
  const name = text.trim().replace(/^https?:\/\/(www\.)?chess\.com\/(member|stats\/[a-z/]+)\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
  return /^[A-Za-z0-9_-]{2,30}$/.test(name) ? name : null;
}

async function read(url, { fetch, signal }) {
  let response;
  try {
    const limit = AbortSignal.timeout(TIMEOUT);
    response = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit });
  } catch (err) {
    signal?.throwIfAborted();
    console.warn(err);
    throw new ImportError('Chess.com could not be reached. Try again in a moment, or paste your games instead.');
  }
  if (response.status === 404 || response.status === 410) throw new ImportError('Chess.com has no player with that name. Check the spelling.');
  if (response.status === 429) throw new ImportError('Chess.com is getting too many requests. Wait a minute and try again.');
  if (!response.ok) throw new ImportError('Chess.com did not answer as expected. Try again later, or paste your games instead.');
  return response.json();
}

/**
 * A player's latest games as PGN, newest first.
 *   count    stop at this many
 *   bullet   take bullet games too: they are mostly about the clock
 *   wanted   (pgn) => boolean, may be async, to leave out games that are already here
 */
export async function recentGames(username, {
  count = 20, bullet = false, wanted = () => true, fetch = globalThis.fetch.bind(globalThis), signal,
} = {}) {
  const found = [];
  const { archives = [] } = await read(`${API}${username.toLowerCase()}/games/archives`, { fetch, signal });
  for (const month of archives.slice(-MONTHS).reverse()) {
    // The address comes from their answer, so make sure it still leads to them.
    if (!month.startsWith(API)) continue;
    const { games = [] } = await read(month, { fetch, signal });
    for (const game of games.reverse()) {
      if (game.rules !== 'chess' || !game.pgn) continue;
      if (game.initial_setup && game.initial_setup !== START) continue;
      if (game.time_class === 'bullet' && !bullet) continue;
      if (await wanted(game.pgn)) found.push(game.pgn);
      if (found.length >= count) return found;
    }
  }
  return found;
}
