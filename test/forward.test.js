import test from 'node:test';
import assert from 'node:assert/strict';
import { fastForward, paceFor } from '../js/forward.js';

/** Timers that only go off when told to. */
function clock() {
  let waiting = null;
  return {
    setTimeout: (fn) => ((waiting = fn), 1),
    clearTimeout: () => (waiting = null),
    tick() {
      const fn = waiting;
      waiting = null;
      fn?.();
      return Boolean(fn);
    },
  };
}
function run(from, to, extra = {}) {
  const timers = clock();
  const seen = [];
  const forward = fastForward(from, to, { show: (at) => seen.push(at), done: () => seen.push('done'), timers, ...extra });
  return { timers, seen, forward };
}

test('shows every move on the way, then says it has arrived', () => {
  const { timers, seen } = run(3, 6);
  while (timers.tick());
  assert.deepEqual(seen, [4, 5, 6, 'done']);
});

test('stops where it is, or goes straight to the end', () => {
  const stopped = run(0, 5);
  stopped.timers.tick();
  stopped.forward.stop();
  stopped.forward.finish();
  while (stopped.timers.tick());
  assert.deepEqual(stopped.seen, [1]);

  const hurried = run(0, 5);
  hurried.timers.tick();
  hurried.forward.finish();
  hurried.forward.finish();
  while (hurried.timers.tick());
  assert.deepEqual(hurried.seen, [1, 5, 'done']);
});

test('arrives by itself when there is nothing to play', () => {
  const { timers, seen } = run(4, 4);
  timers.tick();
  assert.deepEqual(seen, ['done']);
});

test('a long way goes faster, within limits', () => {
  assert.ok(paceFor(1) <= 320 && paceFor(20) < paceFor(5) && paceFor(300) >= 70);
});
