// "My games": what is kept of a game and its review, and the calls that keep it.
// The table and its rules are in supabase/schema.sql.
import { lessonsOf } from './lessons.js';

/** How deep a saved review went. A shallower one never replaces a deeper one. */
export const DEPTH = { none: 0, early: 1, quick: 2, thorough: 3, maximum: 4 };
export const DEPTH_NAME = ['Not reviewed yet', 'Finished early', 'Quick', 'Thorough', 'Maximum'];
export const PAGE = 30;
/** The most games that are looked at together. */
export const MOST = 200;
/** How many games are kept. After that, the oldest make room for new ones, see oldestOf() in lessons.js. */
export const ROOM = 100;
/** Games sent in one request. */
const AT_ONCE = 25;
const VERSION = 1;
const TIMEOUT = 20_000;

/** The same moves by the same players on the same day are the same game, however the PGN is laid out. */
export async function fingerprintOf({ headers, startFen, plies }) {
  const text = JSON.stringify([
    startFen, plies.map((p) => p.uci).join(' '), headers.White ?? '', headers.Black ?? '', headers.Date ?? '',
  ]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The game itself, as a row. Ratings are the ones the review used, which may have been typed in. */
export async function rowFor(pgn, game) {
  const { headers } = game;
  const text = (value, most) => value?.slice(0, most) || null;
  const rating = (value) => (/^\d{3,4}$/.test(value ?? '') ? Number(value) : null);
  return {
    fingerprint: await fingerprintOf(game),
    pgn,
    white: text(headers.White, 200),
    black: text(headers.Black, 200),
    white_rating: rating(headers.WhiteElo),
    black_rating: rating(headers.BlackElo),
    rating_site: headers.RatingSite ?? null,
    result: text(game.result, 10),
    played_on: text(headers.Date, 20),
  };
}

const round = (n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : null);

/**
 * `evals` is enough to show the review again. `moves` is there to be searched across games,
 * and `lessons` is what the "Learn from your games" part needs to know about all of them.
 */
export function packReview({ game, evals, moves, accuracy, opening }) {
  return {
    v: VERSION,
    accuracy: accuracy && { w: round(accuracy.w), b: round(accuracy.b) },
    opening,
    moves: moves.map((m, i) => ({
      san: game.plies[i].san, color: game.plies[i].color, label: m.label, loss: round(m.loss), best: m.best,
    })),
    lessons: lessonsOf({ game, evals, moves }),
    evals: evals.map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l, pv: l.pv.join(' ') })) })),
  };
}

/** The evaluations of a saved review, or null if this version of the site can't read it. */
export function unpackEvals(review, { plies }) {
  if (review?.v !== VERSION || review.evals?.length !== plies.length + 1) return null;
  return review.evals.map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l, pv: l.pv.split(' ') })) }));
}

/** Every call throws when it fails. Nobody reaches rows that aren't theirs: the database sees to that. */
export function historyOf(client) {
  const games = () => client.from('games');
  const send = async (request) => {
    const { data, error } = await request.abortSignal(AbortSignal.timeout(TIMEOUT));
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  };
  return {
    /** Keep a game, and its review if there is one. Saving the same game again updates it. */
    async save(row, depth = DEPTH.none, review = null) {
      const [{ id }] = await send(games()
        .upsert({ ...row, saved_at: new Date().toISOString() }, { onConflict: 'user_id,fingerprint' }).select('id'));
      if (review) await send(games().update({ depth, review }).eq('id', id).lte('depth', depth));
    },
    /** Keep many games that have no review yet. The first one ends up on top of the list. */
    async saveMany(rows, now = Date.now()) {
      // Oldest first, so that whatever makes it before a failure is a stretch without gaps.
      const dated = rows.map((row, i) => ({ ...row, saved_at: new Date(now - i).toISOString() })).reverse();
      for (let i = 0; i < dated.length; i += AT_ONCE) {
        await send(games().upsert(dated.slice(i, i + AT_ONCE), { onConflict: 'user_id,fingerprint' }));
      }
    },
    /** One page, newest first, without the bulky parts. */
    async list(from = 0) {
      const rows = await send(games()
        .select('id, white, black, result, played_on, depth, accuracy:review->accuracy, opening:review->opening->>name')
        .order('saved_at', { ascending: false }).order('id').range(from, from + PAGE));
      return { rows: rows.slice(0, PAGE), more: rows.length > PAGE };
    },
    /** The latest games with what they have to teach, but without their reviews. */
    overview: () => send(games()
      .select('id, fingerprint, white, black, played_on, saved_at, depth, lessons:review->lessons')
      .order('saved_at', { ascending: false }).order('id').range(0, MOST - 1)),
    /** A review for a game that is already kept. Its place in the list stays the same. */
    saveReview: (id, depth, review) => send(games().update({ depth, review }).eq('id', id).lte('depth', depth)),
    async open(id) {
      const [row] = await send(games().select('*').eq('id', id));
      if (!row) throw new Error('This game is no longer there.');
      return row;
    },
    remove: (id) => send(games().delete().eq('id', id)),
    removeMany: (ids) => send(games().delete().in('id', ids)),
    // The database wants a condition on every delete. This one is true of all rows.
    removeAll: () => send(games().delete().gte('depth', 0)),
  };
}
