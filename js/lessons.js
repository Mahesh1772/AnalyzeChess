// Finds the habits behind someone's mistakes across their games, and picks
// positions to teach and to test them with.
//
// Everything rests on what the reviews already found. Nothing here runs the engine.
import { faultIn } from './ideas.js';
import { materialSwing } from './explain.js';
import { CUTOFFS, mateFor, winFor } from './score.js';

const VERSION = 1;
/** Reviewed games it takes before anything is called a habit. */
export const ENOUGH = 20;
/** Different games a habit has to show up in: at least this many, and one in ten. */
const REPEATS = 4;
/** Only the latest games count, so a habit someone has broken fades away. */
export const LATEST = 100;
/** The most games on each side when the latest are compared with the ones before. */
const STRETCH = 25;
/** The labels that cost at least CUTOFFS.mistake. Inaccuracies are too slight to teach from. */
const COUNTS = new Set(['mistake', 'blunder', 'miss']);
/** A mate further away than this is not something a player simply overlooked. */
const NEAR_MATE = 4;

export const THEMES = {
  loose: {
    title: 'Leaving pieces where they can be taken',
    about: 'You move, and one of your pieces can now simply be taken. Often it is not the piece you moved, but one that lost its defender or was already under attack.',
    habit: 'Before you let go of a piece, look at every capture your opponent has.',
  },
  walked: {
    title: 'Walking into tactics',
    about: 'Your move looks fine by itself, but it gives your opponent a tactic: one move that makes two threats, or a short run of captures that ends in their favour.',
    habit: 'After choosing a move, find your opponent\'s checks, captures and threats against it.',
  },
  missed: {
    title: 'Missing chances to win material',
    about: 'Your opponent left something open and the game moved on. These chances last a single move, so they have to be looked for every time.',
    habit: 'When your opponent has moved, first ask what that move left undefended.',
  },
  mated: {
    title: 'Overlooking checkmate threats',
    about: 'Your opponent gets a short forced checkmate. The usual cause is a plan of your own that takes your eyes off your king.',
    habit: 'Each move, look at the checks your opponent has and where your king could go.',
  },
  mates: {
    title: 'Missing a forced checkmate',
    about: 'You had a short forced checkmate and played something else. When your opponent\'s king is exposed, checks come first.',
    habit: 'When their king is open, go through every check before anything else.',
  },
  // These two hold what the ones above can't explain, by when it happened.
  opening: {
    title: 'Losing ground in the opening',
    about: 'Within the first ten moves you give away a good part of your chances, without simply dropping a piece. The better move is usually a developing one, or it deals with something urgent in the centre.',
    habit: 'In the opening, ask which piece is not playing yet, and whether your king is safe.',
  },
  endgame: {
    title: 'Slipping in endgames',
    about: 'With few pieces left, one quiet move can decide the game. No material goes at once, so the damage is easy to miss.',
    habit: 'In an endgame, compare your king and passed pawns with theirs before every move.',
  },
};
const TACTIC = { fork: 'forks', pin: 'pins', skewer: 'skewers', discovered: 'discovered attacks', double: 'double checks', free: 'undefended pieces' };

// ---- One game ----

/** Queens count as two pieces here, so a queen ending is still an ending. */
function phaseOf(fen) {
  const [board, , , , , number] = fen.split(' ');
  const pieces = (board.match(/[nbr]/gi) ?? []).length + 2 * (board.match(/q/gi) ?? []).length;
  return pieces <= 6 ? 'endgame' : Number(number) <= 10 ? 'opening' : 'middlegame';
}

/** Which habit a mistake belongs to: { theme, tactic }. Null when nothing certain can be said. */
function themeOf({ game, evals, index }) {
  const ply = game.plies[index];
  const [before, after] = [evals[index], evals[index + 1]];
  const me = ply.color;
  const near = (score) => score.mate !== undefined && Math.abs(score.mate) <= NEAR_MATE;
  const [had, has] = [mateFor(before.score), mateFor(after.score)];
  if (had === me && has !== me && near(before.score)) return { theme: 'mates' };
  if (has && has !== me && had !== has && near(after.score)) return { theme: 'mated' };

  const fault = faultIn({ game, evals, index });
  // A pawn is a pity, but not what this habit is about.
  if (fault?.kind === 'loose' && fault.cost >= 2) return { theme: 'loose' };
  if (fault?.kind === 'allowed') return { theme: 'walked', tactic: fault.tactic };
  if (fault?.kind === 'free') return { theme: 'missed', tactic: 'free' };
  if (fault?.kind === 'missed') return { theme: 'missed', tactic: fault.tactic };

  // The same test explain() uses before it says that material was lost or missed.
  const top = before.lines.find((l) => l.pv[0] === before.best) ?? before.lines[0];
  const played = materialSwing(ply.fenBefore, [ply.uci, ...(after.lines[0]?.pv ?? [])], me);
  const best = materialSwing(ply.fenBefore, top?.pv ?? [], me);
  if (!played || !best || played.promotes || best.promotes || best.points - played.points < 2) return null;
  const last = game.plies[index - 1];
  if (last?.captured && top.pv[0].slice(2, 4) === last.to) return null; // A recapture left out is its own story.
  if (played.points <= -2) return { theme: 'walked' };
  return best.points >= 2 ? { theme: 'missed' } : null;
}

