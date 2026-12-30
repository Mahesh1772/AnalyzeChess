import test from 'node:test';
import assert from 'node:assert/strict';
import { gamesOf, ImportError, outcomeFor, paceOf, recentGames, usernameIn, whenText } from '../js/chesscom.js';

const API = 'https://api.chess.com/pub/player/ann/games/';
const game = (pgn, more = {}) => ({ pgn, rules: 'chess', time_class: 'rapid', ...more });

/** Stands in for Chess.com. Fails the test if two requests are ever open at once. */
function site(pages) {
  const asked = [];
  let open = 0;
  return {
    asked,
    fetch: async (url) => {
      assert.equal(open++, 0, 'one request at a time');
      asked.push(url);
      await new Promise((done) => setTimeout(done, 1));
      open--;
      const page = pages[url];
      return typeof page === 'number' || !page
        ? { ok: false, status: page ?? 404 } : { ok: true, status: 200, json: async () => structuredClone(page) };
    },
  };
}
const months = (...names) => ({ archives: names.map((m) => API + m) });

test('reads a name out of what was typed', () => {
  for (const text of ['Ann_1', ' @Ann_1 ', 'https://www.chess.com/member/Ann_1', 'https://chess.com/member/Ann_1?ref=x']) {
    assert.equal(usernameIn(text), 'Ann_1');
  }
  for (const text of ['', 'a', 'ann smith', '../ann', 'https://example.com/ann']) assert.equal(usernameIn(text), null);
});

test('takes the newest games first and stops when it has enough', async () => {
  const { asked, fetch } = site({
    [`${API}archives`]: months('2026/10', '2026/11', '2026/12'),
    [`${API}2026/12`]: { games: [game('d1'), game('d2')] },
    [`${API}2026/11`]: { games: [game('n1'), game('n2')] },
  });
  assert.deepEqual(await recentGames('Ann', { count: 3, fetch }), ['d2', 'd1', 'n2']);
  assert.equal(asked.length, 3); // October was not needed.
});

test('leaves out variants, set-up positions, bullet and games that are not wanted', async () => {
  const pages = {
    [`${API}archives`]: months('2026/12'),
    [`${API}2026/12`]: { games: [
      game('ok'), game('960', { rules: 'chess960' }), game('fast', { time_class: 'bullet' }),
      game('odds', { initial_setup: '8/8/8/8/8/8/8/K6k w - - 0 1' }), game(undefined), game('have'),
    ] },
  };
  const wanted = async (pgn) => pgn !== 'have';
  assert.deepEqual(await recentGames('ann', { fetch: site(pages).fetch, wanted }), ['ok']);
  assert.deepEqual(await recentGames('ann', { fetch: site(pages).fetch, wanted, bullet: true }), ['fast', 'ok']);
});

test('says what went wrong in words', async () => {
  const failing = (status) => recentGames('ann', { fetch: site({ [`${API}archives`]: status }).fetch });
  await assert.rejects(failing(404), (err) => err instanceof ImportError && /no player/.test(err.message));
  await assert.rejects(failing(429), /too many requests/);
  await assert.rejects(failing(500), /did not answer/);
  const { warn } = console;
  console.warn = () => {};
  await assert.rejects(recentGames('ann', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), /could not be reached/);
  console.warn = warn;
});

test('stops when asked to, and never follows an address that leads elsewhere', async () => {
  const stopper = new AbortController();
  stopper.abort();
  const fetch = async (_, { signal }) => { signal.throwIfAborted(); };
  await assert.rejects(recentGames('ann', { fetch, signal: stopper.signal }), { name: 'AbortError' });
  const { asked, fetch: get } = site({ [`${API}archives`]: { archives: ['https://example.com/2026/12'] } });
  assert.deepEqual(await recentGames('ann', { fetch: get }), []);
  assert.equal(asked.length, 1);
});

test('goes back one game at a time, by when they ended, and only reads a month it gets to', async () => {
  const { asked, fetch } = site({
    [`${API}archives`]: months('2026/11', '2026/12'),
    // A daily game that began long ago can end last without being last in the list.
    [`${API}2026/12`]: { games: [game('slow', { end_time: 300 }), game('fast', { end_time: 200, time_class: 'bullet' })] },
    [`${API}2026/11`]: { games: [game('old', { end_time: 100 })] },
  });
  const games = gamesOf('Ann', { fetch });
  const next = async () => (await games.next()).value?.pgn;
  assert.deepEqual([await next(), await next()], ['slow', 'fast']);
  assert.equal(asked.length, 2);
  assert.deepEqual([await next(), await next()], ['old', undefined]);
});

test('says how a game ended, from the side of the one who asks', () => {
  const played = (w, b) => ({ white: { username: 'Ann', result: w }, black: { username: 'Ben', result: b } });
  assert.equal(outcomeFor(played('win', 'checkmated'), 'ann'), 'You won by checkmate');
  assert.equal(outcomeFor(played('win', 'timeout'), 'BEN'), 'You lost on time');
  assert.equal(outcomeFor(played('repetition', 'repetition'), 'ann'), 'Draw by repetition');
  assert.equal(outcomeFor(played('win', 'something new'), 'ann'), 'You won');
});

test('says how fast a game was', () => {
  const pace = (time_class, time_control) => paceOf({ time_class, time_control });
  assert.equal(pace('rapid', '600'), 'Rapid, 10 min');
  assert.equal(pace('blitz', '180+2'), 'Blitz, 3 min + 2 sec');
  assert.equal(pace('bullet', '30'), 'Bullet, 30 sec');
  assert.equal(pace('daily', '1/259200'), 'Daily, 3 days a move');
  assert.equal(pace('rapid', '?'), 'Rapid');
});

test('says when a game ended', () => {
  const now = new Date(2026, 11, 30, 15, 0);
  const when = (...at) => whenText(new Date(2026, ...at).getTime() / 1000, now, 'en-GB');
  assert.equal(when(11, 30, 14, 48), 'today at 14:48, 12 minutes ago');
  assert.equal(when(11, 30, 13, 55), 'today at 13:55, 1 hour ago');
  assert.equal(when(11, 30, 15, 0), 'today at 15:00, just now');
  assert.equal(when(11, 29, 23, 0), 'yesterday at 23:00, 16 hours ago');
  assert.equal(when(11, 2, 9, 5), '2 Dec 2026 at 9:05');
  assert.equal(when(11, 30, 15, 1), 'today at 15:01, just now', 'their clock may be ahead of ours');
});
