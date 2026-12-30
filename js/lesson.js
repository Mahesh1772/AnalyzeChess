// A lesson on one habit: a few of the player's own mistakes explained, then
// positions from other games of theirs to solve. Each one starts with a quick run
// through the game it comes from. The board belongs to app.js.
import { el } from './dom.js';
import { describeChange, explain } from './explain.js';
import { branchOf, endOf } from './explore.js';
import { fastForward, paceFor } from './forward.js';
import { unpackEvals } from './history.js';
import { faultIn } from './ideas.js';
import { phrase, tile } from './labels.js';
import { answered, keyOf, noProgress, sessionFor, THEMES } from './lessons.js';
import { gameFrom } from './queue.js';
import { evalFrom, judge } from './review.js';
import { isError } from './score.js';

const $ = (id) => document.getElementById(id);
const SIDE = { w: 'White', b: 'Black' };
/** Engine nodes for judging a move that the review has not looked at. */
const NODES = 600_000;
/** Milliseconds that the position before a mistake is left alone, before the mistake is played. */
const REST = 1000;
/** A move tried instead of the game's own stands half a move past the question. */
const ASIDE = 0.5;
const ucisOf = (plies) => plies.map((p) => p.uci);

// ---------- Where someone is in the game ----------

/**
 * How many moves of the game may be shown. As long as a question is open, the game
 * stops there: what was played next, or what came of it, could give the answer away.
 */
export const furthest = ({ kind, i, plies, solved }) => (kind === 'test' && !solved ? i : plies);
/** Where one step back or forward leads. After a try, that is to the move on either side of it. */
export const stepFrom = (at, by, limit) =>
  (by < 0 ? Math.max(0, Math.ceil(at) - 1) : Math.max(at, Math.min(limit, Math.floor(at) + 1)));

/** The line under the board. `tried` is a move of their own that is on it, `line` the name of an engine line. */
export function whereText({ kind, slip, game }, { at, tried, answer, line }, foe) {
  if (line) return `Looking at an engine line: ${line.toLowerCase()}`;
  if (tried) return `${answer ? 'The answer' : 'Your move'}, ${tried}`;
  if (kind === 'test' && at === slip.i) return `${SIDE[slip.color]} to play`;
  return at ? `Your game against ${foe}, move ${game.plies[at - 1].moveNumber}` : `The start of your game against ${foe}`;
}

// ---------- What is read aloud ----------

const joined = (...parts) => parts.flat().filter(Boolean).join(' ');
export const spoken = {
  mistake: ({ san, label, idea, aloud, habit }) =>
    joined(`You played ${san}, which ${phrase(label)}.`, idea, aloud, `The habit: ${habit}`),
  question: (color) => `You are ${SIDE[color]}. What would you play? Make a move on the board.`,
  /** `answer`: they asked to see it. */
  solved: ({ san, label, idea, aloud, answer, inGame }) =>
    joined(answer ? null : 'Yes, that works.', `${san} ${phrase(label)}.`, idea, aloud, inGame),
  /** `rest` is what the screen says about it, so nothing more is given away. */
  wrong: ({ san, label, why, rest }) => joined(`${san} ${phrase(label)}.`, why, rest),
  result: ({ score, habit }) => joined(`${score}.`, `For your next game: ${habit}`),
};

/**
 * A move tried in a saved game: the game as it would have gone, with labels. `look`
 * asks the engine, and is only needed when the review doesn't already know the answer.
 */
export async function judged({ game, evals }, i, uci, { look, isBook } = {}) {
  const branch = branchOf(game, [...ucisOf(game.plies.slice(0, i)), uci]);
  const ply = branch.plies[i];
  const line = evals[i].lines.find((l) => l.pv[0] === uci && l.pv.length > 1);
  const after = endOf(ply.fenAfter)
    ?? (uci === game.plies[i].uci ? evals[i + 1] : null)
    ?? (line ? { score: line.score, best: line.pv[1], depth: line.depth, pass: 3, lines: [{ ...line, pv: line.pv.slice(1) }] } : null)
    ?? evalFrom(await look({ startFen: game.startFen, moves: ucisOf(branch.plies), turn: ply.color === 'w' ? 'b' : 'w', nodes: NODES }), 3);
  const known = [...evals.slice(0, i + 1), after];
  const moves = judge(branch, known, isBook);
  return { game: branch, evals: known, moves, index: i, label: moves[i].label, right: !isError(moves[i].label), ply };
}

