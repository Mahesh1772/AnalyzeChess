// Rebuilds data/openings.json from https://github.com/lichess-org/chess-openings
// Usage: node tools/build-openings.mjs <folder with a.tsv ... e.tsv>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from '../vendor/chess.js/chess.js';
import { positionKey } from '../js/openings.js';

const folder = process.argv[2];
const named = {};
const path = new Set();
for (const volume of 'abcde') {
  const rows = readFileSync(join(folder, `${volume}.tsv`), 'utf8').trim().split(/\r?\n/).slice(1);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const chess = new Chess();
    chess.loadPgn(pgn);
    const keys = chess.history({ verbose: true }).map((m) => positionKey(m.after));
    named[keys.pop()] = `${eco} ${name}`;
    keys.forEach((k) => path.add(k));
  }
}
for (const key of Object.keys(named)) path.delete(key);
const out = new URL('../data/openings.json', import.meta.url);
writeFileSync(out, JSON.stringify({ named, path: [...path] }));
console.log(`${Object.keys(named).length} named positions, ${path.size} on the way to them`);
