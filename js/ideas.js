// One short sentence on what a move does: "Forks the king on e8 and the rook on a8."
//
// The engine only gives scores and lines, so the words come from the board.
// Everything said here is checked against the position, and anything about
// winning something is also checked against the engine's own line. When nothing
// can be shown to be true, the answer is null.
import { Chess } from '../vendor/chess.js/chess.js';
import { materialSwing, playLine } from './explain.js';
import { isError, mateFor, winFor } from './score.js';
import { VALUE } from './tactics.js';

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SIDE = { w: 'White', b: 'Black' };
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STEPS = {
  n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
  b: DIAGONAL,
  r: STRAIGHT,
  q: [...STRAIGHT, ...DIAGONAL],
  k: [...STRAIGHT, ...DIAGONAL],
};
const SLIDES = new Set(['b', 'r', 'q']);
const LONGEST = 96;
const other = (color) => (color === 'w' ? 'b' : 'w');

// ---- A small board ----
// 64 cells from a1 to h8. Asking "what if" thousands of times is too slow with
// full move generation, and here either side can be asked at any moment.

const at = (square) => square.charCodeAt(0) - 97 + (square.charCodeAt(1) - 49) * 8;
const fileOf = (cell) => cell % 8;
const rankOf = (cell) => cell >> 3;
const squareName = (cell) => 'abcdefgh'[fileOf(cell)] + (rankOf(cell) + 1);
/** Rank counted from a player's own side, 1 to 8. */
const rankFor = (cell, color) => (color === 'w' ? rankOf(cell) + 1 : 8 - rankOf(cell));
const CENTRE = ['d4', 'e4', 'd5', 'e5'].map(at);

function readBoard(fen) {
  const cells = new Array(64).fill(null);
  fen.split(' ')[0].split('/').forEach((row, i) => {
    let file = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') file += Number(ch);
      else cells[(7 - i) * 8 + file++] = { type: ch.toLowerCase(), color: ch === ch.toLowerCase() ? 'b' : 'w' };
    }
  });
  return cells;
}

/** Squares a piece attacks or defends. Lines stop at the first piece, whoever owns it. */
function reach(cells, from) {
  const { type, color } = cells[from];
  const steps = type === 'p' ? [[1, color === 'w' ? 1 : -1], [-1, color === 'w' ? 1 : -1]] : STEPS[type];
  const found = [];
  for (const [df, dr] of steps) {
    let file = fileOf(from) + df;
    let rank = rankOf(from) + dr;
    while (file >= 0 && file < 8 && rank >= 0 && rank < 8) {
      const cell = rank * 8 + file;
      found.push(cell);
      if (cells[cell] || !SLIDES.has(type)) break;
      file += df;
      rank += dr;
    }
  }
  return found;
}

function piecesOf(cells, color) {
  const found = [];
  for (let i = 0; i < 64; i++) if (cells[i]?.color === color) found.push(i);
  return found;
}

const attackersOf = (cells, target, color) => piecesOf(cells, color).filter((i) => reach(cells, i).includes(target));
const kingOf = (cells, color) => cells.findIndex((p) => p?.type === 'k' && p.color === color);
const inCheck = (cells, color) => attackersOf(cells, kingOf(cells, color), other(color)).length > 0;

/** The board after a move, with en passant, castling and promotion. */
function play(cells, from, to, promotion) {
  const next = cells.slice();
  const piece = cells[from];
  if (piece.type === 'p' && fileOf(from) !== fileOf(to) && !cells[to]) next[rankOf(from) * 8 + fileOf(to)] = null;
  if (piece.type === 'k' && Math.abs(fileOf(from) - fileOf(to)) === 2) {
    const [corner, beside] = to > from ? [to + 1, to - 1] : [to - 2, to + 1];
    next[beside] = next[corner];
    next[corner] = null;
  }
  const promotes = piece.type === 'p' && rankFor(to, piece.color) === 8;
  next[to] = promotes ? { type: promotion ?? 'q', color: piece.color } : piece;
  next[from] = null;
  return next;
}

/** Pieces that may legally capture on a square. A pinned piece may not. */
const takersOf = (cells, target, color) =>
  attackersOf(cells, target, color).filter((from) => !inCheck(play(cells, from, target), color));

/** What a capture wins if the other side takes back whenever that pays. Can be negative. */
function takeWith(cells, from, to) {
  const next = play(cells, from, to);
  const promoted = next[to].type !== cells[from].type ? VALUE.q - VALUE.p : 0;
  return VALUE[cells[to].type] + promoted - Math.max(0, bestTake(next, to, other(cells[from].color)) ?? 0);
}

/** The same for a side's cheapest capture on a square. Null when nothing can capture there. */
function bestTake(cells, target, color) {
  const takers = takersOf(cells, target, color);
  if (!takers.length) return null;
  return takeWith(cells, takers.reduce((a, b) => (VALUE[cells[b].type] < VALUE[cells[a].type] ? b : a)), target);
}

const canWin = (cells, target, color) => (bestTake(cells, target, color) ?? 0) > 0;
/** Something a side can capture without losing by it, so whatever it threatens is easily met. */
const canRemove = (cells, target, color) => (bestTake(cells, target, color) ?? -1) >= 0;