/** A position with nothing special in it: several moves are fine, and the player found one. */
function isCalm({ game, evals, moves }, i) {
  const { score, lines } = evals[i];
  const { color, fenBefore, legalMoves, captured } = game.plies[i];
  if (moves[i].label === 'book' || moves[i].loss >= CUTOFFS.good || legalMoves < 15 || captured) return false;
  if (lines.length < 2 || game.plies[i - 1]?.captured || game.plies[i - 1]?.san.endsWith('+')) return false;
  if (phaseOf(fenBefore) === 'opening' || mateFor(score) || mateFor(lines[1].score)) return false;
  const now = winFor(score, color);
  return now >= 35 && now <= 65 && Math.abs(winFor(lines[0].score, color) - winFor(lines[1].score, color)) < CUTOFFS.good;
}

/** What a review has to teach, for both players. Small, so that many games can be read at once. */
export function lessonsOf({ game, evals, moves }) {
  const slips = [];
  const calm = { w: [], b: [] };
  moves.forEach((move, i) => {
    if (!move) return;
    const { color, fenBefore } = game.plies[i];
    if (COUNTS.has(move.label)) {
      const phase = phaseOf(fenBefore);
      const found = themeOf({ game, evals, index: i }) ?? { theme: phase === 'middlegame' ? null : phase };
      slips.push({ i, color, loss: Math.round(move.loss), ...found });
    } else if (calm[color].length < 2 && !(i - calm[color].at(-1) < 10) && isCalm({ game, evals, moves }, i)) {
      calm[color].push(i);
    }
  });
  return { v: VERSION, slips, calm };
}
/** Were these made by this version of the site? */
export const isCurrent = (lessons) => lessons?.v === VERSION;

// ---- Whose games ----

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
/** Everyone in the games, by how many they played, most first. */
export function playersIn(rows) {
  const found = new Map();
  for (const name of rows.flatMap(({ white, black }) => [white, black])) {
    if (!name || /^(\?+|white|black|n\.?n\.?|anonymous)$/i.test(name.trim())) continue;
    const key = name.toLowerCase();
    if (found.has(key)) found.get(key).games++;
    else found.set(key, { name, games: 1 });
  }
  return [...found.values()].sort((a, b) => b.games - a.games);
}
/** The one name that stands out as the owner of these games, or null when it could be either of two. */
export function likelyPlayer(rows) {
  const [first, second] = playersIn(rows);
  return first && first.games >= 2 && first.games > (second?.games ?? 0) ? first.name : null;
}
/** Which side someone played, going by any of their names. Null if neither, or both. */
export function sideIn({ white, black }, names) {
  const [w, b] = [white, black].map((player) => Boolean(player) && names.some((name) => same(name, player)));
  return w === b ? null : w ? 'w' : 'b';
}
/** How a game went for someone: 'won', 'lost' or 'drawn'. Null if they weren't in it, or it has no result. */
export function outcomeOf(row, names) {
  const side = sideIn(row, names);
  if (!side) return null;
  return { '1-0': side === 'w' ? 'won' : 'lost', '0-1': side === 'b' ? 'won' : 'lost', '1/2-1/2': 'drawn' }[row.result] ?? null;
}

/**
 * The games that go when only `room` are kept, the oldest last. Someone's own games go by
 * when they were played. Any others, such as a famous game from 1858, go by when they were
 * saved, and so do games without a date. A row that isn't saved yet counts as saved `now`.
 */
export function oldestOf(rows, names, room, now = new Date().toISOString()) {
  const saved = (row) => row.saved_at ?? now;
  const day = (row) => (sideIn(row, names) && /^\d{4}\.\d\d\.\d\d$/.test(row.played_on ?? '')
    ? row.played_on.replaceAll('.', '-') : saved(row).slice(0, 10));
  return [...rows].sort((a, b) => day(b).localeCompare(day(a)) || saved(b).localeCompare(saved(a))).slice(room);
}

// ---- Habits ----

/** "2025.09.13" sorts as it is. Unknown dates go last. */
const newestFirst = (a, b) => (b.played_on ?? '').localeCompare(a.played_on ?? '');
export const keyOf = ({ id, i }) => `${id}:${i}`;

