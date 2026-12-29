import test from 'node:test';
import assert from 'node:assert/strict';
import { keepOnce, planFor, startedOnly } from '../js/loader.js';

test('runs fewer engines on small devices', () => {
  const plan = (kind, cores, memory, threads = false) => {
    const { copies, threads: each } = planFor(kind, { cores, memory, threads });
    return `${copies}x${each}`;
  };
  assert.equal(plan('compact', 12, 8), '6x1');
  assert.equal(plan('compact', 12, 4), '4x1');
  assert.equal(plan('compact', 8, 2), '2x1');
  assert.equal(plan('compact', 1, 8), '1x1');
  assert.equal(plan('full', 12, 8), '2x1');
  assert.equal(plan('full', 12, 4), '1x1');
  // With threads allowed, one full-strength engine shares its memory between them.
  assert.equal(plan('full', 12, 8, true), '1x6');
  assert.equal(plan('full', 32, 8, true), '1x8');
  assert.equal(plan('full', 12, 4, true), '1x3');
  assert.equal(plan('full', 2, 8, true), '1x1');
  assert.equal(plan('compact', 12, 8, true), '6x1');
});

test('a download carries on for the next game', async () => {
  let loads = 0;
  let tell;
  let finish;
  const get = keepOnce((progress) => {
    loads++;
    tell = progress;
    return new Promise((resolve) => (finish = resolve));
  });
  const leaving = new AbortController();
  const seen = { first: [], second: [] };
  const first = get((p) => seen.first.push(p), leaving.signal);
  tell(0.4);
  leaving.abort(new Error('left'));
  await assert.rejects(first, /left/);
  const second = get((p) => seen.second.push(p));
  tell(0.8);
  finish('engine');
  assert.equal(await second, 'engine');
  assert.equal(await get(() => {}), 'engine');
  assert.equal(loads, 1);
  assert.deepEqual(seen, { first: [0.4], second: [0.4, 0.8] });
});

test('a failed download can be tried again', async () => {
  let loads = 0;
  const get = keepOnce(async () => {
    if (++loads === 1) throw new Error('offline');
    return 'engine';
  });
  await assert.rejects(get(() => {}), /offline/);
  assert.equal(await get(() => {}), 'engine');
});

test('carries on when some engines cannot start', async () => {
  const closed = [];
  const fake = (name, works) => ({
    name,
    start: async () => {
      if (!works) throw new Error('out of memory');
    },
    close: () => closed.push(name),
  });
  const working = await startedOnly([fake('a', true), fake('b', false), fake('c', true)]);
  assert.deepEqual(working.map((e) => e.name), ['a', 'c']);
  assert.deepEqual(closed, ['b']);
  await assert.rejects(startedOnly([fake('d', false)]), /out of memory/);
});
