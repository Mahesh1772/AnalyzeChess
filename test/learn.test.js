import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryFor, newRows } from '../js/learn.js';
import { fingerprintOf } from '../js/history.js';
import { parseGame } from '../js/pgn.js';
import { OPERA } from './helpers.js';

const OTHER = OPERA.replace('Paul Morphy', 'Ann');

test('takes new games only, once each, and skips what is too short or broken', async () => {
  const rows = await newRows([OPERA, OPERA, '1. e4 e5 *', 'nonsense', OTHER], []);
  assert.deepEqual(rows.map((r) => r.white), ['Paul Morphy', 'Ann']);
  const have = [await fingerprintOf(parseGame(OPERA))];
  assert.deepEqual((await newRows([OPERA, OTHER], have)).map((r) => r.white), ['Ann']);
});

test('remembers small things for each account, also without storage', () => {
  const kept = new Map();
  const storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  memoryFor('u1', storage).set('names', ['Ann']);
  memoryFor('u1', storage).set('chesscom', 'ann');
  assert.deepEqual(memoryFor('u1', storage).get('names'), ['Ann']);
  assert.equal(memoryFor('u2', storage).get('names'), undefined);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const memory = memoryFor('u1', blocked);
  memory.set('names', ['Ben']);
  assert.deepEqual(memory.get('names'), ['Ben']);
});
