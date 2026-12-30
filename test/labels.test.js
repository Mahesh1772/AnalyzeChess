import test from 'node:test';
import assert from 'node:assert/strict';
import { phrase, title } from '../js/labels.js';
import { LABELS } from '../js/score.js';
import { explain } from '../js/explain.js';
import { setup } from './helpers.js';

test('every label has a name and a phrase', () => {
  for (const label of LABELS) assert.ok(title(label) && phrase(label).startsWith('is '), label);
  assert.deepEqual(['brilliant', 'great', 'miss'].map(title), ['Masterpiece', 'Clutch', 'Missed chance']);
  assert.equal(phrase('miss'), 'is a missed chance');
});

test('explanations use the name people see, not the key', () => {
  const data = setup('4k3/8/8/4q3/8/5N2/8/6K1 w - - 0 40', 'Nxe5', { best: 'Nxe5', last: null });
  data.game.plies.unshift({ ...data.game.plies[0], color: 'b' });
  data.evals.unshift(null);
  data.moves.unshift({ label: 'miss', loss: 12 });
  const { reasons } = explain({ ...data, index: 1 });
  assert.ok(reasons.includes('It takes advantage of Black\'s missed chance.'), reasons.join(' '));
});
