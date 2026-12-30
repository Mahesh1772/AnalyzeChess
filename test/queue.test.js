import test from 'node:test';
import assert from 'node:assert/strict';
import { gameFrom, reviewQueue, unreviewed } from '../js/queue.js';

const PGN = '[White "Ann"]\n[Black "Ben"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
const rows = (...ids) => ids.map((id) => ({ id, white: 'Ann', black: 'Ben', depth: 0 }));
const until = async (test) => {
  for (let k = 0; k < 400 && !test(); k++) await new Promise((done) => setTimeout(done, 5));
  assert.ok(test(), 'waited too long');
};

/** Engines that answer at once, and a store that notes what it is given. */
function setUp({ pgns = {}, slow = 0, broken = false } = {}) {
  const saved = [];
  const seen = { started: 0, closed: 0, open: 0, most: 0 };
  const engine = {
    async evaluate({ turn }) {
      seen.open++;
      seen.most = Math.max(seen.most, seen.open);
      await new Promise((done) => setTimeout(done, slow));
      seen.open--;
      return { best: turn === 'w' ? 'e2e4' : 'd8h4', lines: [{ score: { cp: 0 }, depth: 5, pv: [turn === 'w' ? 'e2e4' : 'd8h4'] }] };
    },
  };
  const store = {
    open: async (id) => ({ id, pgn: pgns[id] ?? PGN, white_rating: 900, black_rating: null, rating_site: 'lichess' }),
    saveReview: async (id, depth, review) => {
      if (broken) throw new Error('offline');
      saved.push([id, depth, review]);
    },
  };
  const told = [];
  const queue = reviewQueue({
    start: async () => (seen.started++, { engines: [engine], close: () => seen.closed++ }),
    openings: async () => null, onSaved: (row, lessons) => told.push([row.id, lessons.v]),
  });
  return { queue, store, saved, seen, told };
}

test('reviews and saves every game with one set of engines', async () => {
  const { queue, store, saved, seen, told } = setUp();
  queue.add(rows('a', 'b', 'c'), store);
  assert.equal(queue.state.busy, true);
  await until(() => !queue.state.busy);
  assert.deepEqual(saved.map(([id, depth, review]) => [id, depth, review.moves.length]), [['a', 2, 4], ['b', 2, 4], ['c', 2, 4]]);
  assert.deepEqual([seen.started, seen.closed, seen.most], [1, 1, 1]);
  assert.deepEqual(told.map(([id]) => id), ['a', 'b', 'c']);
  assert.deepEqual([queue.state.done, queue.state.left, queue.state.part], [3, 0, 1]);
});

test('a game that cannot be read is skipped', async () => {
  const { queue, store, saved } = setUp({ pgns: { b: 'nonsense' } });
  const { warn } = console;
  console.warn = () => {};
  queue.add(rows('a', 'b', 'c'), store);
  await until(() => !queue.state.busy);
  console.warn = warn;
  assert.deepEqual(saved.map(([id]) => id), ['a', 'c']);
  assert.deepEqual([queue.state.done, queue.state.failed], [2, 1]);
});

test('pausing makes way, and the game in hand starts over', async () => {
  const { queue, store, saved, seen } = setUp({ slow: 4 });
  queue.add(rows('a', 'b'), store);
  await until(() => saved.length === 1 && seen.open === 1);
  queue.pause();
  assert.deepEqual([queue.state.busy, queue.state.left], [false, 1]);
  await until(() => seen.closed === 1);
  assert.equal(saved.length, 1);
  queue.resume();
  await until(() => saved.length === 2 && !queue.state.busy);
  assert.deepEqual([seen.started, seen.closed], [2, 2]);
});

test('stops with a message when a review cannot be saved, and can try again', async () => {
  const { queue, store } = setUp({ broken: true });
  const { warn } = console;
  console.warn = () => {};
  queue.add(rows('a'), store);
  await until(() => !queue.state.busy);
  console.warn = warn;
  assert.match(queue.state.error, /are saved/);
  assert.equal(queue.state.left, 1);
  store.saveReview = async () => {};
  queue.resume();
  await until(() => !queue.state.busy);
  assert.deepEqual([queue.state.error, queue.state.left], [null, 0]);
});

test('a deleted game leaves the line, and the rest go on', async () => {
  const { queue, store, saved } = setUp({ slow: 2 });
  queue.add(rows('a', 'b', 'c'), store);
  await until(() => queue.state.current?.id === 'a');
  queue.drop('a');
  queue.drop('b');
  await until(() => !queue.state.busy && !queue.state.left);
  assert.deepEqual(saved.map(([id]) => id), ['c']);
});

test('uses the ratings kept beside the game', () => {
  const { headers } = gameFrom({ pgn: PGN, white_rating: 900, black_rating: null, rating_site: 'lichess' });
  assert.deepEqual([headers.WhiteElo, headers.BlackElo, headers.RatingSite], ['900', undefined, 'lichess']);
  assert.deepEqual(unreviewed([{ depth: 0 }, { depth: 1 }, { depth: 2 }, { depth: 4 }]).length, 2);
});
