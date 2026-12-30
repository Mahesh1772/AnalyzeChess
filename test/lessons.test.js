import test from 'node:test';
import assert from 'node:assert/strict';
import { answered, keyOf, lessonsOf, likelyPlayer, noProgress, oldestOf, outcomeOf, playersIn, report, sessionFor, sideIn, THEMES } from '../js/lessons.js';
import { setup } from './helpers.js';

/** The habit that one bad move is filed under. */
function themeOf(fen, san, about) {
  const data = setup(fen, san, { label: 'blunder', ...about });
  const [slip] = lessonsOf(data).slips;
  return [slip.theme, slip.tactic];
}

test('files a mistake under what went wrong', () => {
  // The knight leaves the queen without its defender.
  assert.deepEqual(themeOf('4k3/8/8/3r4/3Q4/5N2/8/4K3 w - - 0 30', 'Nh4', {
    line: 'Rxd4', best: 'Qxd5', before: { cp: 1200 }, after: { cp: -600 },
  }), ['loose', undefined]);
  // There was a fork of king and rook.
  assert.deepEqual(themeOf('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 40', 'Kd2', {
    line: 'Ra2+ Kd3', best: 'Nc7+ Kd7 Nxa8', before: { cp: 300 }, after: { cp: -300 },
  }), ['missed', 'fork']);
  // Only a pawn goes, so it is not about loose pieces.
  assert.notEqual(themeOf('4k3/8/8/8/8/1b6/2P5/3NK3 w - - 0 30', 'Nb2', {
    line: 'Bxc2', best: 'cxb3', before: { cp: 500 }, after: { cp: 100 },
  })[0], 'loose');
  // The king walks into a fork.
  assert.deepEqual(themeOf('4k3/8/8/8/3n4/8/5K2/R7 w - - 0 40', 'Ke1', {
    line: 'Nc2+ Kd2 Nxa1', best: 'Ke3', before: { cp: 100 }, after: { cp: -400 },
  }), ['walked', 'fork']);
  // Nothing is won or lost at once. All there is to go by is when it happened.
  const quiet = { best: 'Kf2', before: { cp: 100 }, after: { cp: -200 } };
  assert.deepEqual(themeOf('4k3/4p3/8/8/8/8/4P3/6K1 w - - 0 40', 'Kh1', quiet), ['endgame', undefined]);
});

test('files mates by who had them, unless they were too far off to be seen', () => {
  const back = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30';
  assert.deepEqual(themeOf(back, 'h3', { line: 'h6', best: 'Ra8#', before: { mate: 1 }, after: { cp: 0 } }), ['mates', undefined]);
  const far = themeOf(back, 'h3', { line: 'h6', best: 'Kf1', before: { mate: 12 }, after: { cp: 0 } });
  assert.notEqual(far[0], 'mates');
  assert.deepEqual(themeOf('r5k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30', 'Rd7', {
    line: 'Ra1+ Rd1 Rxd1#', best: 'h3', before: { cp: 0 }, after: { mate: -2 },
  }), ['mated', undefined]);
});

test('only mistakes that cost enough are kept', () => {
  const data = setup('4k3/8/8/8/8/8/4P3/4K3 w - - 0 30', 'Kd1', { label: 'inaccuracy' });
  assert.deepEqual(lessonsOf(data).slips, []);
  assert.deepEqual(lessonsOf({ ...data, moves: [null] }).slips, [], 'not judged yet');
});

const row = (id, white, black, slips = [], calm = []) => ({
  id, white, black, played_on: `2026.01.${String(id).padStart(2, '0')}`, lessons: { v: 1, slips, calm: { w: calm, b: [] } },
});

test('works out whose games these are', () => {
  const rows = [row(1, 'Ann', 'Ben'), row(2, 'Cat', 'ann'), row(3, 'Ann', '?'), row(4, 'White', 'Black')];
  assert.deepEqual(playersIn(rows)[0], { name: 'Ann', games: 3 });
  assert.equal(playersIn(rows).length, 3);
  assert.equal(likelyPlayer(rows), 'Ann');
  assert.equal(likelyPlayer([row(1, 'Ann', 'Ben'), row(2, 'Ben', 'Ann')]), null, 'two friends who only play each other');
  assert.equal(likelyPlayer([row(1, 'Ann', 'Ben')]), null);
  assert.equal(likelyPlayer([]), null);
  assert.equal(sideIn(rows[1], ['ANN']), 'b');
  assert.equal(sideIn(rows[0], ['Zoe']), null);
  assert.equal(sideIn(rows[0], ['Ann', 'Ben']), null, 'both names are theirs');
});

test('says how a game went for its player', () => {
  const game = (result) => ({ white: 'Ann', black: 'Ben', result });
  assert.deepEqual(['1-0', '0-1', '1/2-1/2', '*', null].map((r) => outcomeOf(game(r), ['ann'])), ['won', 'lost', 'drawn', null, null]);
  assert.deepEqual(['1-0', '0-1'].map((r) => outcomeOf(game(r), ['Ben'])), ['lost', 'won']);
  assert.equal(outcomeOf(game('1-0'), ['Zoe']), null);
  assert.equal(outcomeOf(game('1-0'), []), null, 'nobody has said who they are');
});

