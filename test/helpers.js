import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Engine } from '../js/engine.js';
import { openingBook } from '../js/openings.js';
import { Chess } from '../vendor/chess.js/chess.js';

const script = fileURLToPath(new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url));

/** The same engine file the site uses, run by Node instead of a Web Worker. */
export async function nodeEngine(path = script, options) {
  const child = spawn(process.execPath, [path]);
  const engine = new Engine({
    send: (command) => child.stdin.write(`${command}\n`),
    onLine: (fn) => {
      let rest = '';
      child.stdout.on('data', (chunk) => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        lines.forEach((l) => fn(l.trim()));
      });
    },
    onError: (fn) => child.on('error', fn),
    close: () => child.kill(),
  });
  await engine.start(options);
  return engine;
}

export const book = openingBook(
  JSON.parse(readFileSync(new URL('../data/openings.json', import.meta.url), 'utf8')),
);

export const OPERA = `[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

/** A one-move game in the shape the page uses for moves tried on the board. */
export function setup(fen, san, { line = '', best = null, label = 'best', before = { cp: 0 }, after = { cp: 0 }, last = null } = {}) {
  const chess = new Chess(fen);
  const plies = [];
  for (const move of [last, san].filter(Boolean)) {
    const legalMoves = chess.moves().length;
    const m = chess.move(move);
    plies.push({
      index: plies.length, san: m.san, uci: m.lan, from: m.from, to: m.to, captured: m.captured, promotion: m.promotion,
      color: m.color, moveNumber: Number(m.before.split(' ')[5]), fenBefore: m.before, fenAfter: m.after, legalMoves,
    });
  }
  const ply = plies.at(-1);
  const lans = (start, sans) => {
    const board = new Chess(start);
    return sans.split(' ').filter(Boolean).map((s) => board.move(s).lan);
  };
  const reply = lans(ply.fenAfter, line);
  const top = best ? lans(ply.fenBefore, best) : [ply.uci, ...reply];
  const evals = [
    { score: before, best: top[0], lines: [{ score: before, pv: top }] },
    { score: after, best: reply[0] ?? null, lines: reply.length ? [{ score: after, pv: reply }] : [] },
  ];
  if (last) evals.unshift(null);
  const moves = plies.map(() => null);
  moves[moves.length - 1] = { label, loss: 0, curve: 0.00368, best: top[0], offered: null };
  return { game: { plies }, evals, moves, index: plies.length - 1 };
}
