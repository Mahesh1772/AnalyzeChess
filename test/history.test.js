import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGame, withRatings } from '../js/pgn.js';
import { judge } from '../js/review.js';
import { gameAccuracy } from '../js/score.js';
import { DEPTH, fingerprintOf, historyOf, packReview, PAGE, rowFor, unpackEvals } from '../js/history.js';
import { OPERA } from './helpers.js';

const MATE = '[White "Ann"]\n[Black "Ben"]\n[Date "2025.09.13"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';

test('the same game pasted differently is the same game', async () => {
  const same = MATE.replace('1. f3 e5 2. g4', '1. f3 {[%clk 0:09:58]} 1... e5 2. g4 $4').replaceAll('\n', '\r\n');
  const id = await fingerprintOf(parseGame(MATE));
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(await fingerprintOf(parseGame(same)), id);
  for (const other of [MATE.replace('Ann', 'Cat'), MATE.replace('09.13', '09.14'), MATE.replace('1. f3 e5', '1. f3 e6')]) {
    assert.notEqual(await fingerprintOf(parseGame(other)), id);
  }
});

test('a row holds the ratings the review used', async () => {
  const row = await rowFor(MATE, withRatings(parseGame(MATE), { white: 1200, black: null, site: 'lichess' }));
  assert.deepEqual(
    [row.white, row.black, row.white_rating, row.black_rating, row.rating_site, row.result, row.played_on],
    ['Ann', 'Ben', 1200, null, 'lichess', '0-1', '2025.09.13'],
  );
  const bare = await rowFor('1. e4 *', parseGame('1. e4 *'));
  assert.deepEqual([bare.white, bare.white_rating, bare.rating_site, bare.played_on], [null, null, null, null]);
});

test('a saved review comes back exactly', () => {
  const game = parseGame(OPERA);
  const evals = game.plies.map((p, i) => ({
    score: { cp: i * 7 - 40 }, best: p.uci, depth: 20, pass: 2,
    lines: [{ score: { cp: i * 7 - 40 }, depth: 20, pv: [p.uci, 'a7a6'] }, { score: { mate: -3 }, depth: 19, pv: ['h2h3'] }],
  }));
  evals.push({ score: { mated: 'b' }, best: null, lines: [], depth: 0, pass: 3 });
  const moves = judge(game, evals);
  const accuracy = gameAccuracy(moves, game.plies.map((p) => p.color));
  const saved = JSON.parse(JSON.stringify(packReview({ game, evals, moves, accuracy, opening: { eco: 'C41', name: 'Philidor Defense' } })));
  assert.deepEqual(unpackEvals(saved, game), evals);
  assert.equal(saved.moves.length, 33);
  assert.deepEqual([saved.moves[0].san, saved.moves[0].color, saved.moves[0].label], ['e4', 'w', moves[0].label]);
  assert.equal(unpackEvals({ ...saved, v: 99 }, game), null);
  assert.equal(unpackEvals(saved, parseGame(MATE)), null);
  assert.equal(unpackEvals(null, game), null);
});

/** Stands in for the Supabase client: notes every call and hands out the answers in order. */
function fakeClient(...answers) {
  const calls = [];
  const request = new Proxy({}, {
    get: (_, name) => (...args) => {
      if (name === 'abortSignal') return Promise.resolve(answers.shift());
      calls.push([name, ...args]);
      return request;
    },
  });
  return { calls, from: (table) => (calls.push(['from', table]), request) };
}

test('a review only replaces one that is not deeper', async () => {
  const client = fakeClient({ data: [{ id: 'g1' }] }, { data: null });
  await historyOf(client).save({ pgn: 'x' }, DEPTH.quick, { v: 1 });
  assert.deepEqual(client.calls.find(([name]) => name === 'upsert')[2], { onConflict: 'user_id,fingerprint' });
  assert.deepEqual(client.calls.slice(-3), [['update', { depth: 2, review: { v: 1 } }], ['eq', 'id', 'g1'], ['lte', 'depth', 2]]);
});

test('a game without a review leaves an earlier review alone', async () => {
  const client = fakeClient({ data: [{ id: 'g1' }] });
  await historyOf(client).save({ pgn: 'x' });
  assert.ok(!client.calls.some(([name]) => name === 'update'));
  const [, sent] = client.calls.find(([name]) => name === 'upsert');
  assert.ok(!('depth' in sent) && !('review' in sent));
});

test('a review carries its lessons, and can be saved without moving the game up the list', async () => {
  const game = parseGame(MATE);
  const evals = [0, 0, 0].map((cp) => ({ score: { cp }, best: 'e2e4', depth: 9, lines: [{ score: { cp }, depth: 9, pv: ['e2e4'] }], pass: 2 }));
  evals.push({ score: { mate: -1 }, best: 'd8h4', depth: 9, lines: [{ score: { mate: -1 }, depth: 9, pv: ['d8h4'] }], pass: 2 });
  evals.push({ score: { mated: 'w' }, best: null, lines: [], depth: 0, pass: 3 });
  const { lessons } = packReview({ game, evals, moves: judge(game, evals), accuracy: null, opening: null });
  assert.deepEqual(lessons.slips.map((s) => [s.i, s.color, s.theme]), [[2, 'w', 'mated']]);

  const client = fakeClient({ data: null });
  await historyOf(client).saveReview('g1', DEPTH.quick, { v: 1 });
  assert.deepEqual(client.calls.slice(1), [['update', { depth: 2, review: { v: 1 } }], ['eq', 'id', 'g1'], ['lte', 'depth', 2]]);
});

test('many games are kept in a few requests, the first one on top', async () => {
  const client = fakeClient({ data: null }, { data: null }, { data: null });
  await historyOf(client).saveMany(Array.from({ length: 60 }, (_, i) => ({ fingerprint: `f${i}` })), 1_000_000);
  const sent = client.calls.filter(([name]) => name === 'upsert').map(([, rows]) => rows);
  assert.deepEqual(sent.map((rows) => rows.length), [25, 25, 10]);
  assert.equal(sent[0][0].fingerprint, 'f59', 'oldest first');
  const newest = sent.flat().sort((a, b) => b.saved_at.localeCompare(a.saved_at));
  assert.deepEqual(newest.map((r) => r.fingerprint).slice(0, 3), ['f0', 'f1', 'f2']);
  assert.ok(sent.flat().every((r) => !('depth' in r) && !('review' in r)));
});

test('removes exactly the games it is told to', async () => {
  const client = fakeClient({ data: null });
  await historyOf(client).removeMany(['a', 'b']);
  assert.deepEqual(client.calls.slice(1), [['delete'], ['in', 'id', ['a', 'b']]]);
});

test('lists a page at a time and passes on failures', async () => {
  const rows = Array.from({ length: PAGE + 1 }, (_, id) => ({ id }));
  const page = await historyOf(fakeClient({ data: rows })).list();
  assert.deepEqual([page.rows.length, page.more], [PAGE, true]);
  assert.equal((await historyOf(fakeClient({ data: rows.slice(0, 3) })).list()).more, false);
  await assert.rejects(historyOf(fakeClient({ error: { message: 'no', code: '42501' } })).list(), { message: 'no', code: '42501' });
  await assert.rejects(historyOf(fakeClient({ data: [] })).open('gone'));
});
