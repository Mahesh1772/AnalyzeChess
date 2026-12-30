// Plain-English reasons for each label. Every claim here is read off the
// engine's own lines (mates, material won or lost), never guessed. What a move
// does on the board is worked out in ideas.js.
import { Chess } from '../vendor/chess.js/chess.js';
import { ideaOf, purposeOf } from './ideas.js';
import { VALUE } from './tactics.js';
import { title } from './labels.js';
import { formatScore, isError, mateFor, winFor } from './score.js';

const SIDE = { w: 'White', b: 'Black' };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
const NUMBER = ['no', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const other = (color) => (color === 'w' ? 'b' : 'w');

/** Play engine moves from a position. Stops quietly at anything unplayable. */
export function playLine(fen, ucis, limit = 10) {
  const chess = new Chess(fen);
  const out = [];
  for (const uci of ucis.slice(0, limit)) {
    let move;
    try {
      move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      break;
    }
    const [, , , , , number] = move.before.split(' ');
    out.push({
      san: move.san,
      uci,
      color: move.color,
      moveNumber: Number(number),
      fen: move.after,
      captured: move.captured,
      promotion: move.promotion,
      to: move.to,
    });
  }
  return out;
}

function countPieces(fen) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) {
    const type = ch.toLowerCase();
    if (type in count.w) count[ch === type ? 'b' : 'w'][type]++;
  }
  return count;
}

/**
 * Material change for `side` along a line, measured at the last moment where
 * no capture is hanging in the air. Null when the line never settles.
 */
export function materialSwing(fen, ucis, side, limit = 9) {
  const line = playLine(fen, ucis, limit + 1);
  let settled = -1;
  for (let k = 0; k < Math.min(line.length, limit); k++) {
    const next = line[k + 1];
    const quiet = next
      ? !next.captured && !next.promotion
      : !new Chess(line[k].fen).moves({ verbose: true }).some((m) => m.to === line[k].to && m.captured);
    if (quiet) settled = k;
  }
  if (settled < 0) return null;
  const used = line.slice(0, settled + 1);
  const start = countPieces(fen);
  const end = countPieces(line[settled].fen);
  const foe = other(side);
  const lost = {};
  const won = {};
  let points = 0;
  for (const type of Object.keys(start.w)) {
    const mine = end[side][type] - start[side][type];
    const theirs = end[foe][type] - start[foe][type];
    points += (mine - theirs) * VALUE[type];
    const net = mine - theirs;
    if (net < 0) lost[type] = -net;
    if (net > 0) won[type] = net;
  }
  return { points, lost, won, promotes: used.some((m) => m.promotion) };
}

function listPieces(pieces) {
  const parts = ['q', 'r', 'b', 'n', 'p']
    .filter((t) => pieces[t])
    .map((t) => `${NUMBER[pieces[t]] ?? pieces[t]} ${NAME[t]}${pieces[t] > 1 ? 's' : ''}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');
}

const trade = (main, back) => listPieces(main) + (listPieces(back) ? ` for ${listPieces(back)}` : '');

/** "winning for White (+4.2)" */
export function describeScore(score) {
  const mating = mateFor(score);
  const text = formatScore(score);
  if (score.mated) return `checkmate (${text})`;
  if (mating) return `a forced mate for ${SIDE[mating]} (${text})`;
  const size = Math.abs(score.cp);
  const who = SIDE[score.cp > 0 ? 'w' : 'b'];
  if (size < 50) return `about equal (${text})`;
  if (size < 120) return `slightly better for ${who} (${text})`;
  if (size < 300) return `clearly better for ${who} (${text})`;
  return `winning for ${who} (${text})`;
}

export function describeChange(before, after) {
  const from = describeScore(before);
  const to = describeScore(after);
  const words = (text) => text.replace(/ \(.*/, '');
  if (words(from) === words(to) && before.cp !== undefined && after.cp !== undefined) {
    if (Math.abs(after.cp) < 50) return `The position stays about equal (${formatScore(before)} to ${formatScore(after)}).`;
    const leader = SIDE[after.cp > 0 ? 'w' : 'b'];
    const grows = Math.abs(after.cp) > Math.abs(before.cp);
    return `${leader}'s advantage ${grows ? 'grows' : 'shrinks'} from ${formatScore(before)} to ${formatScore(after)}.`;
  }
  return `The position goes from ${from} to ${to}.`;
}

const sanOf = (fen, uci) => (uci ? playLine(fen, [uci])[0]?.san : null);

/**
 * @returns {{ idea: string|null, reasons: string[], aloud: string[], better: object[]|null, reply: object[] }}
 *   `idea` is one sentence on what the move does, to be read just before the reasons.
 *   `aloud` is the reasons worth hearing: the ones that add something to the label.
 *   `better` is the engine's line instead of the move, `reply` what follows the move.
 */
