import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const css = new URL('../css/pieces.css', import.meta.url);

test('every piece set is complete', () => {
  const text = readFileSync(css, 'utf8');
  const files = [...text.matchAll(/url\((.+?)\)/g)].map((m) => m[1]);
  assert.equal(new Set(files).size, 3 * 12);
  for (const file of files) assert.ok(existsSync(new URL(file, css)), file);
});
