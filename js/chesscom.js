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

/** Every finished game of standard chess, newest first, as Chess.com describes it. A month is only read once it is reached. */
export async function* gamesOf(username, { fetch = globalThis.fetch.bind(globalThis), signal } = {}) {
  const { archives = [] } = await read(`${API}${username.toLowerCase()}/games/archives`, { fetch, signal });
  for (const month of archives.slice(-MONTHS).reverse()) {
    // The address comes from their answer, so make sure it still leads to them.
    if (!month.startsWith(API)) continue;
    const { games = [] } = await read(month, { fetch, signal });
    // Their list goes from old to new, more or less.
    for (const game of games.reverse().sort((a, b) => (b.end_time ?? 0) - (a.end_time ?? 0))) {
      if (game.rules === 'chess' && game.pgn && (!game.initial_setup || game.initial_setup === START)) yield game;
    }
  }
}

/**
 * A player's latest games as PGN, newest first.
 *   count    stop at this many
 *   bullet   take bullet games too: they are mostly about the clock
 *   wanted   (pgn) => boolean, may be async, to leave out games that are already here
 */
export async function recentGames(username, {
  count = 20, bullet = false, wanted = () => true, fetch, signal,
} = {}) {
  const found = [];
  for await (const game of gamesOf(username, { fetch, signal })) {
    if (game.time_class === 'bullet' && !bullet) continue;
    if (await wanted(game.pgn)) found.push(game.pgn);
    if (found.length >= count) break;
  }
  return found;
}

// ---- One game in words, so that someone can tell whether it is the right one ----

const LOST = { checkmated: ' by checkmate', resigned: ' by resignation', timeout: ' on time', abandoned: ' because the other side left' };
const DRAWN = {
  agreed: ' by agreement', repetition: ' by repetition', stalemate: ' by stalemate', insufficient: ', not enough material',
  '50move': ' by the fifty-move rule', timevsinsufficient: ', out of time against too little material',
};
/** "You won by checkmate", from the side of the player with this name. */
export function outcomeFor({ white, black }, username) {
  const [me, foe] = white.username.toLowerCase() === username.toLowerCase() ? [white, black] : [black, white];
  if (me.result === 'win') return `You won${LOST[foe.result] ?? ''}`;
  if (foe.result === 'win') return `You lost${LOST[me.result] ?? ''}`;
  return `Draw${DRAWN[me.result] ?? ''}`;
}

/** "Rapid, 10 min" or "Blitz, 3 min + 2 sec" or "Daily, 3 days a move" */
export function paceOf({ time_class: speed = '', time_control: control = '' }) {
  const name = speed && speed[0].toUpperCase() + speed.slice(1);
  const [, days] = /^1\/(\d+)$/.exec(control) ?? [];
  const [, base, extra] = /^(\d+)(?:\+(\d+))?$/.exec(control) ?? [];
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const text = days ? `${count(Math.round(days / 86400), 'day')} a move`
    : base ? (base < 60 ? `${base} sec` : `${Number((base / 60).toFixed(1))} min`) + (extra ? ` + ${extra} sec` : '') : '';
  return [name, text].filter(Boolean).join(', ');
}

/** "today at 14:32, 12 minutes ago", in the reader's own time zone. */
export function whenText(seconds, now = new Date(), locale = undefined) {
  const ended = new Date(seconds * 1000);
  const time = ended.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((midnight(now) - midnight(ended)) / 86_400_000);
  const day = days <= 0 ? 'today' : days === 1 ? 'yesterday' : ended.toLocaleDateString(locale, { dateStyle: 'medium' });
  const minutes = Math.max(0, Math.round((now - ended) / 60_000));
  const ago = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} minute${minutes === 1 ? '' : 's'} ago`
    : minutes < 24 * 60 ? `${Math.round(minutes / 60)} hour${Math.round(minutes / 60) === 1 ? '' : 's'} ago` : '';
  return [`${day} at ${time}`, ago].filter(Boolean).join(', ');
}