export function explain({ game, evals, moves, index }) {
  const ply = game.plies[index];
  const move = moves[index];
  const before = evals[index];
  const after = evals[index + 1];
  const me = ply.color;
  const foe = other(me);
  const top = before.lines.find((l) => l.pv[0] === before.best) ?? before.lines[0];
  const bestLine = playLine(ply.fenBefore, top?.pv ?? []);
  const reply = playLine(ply.fenAfter, after.lines[0]?.pv ?? []);
  const bestSan = bestLine[0]?.san;
  const better = before.best && before.best !== ply.uci ? bestLine : null;
  const idea = ideaOf({ game, evals, moves, index });
  const reasons = [];
  const aloud = [];
  const say = (text) => {
    reasons.push(text);
    aloud.push(text);
  };
  /** For the screen only: heard right after the label, as in "is a book move", it says nothing new. */
  const show = (text) => reasons.push(text);
  const previous = index > 0 ? moves[index - 1] : null;
  const foeSlipped = previous && ['mistake', 'blunder', 'miss'].includes(previous.label);
  const slip = foeSlipped && title(previous.label).toLowerCase();
  const second = before.lines.find((l) => l.pv[0] !== before.best);

  if (after.score.mated) {
    say('Checkmate.');
  } else if (move.label === 'book') {
    show('A known opening move.');
  } else if (move.label === 'forced') {
    show('The only legal move.');
  } else if (move.label === 'brilliant') {
    if (mateFor(after.score) === me) {
      say(`A sound sacrifice: taking the ${NAME[move.offered]} does not save ${SIDE[foe]}.`);
    } else {
      say(`A sound sacrifice. ${SIDE[foe]} can win a ${NAME[move.offered]}, yet the position is ${describeScore(after.score)}.`);
    }
    if (move.best === ply.uci && second) sayRunnerUp();
  } else if (move.label === 'great') {
    sayRunnerUp();
    if (foeSlipped) say(`It takes advantage of ${SIDE[foe]}'s ${slip}.`);
  } else if (move.label === 'best') {
    const gap = second ? winFor(top.score, me, move.curve) - winFor(second.score, me, move.curve) : 0;
    if (gap >= 10) {
      sayRunnerUp();
    } else {
      show("The engine's first choice.");
    }
    if (foeSlipped) say(`It takes advantage of ${SIDE[foe]}'s ${slip}.`);
  } else if (move.label === 'excellent') {
    show(`Practically as good as the engine's first choice, ${bestSan}.`);
  } else if (move.label === 'good') {
    show('A reasonable move.');
    say(`${bestSan} was a little stronger.`);
  }

  const allowsMate = !after.score.mated && mateFor(after.score) === foe && mateFor(before.score) !== foe;
  if (allowsMate && !isError(move.label)) {
    say(`${SIDE[me]} was already losing, and ${SIDE[foe]} can now force checkmate in ${Math.abs(after.score.mate)}.`);
  }

  if (isError(move.label)) {
    explainError();
    if (foeSlipped) say(`${SIDE[foe]}'s previous move was a ${slip}, so this was the chance to punish it.`);
    say(describeChange(before.score, after.score));
  }
  return { idea, reasons, aloud, better, reply };

  function sayRunnerUp() {
    const san = sanOf(ply.fenBefore, second.pv[0]);
    // Only "the only good move" if everything else gives up any advantage.
    const lead = winFor(second.score, me) <= 55 ? 'The only good move here.' : 'The strongest move by a clear margin.';
    say(`${lead} After the next best, ${san}, the position is ${describeScore(second.score)}.`);
  }

  /** What the better move does, unless the move played does the same. */
  function betterBecause() {
    // Both take the same piece, or both only answer the check: nothing to tell them apart by.
    if (!top || (ply.captured && bestLine[0]?.to === ply.to)) return null;
    const purpose = (uci, line, score) =>
      purposeOf({ fen: ply.fenBefore, uci, line, score, earlier: game.plies.slice(0, index) });
    const best = purpose(top.pv[0], top.pv.slice(1), top.score);
    if (!best || best.kind === 'leavesCheck') return null;
    if (best.noun && idea?.toLowerCase().includes(best.noun.toLowerCase())) return null;
    if (best.does === purpose(ply.uci, after.lines[0]?.pv ?? [], after.score)?.does) return null;
    return best.does.replace(/^castles and /, '');
  }

  function explainError() {
    const had = mateFor(before.score);
    const has = mateFor(after.score);
    if (has === foe && had !== foe) {
      const count = Math.abs(after.score.mate);
      say(`This lets ${SIDE[foe]} force checkmate in ${count}, starting with ${reply[0]?.san}.`);
      return;
    }
    if (had === me && has !== me) {
      say(`${SIDE[me]} had a forced checkmate in ${Math.abs(before.score.mate)}, starting with ${bestSan}.`);
      return;
    }
    const played = materialSwing(ply.fenBefore, [ply.uci, ...(after.lines[0]?.pv ?? [])], me);
    const best = materialSwing(ply.fenBefore, top?.pv ?? [], me);
    const comparable = played && best && best.points - played.points >= 2;
    const last = game.plies[index - 1];
    const wasCapture = last && last.san.includes('x');
    if (comparable && bestLine[0]?.captured && wasCapture && bestLine[0].to === last.to) {
      say(`It skips the recapture ${bestSan}.`);
    } else if (comparable && played.points <= -2 && !played.promotes) {
      say(`${SIDE[me]} ends up losing ${trade(played.lost, played.won)} after ${reply[0]?.san}.`);
    } else if (comparable && played.points <= -2) {
      say(`It lets ${SIDE[foe]} come out ahead by promoting a pawn, starting with ${reply[0]?.san}.`);
    } else if (comparable && best.points >= 2 && !best.promotes) {
      say(`It misses ${bestSan}, which wins ${trade(best.won, best.lost)}.`);
    } else {
      const purpose = betterBecause();
      say(purpose ? `${bestSan} was better: it ${purpose}.` : `${bestSan} was better.`);
      if (reply[0]) say(`${SIDE[foe]}'s strongest answer now is ${reply[0].san}.`);
    }
  }
}
