import test from 'node:test';
import assert from 'node:assert/strict';
import { deeperThan, merged } from '../js/rescore.js';
import { DEPTH } from '../js/history.js';
import { parseGame } from '../js/pgn.js';
import { judge } from '../js/review.js';
import { gameAccuracy } from '../js/score.js';

test('only deeper settings are offered', () => {
  assert.deepEqual(deeperThan(DEPTH.early), ['quick', 'thorough', 'maximum']);
  assert.deepEqual(deeperThan(DEPTH.quick), ['thorough', 'maximum']);
  assert.deepEqual(deeperThan(DEPTH.thorough), ['maximum']);
  assert.deepEqual(deeperThan(DEPTH.maximum), []);
});

const game = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
const found = (cp, pass, depth = 10 * pass) => ({ score: { cp }, best: 'a2a3', lines: [{ score: { cp }, depth, pv: ['a2a3'] }], depth, pass });
const nothing = game.plies.map(() => null).concat(null);
const reviewed = (evals, status = 'done') => {
  const moves = judge(game, evals);
  return { evals, moves, accuracy: gameAccuracy(moves, game.plies.map((p) => p.color)), status };
};
const at = (i, value, list = nothing) => list.map((v, k) => (k === i ? value : v));
/** The evaluations after merging, by where they came from. */
const kept = (before, evals) => merged(game, before, evals).evals.map((e, i) => (e === before.evals[i] ? 'old' : 'new'));

test('the first pass changes nothing', () => {
  for (const status of ['done', 'stopped']) {
    const before = reviewed(nothing.map(() => found(20, 1)), status);
    const now = merged(game, before, nothing.map(() => found(-500, 1)));
    for (const part of ['evals', 'moves', 'accuracy']) assert.equal(now[part], before[part]);
  }
});

test('later passes take over one position at a time, with labels and accuracy to match', () => {
  const before = reviewed(nothing.map(() => found(20, 3)));
  const drafts = nothing.map(() => found(0, 1));
  const evals = at(3, found(-900, 2), drafts);
  assert.deepEqual(kept(before, evals), ['old', 'old', 'old', 'new', 'old', 'old', 'old']);
  const now = merged(game, before, evals);
  assert.deepEqual([before.moves[2].label, now.moves[2].label], ['excellent', 'blunder']);
  assert.deepEqual(now.moves, judge(game, now.evals));
  assert.ok(now.accuracy.w < before.accuracy.w);
  assert.deepEqual(now.accuracy, gameAccuracy(now.moves, game.plies.map((p) => p.color)));
  assert.equal(before.evals[3].score.cp, 20, 'the earlier review is left alone');
});

test('a review that was cut short keeps what it had looked at more deeply', () => {
  const evals = at(2, found(50, 3, 24), at(1, found(50, 2, 19), nothing.map(() => found(50, 1, 12))));
  const now = nothing.map(() => found(60, 2, 17));
  assert.deepEqual(kept(reviewed(evals, 'stopped'), now), ['new', 'old', 'old', 'new', 'new', 'new', 'new']);
  assert.deepEqual(kept(reviewed(evals), now), Array(7).fill('new'));
});

test('a position where the game is over stays as it is', () => {
  const mate = parseGame('1. f3 e5 2. g4 Qh4#');
  const over = { score: { mated: 'w' }, best: null, lines: [], depth: 0, pass: 3 };
  const evals = [0, 1, 2, 3].map(() => found(0, 1)).concat(over);
  const moves = judge(mate, evals);
  const before = { evals, moves, accuracy: null, status: 'done' };
  assert.equal(merged(mate, before, [null, null, null, null, { ...over }]).moves, moves);
});
