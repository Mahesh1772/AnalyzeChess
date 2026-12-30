import test from 'node:test';
import assert from 'node:assert/strict';
import { ImportError, recentGames, usernameIn } from '../js/chesscom.js';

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
