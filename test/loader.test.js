import test from 'node:test';
import assert from 'node:assert/strict';
import { copiesFor, startedOnly } from '../js/loader.js';

test('runs fewer engines on small devices', () => {
  assert.equal(copiesFor('compact', 12, 8), 6);
  assert.equal(copiesFor('compact', 12, 4), 4);
  assert.equal(copiesFor('compact', 8, 2), 2);
  assert.equal(copiesFor('compact', 1, 8), 1);
  assert.equal(copiesFor('full', 12, 8), 2);
  assert.equal(copiesFor('full', 12, 4), 1);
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