/** Squares strictly between two on the same line, or null when they share none. */
function between(a, b) {
  const df = fileOf(b) - fileOf(a);
  const dr = rankOf(b) - rankOf(a);
  if (a === b || (df && dr && Math.abs(df) !== Math.abs(dr))) return null;
  const step = Math.sign(df) + 8 * Math.sign(dr);
  const found = [];
  for (let i = a + step; i !== b; i += step) found.push(i);
  return found;
}

const material = (cells, color) =>
  piecesOf(cells, color).reduce((sum, i) => sum + (cells[i].type === 'k' ? 0 : VALUE[cells[i].type]), 0);

// ---- Words ----

const list = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);
const the = (cells, cell) => `the ${NAME[cells[cell].type]} on ${squareName(cell)}`;
const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}.`;
const inMoves = (count) => (count === 1 ? 'next move' : `within ${count} moves`);

/** Two facts in one sentence, or the more telling one when both would run too long. */
function join(action, effect) {
  if (!action || !effect) return action ?? effect;
  // No need to name the same piece twice: "away from the bishop on e7 and attacks the bishop on e7".
  const repeats = action.about && effect.does.includes(action.about);
  const both = `${(action.about && !repeats ? null : action.brief) ?? action.does} and ${effect.does}`;
  if (both.length > LONGEST) return effect.strong || !action.strong ? effect : action;
  return { ...action, ...effect, does: both, strong: action.strong || effect.strong };
}

// ---- What a move does ----

/** Everything about one move that the detectors share. */
function look({ fen, uci, line = [], earlier = [], score = null }) {
  const previous = earlier.at(-1) ?? null;
  const cells = readBoard(fen);
  const from = at(uci.slice(0, 2));
  const to = at(uci.slice(2, 4));
  const { type, color: me } = cells[from];
  const after = play(cells, from, to, uci[4]);
  const castles = type === 'k' && Math.abs(fileOf(from) - fileOf(to)) === 2;
  const foe = other(me);
  // After castling it is the rook that has something new to look at.
  const actor = castles ? (to > from ? to - 1 : to + 1) : to;
  return {
    fen, uci, line, previous, earlier, cells, after, from, to, type, me, foe, castles, actor,
    moveNumber: Number(fen.split(' ')[5]),
    captured: cells[to]?.type ?? (type === 'p' && fileOf(from) !== fileOf(to) ? 'p' : null),
    checkers: attackersOf(after, kingOf(after, foe), me),
    checkedBy: attackersOf(cells, kingOf(cells, me), foe),
    // A piece that can simply be taken threatens nothing.
    safe: !canRemove(after, actor, foe),
    losing: Boolean(score) && mateFor(score) === foe,
    ahead: (behind) => behind >= 2 && score && winFor(score, me) >= 60 ? ' while ahead in material' : '',
  };
}

/** Points won by the engine's line, leaving out what only takes back the opponent's last capture. */
function netGain(f) {
  const swing = materialSwing(f.fen, [f.uci, ...f.line], f.me);
  if (!swing) return null;
  const { captured, promotion } = f.previous ?? {};
  return swing.points - (captured ? VALUE[captured] : 0) - (promotion ? VALUE[promotion] - VALUE.p : 0);
}

/** Does the moved piece go on to capture one of these very pieces in the engine's line? */
function goesOnToTake(f, targets) {
  let cells = f.after;
  let mover = f.actor;
  for (const [i, uci] of f.line.slice(0, 4).entries()) {
    const from = at(uci.slice(0, 2));
    const to = at(uci.slice(2, 4));
    if (!cells[from]) return false;
    if (i % 2) {
      if (from === mover && targets.some((t) => cells[to] && cells[to] === f.after[t])) return true;
      if (from === mover) mover = to;
    } else if (to === mover) {
      return false;
    }
    cells = play(cells, from, to, uci[4]);
  }
  return false;
}

/** Can `from` really win what stands on `target`, given a free move? */
const threatens = (cells, from, target) =>
  !inCheck(play(cells, from, target), cells[from].color) && takeWith(cells, from, target) > 0;

const targetsOf = (cells, from) =>
  reach(cells, from)
    .filter((t) => cells[t] && cells[t].color !== cells[from].color)
    .filter((t) => cells[t].type === 'k' || threatens(cells, from, t))
    .sort((a, b) => VALUE[cells[b].type] - VALUE[cells[a].type]);

/** Opposing pieces lined up behind one another as seen by the moved piece: [front, back]. */
function linedUp(cells, from) {
  const { type, color } = cells[from];
  if (!SLIDES.has(type)) return [];
  const pairs = [];
  for (const front of reach(cells, from)) {
    if (!cells[front] || cells[front].color === color) continue;
    const without = cells.slice();
    without[front] = null;
    const back = reach(without, from).find(
      (t) => cells[t] && cells[t].color !== color && between(from, t)?.includes(front),
    );
    if (back === undefined) continue;
    const real = cells[back].type === 'k' || threatens(without, from, back);
    if (real) pairs.push([front, back]);
  }
  return pairs;
}

/** Forks, pins, skewers and uncovered attacks, best first. */
function tacticOf(f) {
  const { after, cells, actor, from, me, foe, checkers } = f;
  if (checkers.length > 1) {
    return {
      kind: 'double', strong: true, noun: 'a double check',
      does: `gives a double check with ${list(checkers.map((c) => the(after, c)))}`,
    };
  }
  // Seen from the square the piece left, were these already under attack?
  const hadBefore = f.castles ? [] : targetsOf(cells, from);
  const targets = f.safe ? targetsOf(after, actor) : [];
  const fresh = targets.some((t) => !hadBefore.includes(t));
  const big = targets.filter((t) => after[t].type !== 'p');
  if (big.length > 1 && fresh && goesOnToTake(f, big) && (netGain(f) ?? 0) >= 0) {
    const both = list(big.slice(0, 3).map((t) => the(after, t)));
    return { kind: 'fork', strong: true, does: `forks ${both}`, noun: `a fork of ${both}` };
  }

  const pairs = f.safe ? linedUp(after, actor) : [];
  const skewer = pairs.find(([front, back]) =>
    after[back].type !== 'k' && after[back].type !== 'p' && VALUE[after[front].type] > VALUE[after[back].type]
    && targets.includes(front) && goesOnToTake(f, [front, back]));
  if (skewer) {
    const [front, back] = skewer.map((t) => the(after, t));
    return {
      kind: 'skewer', strong: true,
      does: `skewers ${front} and ${back} behind it`, noun: `a skewer of ${front} and ${back}`,
    };
  }

  if (checkers.length && checkers[0] !== actor) {
    return {
      kind: 'discovered', strong: true, noun: `a discovered check from ${the(after, checkers[0])}`,
      does: `uncovers a check from ${the(after, checkers[0])}`,
    };
  }

  const samePin = (from, [front, back]) => linedUp(cells, from).some(([a, b]) => a === front && b === back);
  const pin = pairs.find((pair) =>
    after[pair[0]].type !== 'p' && VALUE[after[pair[1]].type] > VALUE[after[pair[0]].type]
    // Pinned by another piece already, so this one adds nothing by it.
    && !piecesOf(cells, me).some((i) => i !== from && samePin(i, pair)));
  if (pin) {
    const [front, back] = pin.map((t) => the(after, t));
    if (!f.castles && samePin(from, pin)) return { kind: 'keepsPin', does: `keeps ${front} pinned to ${back}` };
    return { kind: 'pin', strong: true, does: `pins ${front} to ${back}`, noun: `a pin of ${front} to ${back}` };
  }

  if (!f.castles) {
    for (const s of piecesOf(after, me)) {
      if (s === actor || !SLIDES.has(after[s].type) || canRemove(after, s, foe)) continue;
      const hit = targetsOf(after, s).find((t) =>
        after[t].type !== 'p' && between(s, t)?.includes(from) && !canWin(cells, t, me));
      if (hit !== undefined) {
        return {
          kind: 'discovered', strong: true, noun: `a discovered attack on ${the(after, hit)}`,
          does: `uncovers an attack on ${the(after, hit)} by ${the(after, s)}`,
        };
      }
    }
  }
  return null;
}

/** Plain attacks by the moved piece on things that could not be won before. */
function attackOf(f) {
  const { after, cells, actor, me, type, line } = f;
  // It may be there for the taking, but the engine finds something more urgent.
  const ignored = line[0] && line[0].slice(2, 4) !== squareName(actor);
  if (!f.safe && !ignored) return null;
  const targets = targetsOf(after, actor)
    .filter((t) => after[t].type !== 'k' && !canWin(cells, t, me))
    .filter((t) => f.safe || VALUE[after[t].type] > VALUE[after[actor].type])
    .filter((t) => type !== 'p' || after[t].type !== 'p');
  if (!targets.length) return null;
  // Pawns are only worth a mention when nothing bigger is attacked or taken.
  if (after[targets[0]].type === 'p' && f.captured && f.captured !== 'p') return null;
  const main = after[targets[0]].type === 'p' ? targets : targets.filter((t) => after[t].type !== 'p');
  const what = list(main.slice(0, 2).map((t) => the(after, t)));
  return { kind: 'attack', does: `attacks ${what}${type === 'p' ? ' with the pawn' : ''}` };
}

/** Something that can now be won because the moved piece backs up another. */
function supportOf(f) {
  if (!f.safe || f.captured || f.checkers.length || f.checkedBy.length) return null;
  const { cells, after, me, foe } = f;
  const won = piecesOf(after, foe).filter((t) =>
    after[t].type !== 'k' && canWin(after, t, me) && !canWin(cells, t, me)
    && !takersOf(after, t, me).some((i) => canRemove(after, i, foe)));
  if (!won.length) return null;
  const target = won.reduce((a, b) => (VALUE[after[b].type] > VALUE[after[a].type] ? b : a));
  return { kind: 'threat', does: `threatens to win ${the(after, target)}` };
}

/** Checkmates the side to move can give at once, as "Qxf7#". */
function matesIn1(fen, color) {
  const parts = fen.split(' ');
  // Giving one side an extra move only makes sense if the other is not in check.
  if (parts[1] !== color) {
    if (inCheck(readBoard(fen), other(color))) return [];
    parts[1] = color;
    parts[3] = '-';
  }
  return new Chess(parts.join(' ')).moves().filter((san) => san.endsWith('#'));
}
const mateSquare = (san) => /([a-h][1-8])(?:=[QRBN])?#$/.exec(san)?.[1];

/** Threats against the player that the move deals with. */
function defenceOf(f) {
  const { cells, after, actor, to, from, me, foe } = f;
  // A check only puts threats off, so nothing is known to be dealt with yet.
  if (f.checkedBy.length || f.checkers.length) return null;
  const threat = matesIn1(f.fen, foe).map(mateSquare).find(Boolean);
  if (threat && !matesIn1(fenAfter(f), foe).length) {
    return { kind: 'stopsMate', strong: true, does: `stops the threat of checkmate on ${threat}` };
  }
  let best = null;
  for (const p of piecesOf(cells, me)) {
    if (p === from || cells[p].type === 'k' || !after[p] || after[p].color !== me) continue;
    const risk = bestTake(cells, p, foe) ?? 0;
    if (risk <= 0 || canWin(after, p, foe)) continue;
    const attackers = takersOf(cells, p, foe);
    const blocked = attackers.find((a) => between(a, p)?.includes(to) && SLIDES.has(cells[a].type));
    // Taking the attacker says it all already.
    if (attackers.includes(to)) continue;
    const guard = attackersOf(after, p, me).find((i) => i === actor || (between(i, p)?.includes(from) && i !== to));
    let does;
    if (guard === actor) does = `defends ${the(cells, p)}`;
    else if (blocked !== undefined) does = `shields ${the(cells, p)} from ${the(cells, blocked)}`;
    else if (guard !== undefined) does = `lets ${the(after, guard)} defend ${the(cells, p)}`;
    else continue;
    if (!best || risk > best.risk) best = { kind: 'defends', does, risk };
  }
  return best;
}

function fenAfter(f) {
  const [move] = playLine(f.fen, [f.uci]);
  return move.fen;
}

function captureOf(f) {
  const { cells, after, from, to, captured, type, me, foe, previous, earlier, line } = f;
  if (!captured) return null;
  const square = squareName(to);
  const enPassant = !cells[to];
  const prize = enPassant ? 'the pawn' : the(cells, to);
  const answer = bestTake(after, to, foe);
  const back = line[0]?.slice(2, 4) === square;
  const won = VALUE[captured] - Math.max(0, answer ?? 0);

  const takesChecker = f.checkedBy.length === 1 && f.checkedBy[0] === to;
  if (f.checkedBy.length && type === 'k' && !takesChecker) {
    const brief = 'moves the king out of check';
    return { kind: 'leavesCheck', does: `${brief}, taking ${prize}`, brief };
  }
  if (previous?.captured && previous.to === square) {
    const lost = previous.captured;
    let detail = '';
    if (won >= VALUE[captured]) {
      if (lost === captured) detail = `, trading ${NAME[lost]}s`;
      else if (VALUE[lost] === VALUE[captured]) detail = `, trading a ${NAME[lost]} for a ${NAME[captured]}`;
      else if (VALUE[captured] > VALUE[lost] && netGain(f) >= 1) {
        detail = `, winning a ${NAME[captured]} for a ${NAME[lost]}`;
      }
    }
    // "takes back on f3, trading knights and attacks ..." would not be a sentence.
    return { kind: 'takesBack', does: `takes back on ${square}${detail}`, brief: `takes back on ${square}` };
  }
  if (takesChecker) {
    return { kind: 'takes', does: `takes the checking ${NAME[captured]} on ${square}` };
  }
  // Paid for earlier, when the opponent took on this square, so nothing is won now.
  const arrived = earlier.findLastIndex((p) => p.to === square);
  const paid = VALUE[earlier[arrived]?.captured] >= VALUE[captured];
  if (paid && arrived >= earlier.length - 3) return { kind: 'takesBack', does: `recaptures ${prize}` };
  const net = netGain(f) ?? 0;
  // Something for nothing, unless the engine's line shows it being paid for later.
  const verb = !f.losing && !paid && net >= Math.max(1, VALUE[captured] - 1) ? 'wins' : 'takes';
  if (answer === null) {
    const strong = verb === 'wins' && captured !== 'p';
    if (enPassant) {
      return { kind: 'takes', does: `${verb} the pawn on ${squareName(rankOf(from) * 8 + fileOf(to))} en passant` };
    }
    if (!attackersOf(after, to, foe).length) {
      return { kind: 'free', strong, does: `${verb} the undefended ${NAME[captured]} on ${square}`, noun: prize };
    }
    return { kind: 'takes', strong, does: `${verb} ${prize}` };
  }
  if (VALUE[captured] > VALUE[type]) {
    if (won >= 1 && net >= 1 && !paid) {
      const does = back ? `wins a ${NAME[captured]} for a ${NAME[type]}` : `wins ${prize}`;
      return { kind: 'takes', strong: true, does };
    }
    return { kind: 'takes', does: `takes ${prize}` };
  }
  if (VALUE[captured] === VALUE[type] && back && !f.uci[4]) {
    if (type === 'p') return { kind: 'trade', does: `trades pawns on ${square}` };
    const ahead = previous?.captured ? '' : f.ahead(material(cells, me) - material(cells, foe));
    const what = type === captured ? `${NAME[type]}s` : `the ${NAME[type]} for ${prize}`;
    return { kind: 'trade', does: `trades ${what}${ahead}` };
  }
  if (back && won <= -1) return { kind: 'gives', does: `gives up a ${NAME[type]} for a ${NAME[captured]}` };
  if (won >= 1 && net >= 1 && !back && !paid) return { kind: 'takes', does: `wins ${prize}` };
  return { kind: 'takes', does: enPassant ? 'takes the pawn en passant' : `takes ${prize}` };
}

/** A piece given up on purpose, with what the engine plays once it is taken. */
function sacrificeIn(f) {
  const { line, after, to, type, foe } = f;
  if (type === 'p' || type === 'k' || line[0]?.slice(2, 4) !== squareName(to) || !line[1]) return null;
  if ((bestTake(after, to, foe) ?? 0) - (f.captured ? VALUE[f.captured] : 0) < 2) return null;
  const [taken, follow] = playLine(fenAfter(f), line.slice(0, 2));
  if (!follow || !(follow.captured || /[+#]/.test(follow.san))) return null;
  return { kind: 'offer', strong: true, does: `offers the ${NAME[type]}: ${taken.san} is met by ${follow.san}` };
}

/** The first half of a sentence: what kind of move this is. */
function actionOf(f) {
  const { cells, after, from, to, type, me, foe } = f;
  if (f.uci[4]) return { kind: 'promotes', strong: true, does: `promotes to a ${NAME[f.uci[4]]}` };
  if (f.captured) return captureOf(f);
  if (f.checkedBy.length) {
    if (type === 'k') return { kind: 'leavesCheck', does: 'moves the king out of check' };
    const brief = 'blocks the check';
    return { kind: 'leavesCheck', does: `${brief} from ${the(cells, f.checkedBy[0])}`, brief };
  }
  if (f.castles) return { kind: 'castles', plain: true, does: 'castles' };
  if (type !== 'p' && type !== 'k' && canWin(cells, from, foe) && !canWin(after, to, foe)) {
    const hunter = takersOf(cells, from, foe).reduce((a, b) => (VALUE[cells[b].type] < VALUE[cells[a].type] ? b : a));
    const away = !after[hunter] || !reach(after, hunter).includes(to);
    if (!away && f.checkers.length) return null;
    return {
      kind: 'saves', about: the(cells, hunter), brief: `moves the ${NAME[type]} out of danger`,
      does: `${away ? 'moves' : 'saves'} the ${NAME[type]} ${away ? 'away ' : ''}from ${the(cells, hunter)}`,
    };
  }
  const home = me === 'w' ? 0 : 7;
  const starts = { n: [1, 6], b: [2, 5] }[type];
  if (f.moveNumber <= 15 && starts?.includes(fileOf(from)) && rankOf(from) === home && rankOf(to) !== home) {
    return { kind: 'develops', plain: true, does: `develops the ${NAME[type]}` };
  }
  return null;
}

/** Quieter merits, for moves with nothing sharper to say. Continues "develops the knight and ...". */
function meritOf(f) {
  if (f.castles) return castlingMerit(f);
  if (f.type === 'p') return pawnMerit(f);
  const { cells, after, from, to, type, me, foe } = f;
  if (type === 'k') return kingMerit(f);
  if (canRemove(after, to, foe)) return tradeOffer(f);
  if (type === 'r') return rookMerit(f, from, to);
  if (type === 'n') {
    const rank = rankFor(to, me);
    const backed = attackersOf(after, to, me).some((i) => after[i].type === 'p');
    if (rank >= 4 && rank <= 6 && backed && !pawnCouldChase(after, to, foe)) {
      return { does: `puts the knight on an outpost on ${squareName(to)}` };
    }
  }
  const clears = clearsCastling(f);
  if (clears) return clears;
  if (f.moveNumber <= 15 && type === 'n') {
    const covered = reach(after, to).filter((c) => CENTRE.includes(c)).map(squareName);
    if (CENTRE.includes(to)) return { does: 'puts the knight in the centre' };
    if (covered.length > 1 && rankFor(from, me) === 1) return { does: `covers the central squares ${list(covered)}` };
  }
  if (f.moveNumber <= 15 && type === 'b') {
    const weak = at(foe === 'w' ? 'f2' : 'f7');
    if (cells[weak]?.type === 'p' && cells[weak].color === foe && reach(after, to).includes(weak)) {
      return { does: `aims at the pawn on ${squareName(weak)}` };
    }
    if (['b2', 'g2', 'b7', 'g7'].map(at).includes(to) && reach(after, to).some((c) => CENTRE.includes(c))) {
      return { does: 'puts it on the long diagonal', alone: 'puts the bishop on the long diagonal' };
    }
  }
  return pressure(f);
}

/** Another attacker on something already attacked. */
function pressure(f) {
  const { cells, after, from, to, me, foe } = f;
  const hit = reach(after, to).find((t) =>
    after[t]?.color === foe && after[t].type !== 'k' && !reach(cells, from).includes(t)
    && attackersOf(after, t, me).length > 1 && attackersOf(cells, t, me).length > 0);
  return hit === undefined ? null : { does: `adds pressure on ${the(after, hit)}` };
}

/** Two like pieces facing each other, where taking is an even trade both ways. */
function tradeOffer(f) {
  const { cells, after, to, from, type, me, foe } = f;
  if (bestTake(after, to, foe) !== 0) return null;
  const twin = takersOf(after, to, foe).find((i) => after[i].type === type);
  if (twin === undefined || takersOf(cells, from, foe).includes(twin)) return null;
  return { does: `offers to trade ${NAME[type]}s${f.ahead(material(after, me) - material(after, foe))}` };
}

const pawnsOnFile = (cells, file, color) =>
  piecesOf(cells, color).filter((i) => cells[i].type === 'p' && fileOf(i) === file);

/** Is there an enemy pawn on a neighbouring file that could still advance to attack this square? */
const pawnCouldChase = (cells, cell, foe) =>
  [fileOf(cell) - 1, fileOf(cell) + 1].some((file) =>
    pawnsOnFile(cells, file, foe).some((i) => rankFor(i, foe) < rankFor(cell, foe)));

function clearsCastling({ fen, cells, after, me, foe, moveNumber }) {
  const rights = fen.split(' ')[2];
  const row = me === 'w' ? 0 : 56;
  for (const [right, gap, walk] of [['k', [5, 6], [4, 5, 6]], ['q', [1, 2, 3], [4, 3, 2]]]) {
    if (!rights.includes(me === 'w' ? right.toUpperCase() : right)) continue;
    const empty = (board) => gap.every((file) => !board[row + file]);
    const guarded = walk.some((file) => attackersOf(after, row + file, foe).length);
    if (moveNumber <= 15 && !empty(cells) && empty(after) && !guarded) {
      return { does: `clears the way to castle ${right === 'k' ? 'kingside' : 'queenside'}` };
    }
  }
  return null;
}

function castlingMerit(f) {
  const rook = rookMerit(f, null, f.actor);
  if (rook) return rook;
  const step = f.me === 'w' ? 8 : -8;
  const shelter = [-1, 0, 1].map((d) => f.to + step + d)
    .filter((c) => f.after[c]?.type === 'p' && f.after[c].color === f.me);
  if (shelter.length > 1) return { does: 'tucks the king behind its pawns' };
  return { does: 'brings the rook into play' };
}

function rookMerit({ after, me, foe }, from, to) {
  const file = fileOf(to);
  const name = `${squareName(to)[0]}-file`;
  if (from === null || fileOf(from) !== file) {
    const twin = piecesOf(after, me).find((i) =>
      i !== to && after[i].type === 'r' && fileOf(i) === file && between(i, to).every((c) => !after[c]));
    if (twin !== undefined && from !== null) return { does: `doubles the rooks on the ${name}` };
    if (!pawnsOnFile(after, file, me).length) {
      const kind = pawnsOnFile(after, file, foe).length ? 'half-open' : 'open';
      return { does: `puts the rook on the ${kind} ${name}` };
    }
  }
  if (from !== null && rankFor(to, me) === 7 && rankFor(from, me) !== 7) {
    return { does: `brings the rook to the ${me === 'w' ? 'seventh' : 'second'} rank` };
  }
  return null;
}

function kingMerit({ cells, after, from, to, me, foe }) {
  const pieces = [...piecesOf(cells, me), ...piecesOf(cells, foe)].map((i) => cells[i].type);
  if (pieces.includes('q') || pieces.filter((t) => t !== 'p' && t !== 'k').length > 4) return null;
  const away = (cell) => Math.max(Math.abs(fileOf(cell) - 3.5), Math.abs(rankOf(cell) - 3.5));
  return away(to) < away(from) ? { does: 'brings the king closer to the centre' } : null;
}

const isPassed = ({ after, to, me, foe }) => [-1, 0, 1].every((d) =>
  pawnsOnFile(after, fileOf(to) + d, foe).every((i) => rankFor(i, me) <= rankFor(to, me)));

function pawnMerit(f) {
  const { cells, after, from, to, me, foe } = f;
  const rival = reach(after, to).find((t) => after[t]?.type === 'p' && after[t].color === foe);
  if (canWin(after, to, foe)) return rival === undefined ? null : { does: `challenges ${the(after, rival)}` };
  const rank = rankFor(to, me);
  const passed = isPassed(f) && rank >= 4;
  if (passed) {
    if (rank === 7) return { does: 'pushes the passed pawn to one square from promoting' };
    return { does: `advances the passed pawn to ${squareName(to)}` };
  }
  if (rival !== undefined) return { does: `challenges ${the(after, rival)}` };

  // Pieces still at home whose way out was through this pawn.
  const home = me === 'w' ? 0 : 56;
  const freed = f.moveNumber > 15 ? [] : [2, 3, 5].map((file) => home + file).filter((i) => {
    if (after[i]?.color !== me || !['b', 'q'].includes(after[i].type)) return false;
    const gained = reach(after, i).length - reach(cells, i).length;
    return reach(cells, i).includes(from) && gained >= (after[i].type === 'q' ? 3 : 1);
  });
  const opens = freed.length
    ? `opens ${freed.length > 1 ? 'lines' : 'a line'} for the ${list(freed.map((i) => NAME[after[i].type]))}` : null;
  if (CENTRE.includes(to)) {
    return { does: `takes space in the centre${opens ? ` and ${opens}` : ''}` };
  }
  if (opens) return { does: opens };
  const covered = reach(after, to).find((c) => CENTRE.includes(c));
  if (f.moveNumber <= 15 && covered !== undefined) return { does: `covers the central square ${squareName(covered)}` };
  return roomForKing(f) ?? barredBy(f);
}

/** A king shut in on its back rank gets a square to run to. */
function roomForKing({ cells, after, from, me, foe }) {
  if (![0, 1, 6, 7].includes(fileOf(from))) return null;
  const king = kingOf(cells, me);
  if (rankFor(king, me) !== 1 || !piecesOf(cells, foe).some((i) => 'rq'.includes(cells[i].type))) return null;
  const exits = (board) => reach(board, king)
    .filter((c) => rankFor(c, me) === 2 && !board[c] && !attackersOf(board, c, foe).length);
  const [exit] = exits(after);
  if (exits(cells).length || exit === undefined) return null;
  return { does: `gives the king an escape square on ${squareName(exit)}` };
}

/** A square an enemy bishop or knight could have used, now covered by the pawn. */
function barredBy({ cells, after, to, me, foe }) {
  for (const cell of reach(after, to)) {
    if (after[cell] || rankFor(cell, me) > 5 || rankFor(cell, me) < 3) continue;
    const visitor = attackersOf(cells, cell, foe).find((i) =>
      'bn'.includes(cells[i].type) && !canRemove(play(cells, i, cell), cell, me)
      && canWin(play(after, i, cell), cell, me));
    if (visitor !== undefined) return { does: `keeps ${the(after, visitor)} out of ${squareName(cell)}` };
  }
  return null;
}

/**
 * What a move does, or null. Takes { fen, uci } and, when known, the engine's
 * `line` and `score` after it and the `earlier` plies of the game.
 *   does    "forks the king on e8 and the rook on a8", to follow "it" or start a sentence
 *   noun    "a fork of ...", for a tactic someone allowed or missed
 *   kind    which detector spoke
 */
export function purposeOf(move) {
  const f = look(move);
  const offer = sacrificeIn(f);
  const tactic = tacticOf(f);
  if (offer && !tactic) return offer;
  // Close to promoting, a passed pawn matters more than what it happens to attack.
  if (f.type === 'p' && !f.captured && !f.uci[4] && !tactic && rankFor(f.to, f.me) >= 6 && isPassed(f)) {
    const merit = pawnMerit(f);
    if (merit) return { kind: 'quiet', does: merit.does };
  }
  const action = actionOf(f);
  const defence = defenceOf(f);
  const threat = defence?.kind === 'stopsMate' ? null : mateThreat(f);
  const effect = tactic ?? threat ?? defence ?? attackOf(f) ?? supportOf(f);
  const namesKing = tactic && ['double', 'fork', 'skewer', 'discovered'].includes(tactic.kind);
  if (action && !namesKing && f.checkers.length) {
    if (action.brief) action.brief += ' with check';
    action.does += action.does.includes(',') ? ', with check' : ' with check';
  }
  const check = f.checkers.length && !namesKing
    ? { kind: 'check', does: `gives check with the ${NAME[f.after[f.checkers[0]].type]}` } : null;
  if (effect) return join(action ?? check, effect);
  if (action && !action.plain) return action;
  if (check && !action) return check;
  const merit = meritOf(f);
  if (!merit) return action;
  return action ? join(action, { kind: action.kind, ...merit }) : { kind: 'quiet', does: merit.alone ?? merit.does };
}

function mateThreat(f) {
  if (f.checkers.length || !f.safe || f.checkedBy.length) return null;
  const threat = matesIn1(fenAfter(f), f.me).map(mateSquare).find(Boolean);
  return threat && !matesIn1(f.fen, f.me).length
    ? { kind: 'mateThreat', strong: true, does: `threatens checkmate on ${threat}` } : null;
}

// ---- What is wrong with a move ----

/** The biggest thing the opponent goes on to pick up, and why it was there to be taken. */
function hangs(f) {
  const { cells, after, from, to, me, foe, line } = f;
  const swing = materialSwing(f.fen, [f.uci, ...line], me);
  if (!swing || swing.points > -1) return null;
  const taken = line.filter((_, i) => i % 2 === 0).map((uci) => at(uci.slice(2, 4)));
  let spot = null;
  let cost = 0;
  for (const cell of new Set(taken)) {
    if (after[cell]?.color !== me || after[cell].type === 'k') continue;
    const price = (bestTake(after, cell, foe) ?? 0) - (cell === to && f.captured ? VALUE[f.captured] : 0);
    if (price > cost) [spot, cost] = [cell, price];
  }
  // A pawn is not the story when a queen goes.
  if (spot === null || cost * 2 < -swing.points) return null;
  const taker = takersOf(after, spot, foe).reduce((a, b) => (VALUE[after[b].type] < VALUE[after[a].type] ? b : a));
  const bare = !attackersOf(play(after, taker, spot), spot, me).length;
  const piece = the(after, spot);
  const say = (does) => ({ cost, does });
  if (spot === to) {
    if (bare) return say(`puts ${piece}, where nothing defends it`);
    return VALUE[after[taker].type] < VALUE[after[spot].type]
      ? say(`puts ${piece}, where ${the(after, taker)} can take it`) : null;
  }
  if (between(taker, spot)?.includes(from) && SLIDES.has(after[taker].type)) {
    return say(`opens the line from ${the(after, taker)} to ${piece}`);
  }
  if (bare) return say(`leaves ${piece} undefended`);
  const atRisk = !f.checkedBy.length && canWin(cells, spot, foe);
  if (atRisk) return say(`leaves ${piece} where ${the(after, taker)} can take it`);
  const unguarded = reach(cells, from).includes(spot) && !reach(after, to).includes(spot);
  return unguarded ? say(`takes a defender away from ${piece}`) : null;
}

/** Why the opponent has a mate now: a threat not seen, or a guard that left. */
function allowsMate(f) {
  const answer = playLine(fenAfter(f), f.line.slice(0, 1))[0];
  const square = answer && mateSquare(answer.san);
  if (!square) return null;
  if (!f.checkedBy.length && matesIn1(f.fen, f.foe).includes(answer.san)) {
    return `overlooks the threat of checkmate on ${square}`;
  }
  const guarded = reach(f.cells, f.from).includes(at(square)) && !reach(f.after, f.to).includes(at(square));
  return guarded ? `takes the ${NAME[f.type]} away from guarding ${square}` : null;
}

const TACTICS = new Set(['fork', 'pin', 'skewer', 'discovered', 'double']);

/**
 * What is wrong with a move, or null: { does, kind }, where kind is one of
 *   stalemate, mate   the game slips away at once
 *   loose             a piece can now be taken
 *   free              an undefended piece was not taken
 *   missed, allowed   a tactic not played, or handed to the opponent. `tactic` says which.
 */
function faultOf({ f, ply, before, after, earlier }) {
  const { me, foe } = f;
  if (!after.score.mated && !after.lines.length && new Chess(ply.fenAfter).isStalemate()) {
    return { kind: 'stalemate', does: `stalemate: ${SIDE[foe]} has no legal move, so the game is drawn` };
  }
  const had = mateFor(before.score);
  if (mateFor(after.score) === foe && had !== foe) {
    const does = allowsMate(f);
    return does && { kind: 'mate', does };
  }
  const hung = hangs(f);
  const lost = hung && { kind: 'loose', ...hung };
  if (had === me && mateFor(after.score) !== me) return lost;

  const top = before.lines.find((l) => l.pv[0] === before.best) ?? before.lines[0];
  if (!top) return lost;
  const played = materialSwing(ply.fenBefore, [ply.uci, ...f.line], me);
  const best = materialSwing(ply.fenBefore, top.pv, me);
  // The same test explain() uses to say that the better move wins something.
  const recapture = f.previous?.captured && f.previous.to === top.pv[0].slice(2, 4);
  if (!recapture && played && best && best.points - played.points >= 2 && played.points > -2 && best.points >= 2) {
    const missed = purposeOf({ fen: ply.fenBefore, uci: top.pv[0], line: top.pv.slice(1), earlier, score: top.score });
    if (missed?.kind === 'free') return { kind: 'free', does: `${missed.noun} was undefended` };
    if (TACTICS.has(missed?.kind)) return { kind: 'missed', tactic: missed.kind, does: `there was ${missed.noun}` };
    // A pawn left behind is beside the point here.
    return lost?.cost >= 3 ? lost : null;
  }
  if (lost) return lost;
  if (!f.line.length) return null;
  const answer = purposeOf({ fen: ply.fenAfter, uci: f.line[0], line: f.line.slice(1), earlier: [...earlier, ply] });
  return TACTICS.has(answer?.kind) ? { kind: 'allowed', tactic: answer.kind, does: `allows ${answer.noun}` } : null;
}

// ---- The sentence ----

function mateWords(f, before, after) {
  if (after.score.mated) {
    const shut = reach(f.after, kingOf(f.after, f.foe));
    const boxed = shut.every((c) => f.after[c]?.color === f.foe);
    if (boxed && f.checkers.length === 1 && f.after[f.checkers[0]].type === 'n') {
      return 'a smothered mate: the king is boxed in by its own pieces';
    }
    return `leaves ${the(f.after, kingOf(f.after, f.foe))} no way out`;
  }
  const count = Math.abs(after.score.mate);
  const gives = f.type !== 'p' && f.type !== 'k' && f.line[0]?.slice(2, 4) === squareName(f.to)
    && (bestTake(f.after, f.to, f.foe) ?? 0) > (f.captured ? VALUE[f.captured] : 0);
  if (gives) return `gives up the ${NAME[f.type]}, with checkmate to follow ${inMoves(count)}`;
  if (mateFor(before.score) !== f.me) return `forces checkmate ${inMoves(count)}`;
  return count === 1 ? 'sets up checkmate next move' : `stays on course for checkmate ${inMoves(count)}`;
}

/** One move of a game with what the engine said on both sides of it. */
function moveAt({ game, evals, index }) {
  const ply = game.plies[index];
  const earlier = game.plies.slice(0, index);
  const before = evals[index];
  const after = evals[index + 1];
  const move = { fen: ply.fenBefore, uci: ply.uci, line: after.lines[0]?.pv ?? [], earlier, score: after.score };
  return { move, f: look(move), ply, before, after, earlier };
}

/** What is wrong with a move that is known to be an error, see faultOf. */
export const faultIn = (where) => faultOf(moveAt(where));

function work({ game, evals, moves, index }) {
  const at = moveAt({ game, evals, index });
  const { move, f, before, after } = at;
  if (after.score.mated || mateFor(after.score) === f.me) return mateWords(f, before, after);
  if (isError(moves[index]?.label)) return faultOf(at)?.does ?? null;
  return purposeOf(move)?.does ?? null;
}

// The page asks again on every redraw. An evaluation is replaced, never changed,
// so the answer holds for as long as both of them and the label stay the same.
const known = new WeakMap();

/** One sentence on why the move is good, or what is wrong with it. Null when nothing is certain. */
export function ideaOf({ game, evals, moves, index }) {
  const [ply, before, after, label] = [game.plies[index], evals[index], evals[index + 1], moves[index]?.label];
  if (!before || !after) return null;
  const last = known.get(after);
  if (last && last.ply === ply && last.before === before && last.label === label) return last.idea;
  const does = work({ game, evals, moves, index });
  const idea = does && sentence(does);
  known.set(after, { ply, before, label, idea });
  return idea;
}