/**
 * What someone's games say about them. Rows need id, white, black, played_on and lessons.
 *   games     how many of their games could be read, at most LATEST
 *   patterns  habits, the costliest first: { theme, slips, games, cost, common, trend }
 *   others    mistakes that fit no habit
 */
export function report(rows, names) {
  const mine = rows
    .map((row) => ({ ...row, side: sideIn(row, names) }))
    .filter((row) => row.side && isCurrent(row.lessons))
    .sort(newestFirst)
    .slice(0, LATEST);
  const slips = mine.flatMap(({ id, side, lessons }, age) =>
    lessons.slips.filter((s) => s.color === side).map((s) => ({ id, age, ...s })));
  const calm = mine.flatMap(({ id, side, lessons }) => lessons.calm[side].map((i) => ({ id, i, color: side, calm: true })));
  const patterns = Object.keys(THEMES).map((theme) => {
    const found = slips.filter((s) => s.theme === theme);
    return {
      theme,
      slips: found,
      games: new Set(found.map((s) => s.id)).size,
      cost: mine.length ? found.reduce((sum, s) => sum + s.loss, 0) / mine.length : 0,
      common: commonest(found),
      trend: trendOf(found, mine.length),
    };
  }).filter((p) => p.games >= Math.max(REPEATS, mine.length / 10)).sort((a, b) => b.cost - a.cost);
  return { games: mine.length, patterns, calm, others: slips.filter((s) => !s.theme).length };
}

/** The tactic behind most of them, when one really stands out. */
function commonest(slips) {
  const count = {};
  for (const { tactic } of slips) if (tactic) count[tactic] = (count[tactic] ?? 0) + 1;
  const [tactic, times] = Object.entries(count).sort((a, b) => b[1] - a[1])[0] ?? [];
  return times >= 3 && times * 2 >= slips.length ? { name: TACTIC[tactic], times } : null;
}

/** How often it happened in the latest games and in just as many before those. */
function trendOf(slips, games) {
  if (games < ENOUGH) return null;
  const span = Math.min(STRETCH, Math.floor(games / 2));
  return {
    span,
    now: slips.filter((s) => s.age < span).length,
    before: slips.filter((s) => s.age >= span && s.age < 2 * span).length,
  };
}

// ---- A session ----

const DAY = 86_400_000;
/** Days until a missed position comes back, by how often it has been solved since. */
const RETURNS = [1, 3, 7, 21];
const TEACH = 3;
const TEST = 4;

export const noProgress = () => ({ taught: [], tests: {} });

/** What is remembered after an answer. Solved at the first try means it is done with. */
export function answered(progress, key, right, now = Date.now()) {
  const last = progress.tests[key];
  const step = right ? (last ? last.step + 1 : RETURNS.length) : 0;
  return { ...progress, tests: { ...progress.tests, [key]: { step, due: step < RETURNS.length ? now + RETURNS[step] * DAY : null } } };
}

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Positions for one session on a habit: { teach, test }. What is taught is never
 * tested, nor is anything else from the same games. A few calm positions are mixed
 * into the test, because knowing that there is something to find is half the answer.
 */
export function sessionFor({ slips }, calm, progress, { random = Math.random, now = Date.now() } = {}) {
  const taught = new Set(progress.taught);
  const costly = [...slips].sort((a, b) => b.loss - a.loss);
  const seen = (s) => progress.tests[keyOf(s)];
  const onePerGame = (list, without = new Set()) => {
    const games = new Set(without);
    return list.filter((s) => !games.has(s.id) && games.add(s.id));
  };
  // Leave at least twice as many games for the test as are used up here.
  const games = new Set(slips.map((s) => s.id)).size;
  const room = Math.max(1, Math.min(TEACH, Math.floor(games / 3)));
  const fresh = costly.filter((s) => !taught.has(keyOf(s)) && !seen(s));
  const again = costly.filter((s) => taught.has(keyOf(s)));
  const teach = onePerGame([...fresh, ...again]).slice(0, room);

  const used = new Set(teach.map((s) => s.id));
  const open = slips.filter((s) => !taught.has(keyOf(s)) && !used.has(s.id));
  const due = open.filter((s) => seen(s)?.due && seen(s).due <= now).sort((a, b) => seen(a).due - seen(b).due);
  const test = onePerGame([...due, ...shuffled(open.filter((s) => !seen(s)), random)]).slice(0, TEST);
  const quiet = shuffled(calm.filter((c) => !used.has(c.id) && !seen(c)), random).slice(0, Math.floor(test.length / 2));
  return { teach, test: shuffled([...test, ...quiet], random) };
}