/**
 * @param desk     what app.js lets a lesson do with the board and the voice, see there
 * @param engine   gives an engine for judging moves
 * @param onLeave  the person is done
 */
export function lessons({ desk, engine, openings, onLeave }) {
  let session = null; // everything about the lesson that is open
  let turn = 0; // goes up whenever an answer on its way no longer matters
  let board = null; // what this step has on the board, see boardAt()
  let text = ''; // what this step has to say aloud
  let unsaid = false; // it waits until the mistake it is about is on the board

  async function open({ pattern, calm, names, memory, history }) {
    const mine = (session = {
      pattern, calm, names, memory, history, steps: [], at: 0, results: [], set: null, book: null,
      progress: memory.get('progress') ?? noProgress(),
    });
    turn++;
    leaveBoard();
    status('Getting your positions ready', '', 0);
    $('lesson-detail').replaceChildren(el('p', { class: 'muted' }, 'Opening the games these come from.'));
    desk.clear();
    mine.set = engine();
    mine.set.catch(() => {}); // Looked at again when it is needed.
    const plan = sessionFor(pattern, calm, mine.progress);
    mine.book = await openings();
    const rows = new Map();
    let missing = 0;
    await Promise.all([...new Set([...plan.teach, ...plan.test].map((s) => s.id))].map(async (id) => {
      try {
        rows.set(id, await history.open(id));
      } catch (err) {
        console.warn(err);
        missing++;
      }
    }));
    if (session !== mine) return;
    const stepFor = (kind) => (slip) => {
      const row = rows.get(slip.id);
      if (!row) return [];
      const game = gameFrom(row);
      const evals = unpackEvals(row.review, game);
      if (!evals || !game.plies[slip.i]) return [];
      return [{ kind, slip, game, evals, moves: judge(game, evals, mine.book?.has) }];
    };
    mine.steps = [...plan.teach.flatMap(stepFor('teach')), ...plan.test.flatMap(stepFor('test'))];
    if (mine.steps.length) return show();
    status(THEMES[pattern.theme].title, '', 0);
    $('lesson-detail').replaceChildren(
      el('p', {}, missing ? 'These games could not be opened. Check your connection and try again.'
        : 'There is nothing to practice here right now. Missed positions come back in a few days, and new games bring new ones.'),
      actions(button('Back to My games', close, true)));
  }

  function close() {
    const old = session;
    leaveBoard();
    session = null;
    turn++;
    old?.set?.then((set) => set.close(), () => {});
    if (old) onLeave();
  }

  // ---------- Drawing ----------

  const button = (text, act, primary = false) => el('button', { type: 'button', class: primary ? 'button strong' : 'button', onclick: act }, text);
  const actions = (...all) => el('div', { class: 'actions' }, ...all.filter(Boolean));
  function status(main, side, part) {
    $('lesson-main').textContent = main;
    $('lesson-side').textContent = side;
    $('lesson-bar').style.setProperty('--part', part);
    $('lesson-bar').setAttribute('aria-valuenow', Math.round(part * 100));
  }
  const step = () => session.steps[session.at];
  const last = () => session.at === session.steps.length - 1;
  const nameIn = (game, i) => `${game.plies[i].moveNumber}${game.plies[i].color === 'w' ? '.' : '...'} ${game.plies[i].san}`;
  const foeOf = ({ game, slip }) => game.headers[SIDE[slip.color === 'w' ? 'b' : 'w']]?.replace(/^\?$/, '') || 'your opponent';
  const heading = (label, text) => el('div', { class: 'detail-head' }, tile(label),
    el('h2', { tabindex: '-1' }, `${text} `, el('span', { class: 'verdict', 'data-label': label }, phrase(label))));

  function put(...parts) {
    $('lesson-detail').replaceChildren(...parts.flat().filter(Boolean));
  }

  function show() {
    turn++;
    halt();
    desk.hush();
    const { steps, at, pattern } = session;
    const { kind, slip } = step();
    board = boardAt(0, { home: kind === 'teach' ? slip.i + 1 : slip.i });
    const same = steps.filter((s) => s.kind === kind);
    status(THEMES[pattern.theme].title,
      `${kind === 'teach' ? 'Example' : 'Position'} ${same.indexOf(step()) + 1} of ${same.length}`, at / steps.length);
    if (kind === 'teach') teach();
    else ask();
    toBoard();
    lead();
  }
  function next() {
    if (last()) return finish();
    session.at++;
    show();
  }

  const focusHeading = () => $('lesson-detail').querySelector('h2')?.focus({ preventScroll: true });
  /** Something is about to happen on the board, which a phone may have scrolled away. */
  function toBoard() {
    focusHeading();
    window.scrollTo(0, 0);
  }

  // ---------- The board ----------

  /**
   *   at        how many moves of the game are on it, or half a move more for a move that was tried
   *   home      the same for what the text is about
   *   tried     that move: { ply, move, answer }
   *   solved    the rest of the game may be seen
   *   checking  the engine is judging a move, so everything waits
   *   line      the engine line being looked at: { name, moves, before, at }
   *   run       the moves of the game going by, and `timer` the rest before a mistake
   */
  const boardAt = (at, more) => ({
    at, home: at, tried: null, solved: false, checking: false, line: null, run: null, timer: 0, ...more,
  });
  const limit = () => furthest({ kind: step().kind, i: step().slip.i, plies: step().game.plies.length, solved: board.solved });
  const flipped = () => step().slip.color === 'b';

  /** Stop whatever moves by itself. */
  function halt() {
    if (!board) return;
    board.run?.stop();
    clearTimeout(board.timer);
    board.run = null;
    board.timer = 0;
    desk.glide();
  }
  function leaveBoard() {
    halt();
    board = null;
    text = '';
    unsaid = false;
  }

  function here() {
    const { at, line, tried } = board;
    const { plies, startFen } = step().game;
    const last = line ? line.moves[line.at - 1] : at % 1 ? tried.ply : plies[at - 1];
    const before = line ? [...line.before, ...ucisOf(line.moves.slice(0, line.at - 1))] : ucisOf(plies.slice(0, Math.ceil(at) - 1));
    return { last, fen: last ? last.fen ?? last.fenAfter : startFen, moves: last ? [...before, last.uci] : [] };
  }
  /** Labels and arrows only for the move that the step is about. */
  function shapes() {
    const { at, line, tried } = board;
    const { slip: { i }, game, moves } = step();
    if (line) return undefined;
    if (at % 1) return tried.move ? desk.marks(tried.ply, tried.move) : undefined;
    return at === i + 1 ? desk.marks(game.plies[i], moves[i]) : undefined;
  }
  function draw() {
    const { at, line, tried, checking, run } = board;
    const { kind, slip: { i }, game } = step();
    const { fen, last, moves } = here();
    desk.hear({ moves, last, passing: Boolean(run) });
    desk.lay({
      fen, last, flipped: flipped(), shapes: shapes(), free: kind === 'test' && at === i && !line && !run && !checking,
    });
    desk.players(game, flipped(), fen);
    desk.caption(whereText(step(), {
      at, tried: at % 1 ? tried.ply.san : null, answer: tried?.answer, line: line?.name,
    }, foeOf(step())));
    desk.steps({ back: !checking && at > 0, on: !checking && at < limit() });
    if (wayBack) wayBack.hidden = !line && at >= i && at <= i + 1;
    drawLines();
  }
  function go(at) {
    board.at = at;
    board.line = null;
    draw();
    if (unsaid && at === step().slip.i + 1) read();
  }

  /** Run through the game up to the position, to see how it came about. */
  function lead() {
    const { kind, slip: { i } } = step();
    const arrive = () => {
      halt();
      go(i);
      if (kind === 'teach') {
        board.timer = setTimeout(() => {
          halt();
          go(i + 1);
        }, REST);
      }
    };
    if (desk.calm() || !i) return arrive();
    const pace = paceFor(i);
    desk.glide(pace);
    draw();
    // Arriving stops the run at once, so nobody has to wait to make a move.
    board.run = fastForward(0, i, { show: (at) => (at < i ? go(at) : arrive()), pace });
  }

  /** The buttons and arrow keys. Forward during the run is a way to be there at once. */
  function walk(by) {
    if (!board || board.checking) return;
    if (by > 0 && board.run) return board.run.finish();
    goTo(stepFrom(board.at, by, limit()));
  }
  function goTo(to) {
    if (!board || board.checking) return;
    const at = Math.max(0, to > board.at ? Math.max(board.at, Math.min(limit(), to)) : to);
    if (at === board.at && !board.line && !board.run) return;
    halt();
    go(at);
  }

  let wayBack = null;
  /** Only there while something else is on the board. */
  function backButton() {
    const { kind, slip: { i } } = step();
    const teaching = kind === 'teach';
    wayBack = button(teaching ? 'Go to the mistake' : 'Go to the position', () => {
      toBoard(); // Not least because this button is about to go.
      halt();
      go(teaching ? i + 1 : i);
    });
    wayBack.hidden = true;
    return wayBack;
  }

  let drawLines = () => {};
  /** Rows of moves to click through, which show their position on the board. `before` is what was played up to there. */
  function lines(...list) {
    const rows = list.filter(({ moves }) => moves?.length);
    const box = el('div', { class: 'lines' });
    let shown;
    drawLines = () => {
      const { line } = board;
      if (line === shown) return;
      shown = line;
      const key = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      box.replaceChildren(...rows.map((row) =>
        desk.movesRow(row.name, row.moves, line?.name === row.name ? line.at : 0, (at) => openLine(row, at))));
      if (key) box.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
    };
    drawLines();
    return box;
  }
  function openLine(row, at) {
    halt();
    // The same move again goes back to where the row started.
    if (board.line?.name === row.name && board.line.at === at) return go(board.home);
    board.at = board.home;
    board.line = { ...row, at };
    draw();
  }

  // ---------- Reading aloud ----------

  function tell(words) {
    text = words;
    unsaid = false;
    desk.say(text);
  }
  /** Read this step, or read it again. */
  function read() {
    if (!text) return;
    // Its mistake is still on the way to the board. Go there, which reads it.
    if (unsaid && (board.run || board.timer)) {
      halt();
      return go(step().slip.i + 1);
    }
    tell(text);
  }

  // ---------- Explaining ----------

  function teach() {
    const { slip, game, evals, moves } = step();
    const { i } = slip;
    const { idea, reasons, aloud, better, reply } = explain({ game, evals, moves, index: i });
    const { theme } = session.pattern;
    if (!session.progress.taught.includes(keyOf(slip))) {
      session.progress = { ...session.progress, taught: [...session.progress.taught, keyOf(slip)] };
      session.memory.set('progress', session.progress);
    }
    text = spoken.mistake({ san: game.plies[i].san, label: moves[i].label, idea, aloud, habit: THEMES[theme].habit });
    unsaid = true;
    const before = ucisOf(game.plies.slice(0, i));
    const following = session.steps[session.at + 1];
    put(
      session.at === 0 ? el('p', {}, THEMES[theme].about) : null,
      heading(moves[i].label, nameIn(game, i)),
      idea ? el('p', { class: 'idea' }, idea) : null,
      reasons.length ? el('p', {}, reasons.join(' ')) : null,
      lines({ name: 'Better', moves: better, before }, { name: 'What follows', moves: reply, before: [...before, game.plies[i].uci] }),
      el('p', { class: 'habit' }, el('b', {}, 'The habit: '), THEMES[theme].habit),
      actions(button(!following ? 'Finish' : following.kind === 'test' ? 'Now try it yourself' : 'Next example', next, true), backButton()),
    );
  }

  // ---------- Solving ----------

  function ask() {
    const { slip } = step();
    put(
      el('h2', { tabindex: '-1' }, 'What would you play?'),
      el('p', {}, `You are ${SIDE[slip.color]} against ${foeOf(step())}. Make a move on the board. Any good move counts, not only the best one.`),
      el('p', { class: 'muted' }, answeredAlready() ? 'Your first answer is the one that counts, so try whatever you like.'
        : 'Some positions hide something and some don\'t, as in a real game.'),
      actions(button('Show the answer', answer), backButton()),
    );
    tell(spoken.question(slip.color));
  }
  /** The same question once more. This time without the game that led there. */
  function retry() {
    halt();
    board = boardAt(step().slip.i);
    ask();
    toBoard();
    draw();
  }
  const answeredAlready = () => session.results.some((r) => r.step === step());
  /** Only the first try counts. */
  function record(right) {
    if (answeredAlready()) return;
    session.results.push({ step: step(), right });
    session.progress = answered(session.progress, keyOf(step().slip), right);
    session.memory.set('progress', session.progress);
  }

  async function play(uci) {
    if (!board || board.checking) return;
    const mine = ++turn;
    const { slip } = step();
    const before = step();
    const branch = branchOf(before.game, [...ucisOf(before.game.plies.slice(0, slip.i)), uci]);
    const ply = branch.plies[slip.i];
    text = '';
    desk.hush();
    board = boardAt(slip.i + ASIDE, { tried: { ply }, checking: true });
    draw();
    put(el('h2', { tabindex: '-1' }, nameIn(branch, slip.i)), el('p', { class: 'muted' }, 'Checking your move.'));
    let tried;
    try {
      tried = await judged(before, slip.i, uci, {
        isBook: session.book?.has,
        look: async (position) => (await session.set).engines[0].evaluate(position),
      });
    } catch (err) {
      if (mine !== turn) return;
      console.warn(err);
      put(el('p', {}, 'The engine could not check this move. Reload the page to try again.'), actions(button('Take it back', retry), button('Show the answer', answer)));
      return;
    }
    if (mine !== turn) return;
    record(tried.right);
    if (tried.right) solved(tried);
    else wrong(tried);
  }

  function solved(tried, shown = false) {
    const { slip, game, moves } = step();
    const { idea, reasons, aloud, reply } = explain(tried);
    const played = game.plies[slip.i];
    halt();
    // The game's own move is a part of the game. Any other stands beside it.
    board = boardAt(slip.i + (played.uci === tried.ply.uci ? 1 : ASIDE), {
      tried: { ply: tried.ply, move: tried.moves[slip.i], answer: shown }, solved: true,
    });
    const inGame = slip.calm ? 'This one was calm: several moves are fine here, and nothing was hiding.'
      : played.uci === tried.ply.uci ? null
        : `In the game you played ${played.san}, ${phrase(moves[slip.i].label).replace(/^is /, '')}.`;
    put(
      shown ? null : el('p', { class: 'right' }, 'Yes, that works.'),
      heading(tried.label, nameIn(tried.game, slip.i)),
      idea ? el('p', { class: 'idea' }, idea) : null,
      reasons.length ? el('p', {}, reasons.join(' ')) : null,
      inGame ? el('p', {}, inGame) : null,
      lines({ name: 'What follows', moves: reply, before: ucisOf(tried.game.plies) }),
      actions(button(last() ? 'Finish' : 'Next position', next, true), button('Try again', retry), backButton()),
    );
    draw();
    tell(spoken.solved({ san: tried.ply.san, label: tried.label, idea, aloud, answer: shown, inGame }));
    $('lesson-detail').querySelector('.strong').focus({ preventScroll: true });
  }

  /** Says what the move runs into, without giving away what to play instead. */
  function wrong(tried) {
    const { slip, game, evals } = step();
    const { reply: all } = explain(tried);
    // The right move often turns up later in the same line.
    const spoils = all.findIndex((m) => m.uci === evals[slip.i].best);
    const reply = spoils < 0 ? all : all.slice(0, spoils);
    const fault = faultIn(tried);
    const why = fault && !['free', 'missed'].includes(fault.kind) ? `${fault.does[0].toUpperCase()}${fault.does.slice(1)}.` : null;
    const rest = [
      tried.ply.uci === game.plies[slip.i].uci ? 'This is what you played in the game.' : null,
      reply[0] ? `The strongest answer is ${reply[0].san}.` : null,
      describeChange(tried.evals[slip.i].score, tried.evals[slip.i + 1].score),
    ].filter(Boolean).join(' ');
    board = boardAt(slip.i + ASIDE, { tried: { ply: tried.ply, move: { ...tried.moves[slip.i], best: null } } });
    put(
      heading(tried.label, nameIn(tried.game, slip.i)),
      why ? el('p', { class: 'idea' }, why) : null,
      el('p', {}, rest),
      lines({ name: 'What follows', moves: reply, before: ucisOf(tried.game.plies) }),
      actions(button('Try again', retry, true), button('Show the answer', answer), backButton()),
    );
    draw();
    tell(spoken.wrong({ san: tried.ply.san, label: tried.label, why, rest }));
    $('lesson-detail').querySelector('.strong').focus({ preventScroll: true });
  }

  async function answer() {
    const { slip, evals } = step();
    const mine = ++turn;
    halt();
    record(false);
    const tried = await judged(step(), slip.i, evals[slip.i].best, {
      isBook: session.book?.has,
      look: async (position) => (await session.set).engines[0].evaluate(position),
    }).catch((err) => console.warn(err));
    if (mine === turn && tried) solved(tried, true);
  }

  function finish() {
    turn++;
    const { results, pattern, memory, calm, names, history } = session;
    const right = results.filter((r) => r.right).length;
    const missed = results.filter((r) => !r.right).length;
    const score = results.length ? `${right} of ${results.length} solved at the first try` : 'That was the lesson';
    status(THEMES[pattern.theme].title, 'Done', 1);
    // What is on the board stays there, but it no longer waits for anything.
    halt();
    board.checking = true;
    draw();
    leaveBoard();
    desk.caption('');
    put(
      el('h2', { tabindex: '-1' }, score),
      el('ul', { class: 'results' }, ...results.map(({ step: s, right: ok }) => el('li', {},
        tile(ok ? 'best' : 'mistake'),
        `Move ${s.game.plies[s.slip.i].moveNumber} against ${foeOf(s)}`, el('span', { class: 'muted' }, ok ? 'solved' : 'missed')))),
      missed ? el('p', {}, `${missed === 1 ? 'The one you missed comes' : 'The ones you missed come'} back in a lesson from tomorrow on.`) : null,
      el('p', { class: 'habit' }, el('b', {}, 'For your next game: '), THEMES[pattern.theme].habit),
      actions(
        button('Back to My games', close, true),
        // Another round only when there is something left that has not been asked.
        sessionFor(pattern, calm, session.progress).test.some((s) => !s.calm)
          ? button('Another round', () => {
            session.set?.then((set) => set.close(), () => {});
            open({ pattern, calm, names, memory, history });
          }) : null,
      ),
    );
    focusHeading();
    tell(spoken.result({ score, habit: THEMES[pattern.theme].habit }));
  }

  $('lesson-leave').addEventListener('click', close);
  return {
    open,
    close,
    play,
    read,
    step: walk,
    goTo,
    /** Draw the position again, after a move that was started and taken back. */
    redraw: () => board && draw(),
    /** The position someone is asked about, for the board. */
    get fen() {
      return session ? step().game.plies[step().slip.i].fenBefore : null;
    },
  };
}