test('the oldest games go first: own ones by when they were played, others by when they were saved', () => {
  const at = (id, white, played_on, saved_at) => ({ id, white, black: 'Ben', played_on, saved_at });
  const rows = [
    at('old, saved last', 'Ann', '2025.01.01', '2026-06-03T00:00:00Z'),
    at('new, saved first', 'Ann', '2026.05.01', '2026-06-01T00:00:00Z'),
    at('famous', 'Morphy', '1858.11.02', '2026-06-02T00:00:00Z'),
    at('no date', 'Ann', '2026.??.??', '2026-04-01T00:00:00Z'),
    at('not saved yet', 'Ann', '2026.05.02', undefined),
  ];
  const gone = (room) => oldestOf(rows, ['ann'], room, '2026-06-04T00:00:00Z').map((r) => r.id);
  assert.deepEqual(gone(0), ['famous', 'not saved yet', 'new, saved first', 'no date', 'old, saved last']);
  assert.deepEqual(gone(4), ['old, saved last']);
  assert.deepEqual(gone(5), []);
  assert.deepEqual(gone(100), []);
  const day = [at('early', 'Ann', '2026.05.01', '2026-06-01T00:00:00Z'), at('late', 'Ann', '2026.05.01', '2026-06-01T00:00:01Z')];
  assert.deepEqual(oldestOf(day, ['Ann'], 1).map((r) => r.id), ['early'], 'same day: the one saved first');
});

const slip = (i, theme, loss = 20, more = {}) => ({ i, color: 'w', theme, loss, ...more });

test('a habit needs several games, and the costliest comes first', () => {
  const rows = Array.from({ length: 20 }, (_, k) => row(k + 1, 'Ann', 'Ben', [
    ...(k < 6 ? [slip(10, 'loose', 15)] : []),
    ...(k < 5 ? [slip(20, 'missed', 40, { tactic: 'fork' })] : []),
    ...(k < 3 ? [slip(30, 'mated', 90)] : []), // Costly, but only in three games.
    ...(k === 0 ? [slip(40, null), { ...slip(41, 'loose', 99), color: 'b' }] : []),
  ]));
  const { games, patterns, others } = report(rows, ['ann']);
  assert.deepEqual([games, others], [20, 1]);
  assert.deepEqual(patterns.map((p) => [p.theme, p.games, p.cost]), [['missed', 5, 10], ['loose', 6, 4.5]]);
  assert.deepEqual(patterns[0].common, { name: 'forks', times: 5 });
  assert.equal(patterns[1].common, null);
  // They all happened in the ten games before the latest ten.
  assert.deepEqual(patterns[1].trend, { span: 10, now: 0, before: 6 });
});

test('with more games, a habit has to show up more often', () => {
  const rows = (n, hits) => Array.from({ length: n }, (_, k) => ({
    ...row(1, 'Ann', 'Ben', k < hits ? [slip(10, 'loose')] : []), id: k, played_on: `2026.01.01 ${String(999 - k)}`,
  }));
  const habits = (n, hits) => report(rows(n, hits), ['Ann']).patterns.length;
  assert.deepEqual([habits(20, 3), habits(20, 4), habits(40, 4)], [0, 1, 1]);
  assert.deepEqual([habits(100, 9), habits(100, 10)], [0, 1]);
  const all = report(rows(130, 30), ['Ann']);
  assert.equal(all.games, 100, 'only the latest count');
  assert.deepEqual(all.patterns[0].trend, { span: 25, now: 25, before: 5 });
});

test('games of others, and lessons from another version, are left out', () => {
  const old = { ...row(3, 'Ann', 'Ben'), lessons: { v: 0 } };
  assert.equal(report([row(1, 'Ann', 'Ben'), row(2, 'Cat', 'Ben'), old, { ...row(4, 'Ann', 'Ben'), lessons: null }], ['Ann']).games, 1);
});

const many = (n, theme = 'loose') => Array.from({ length: n }, (_, k) => ({ id: `g${k}`, ...slip(10, theme, 10 + k) }));
const calm = Array.from({ length: 6 }, (_, k) => ({ id: `c${k}`, i: 30, color: 'w', calm: true }));

test('never tests what was taught, or another moment of the same game', () => {
  const slips = [...many(9), ...many(9).map((s) => ({ ...s, i: 50 }))];
  for (let round = 0; round < 50; round++) {
    const { teach, test: asked } = sessionFor({ slips }, calm, noProgress());
    assert.deepEqual([teach.length, asked.length], [3, 6]);
    assert.equal(asked.filter((s) => s.calm).length, 2);
    const all = [...teach, ...asked].map((s) => s.id);
    assert.equal(new Set(all).size, all.length);
  }
});

test('keeps most of a small set for the test', () => {
  const { teach, test: asked } = sessionFor({ slips: many(4) }, [], noProgress());
  assert.deepEqual([teach.length, asked.length], [1, 3]);
});

test('missed positions come back later, solved ones do not', () => {
  const slips = many(6);
  const [now, day] = [1_000_000, 86_400_000];
  let progress = { ...noProgress(), taught: [keyOf(slips[5]), keyOf(slips[4])] };
  for (const [n, right] of [[0, false], [1, true], [2, true], [3, true]]) progress = answered(progress, keyOf(slips[n]), right, now);
  const ids = (at) => sessionFor({ slips }, [], progress, { now: at }).test.map((s) => s.id);
  assert.deepEqual(ids(now), []);
  assert.deepEqual(ids(now + day), ['g0']);
  progress = answered(progress, keyOf(slips[0]), true, now + day);
  assert.deepEqual(ids(now + 3 * day), []);
  assert.deepEqual(ids(now + 4 * day), ['g0'], 'three days after it was solved');
  for (let k = 0; k < 3; k++) progress = answered(progress, keyOf(slips[0]), true, now);
  assert.equal(progress.tests[keyOf(slips[0])].due, null, 'solved often enough');
});

test('every habit has its words', () => {
  for (const { title, about, habit } of Object.values(THEMES)) assert.ok(title && about && habit.endsWith('.'));
});
