// A lesson on one habit: a few of the player's own mistakes explained, then
// positions from other games of theirs to solve. The board belongs to app.js.
import { el } from './dom.js';
import { describeChange, explain } from './explain.js';
import { branchOf, endOf } from './explore.js';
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
const ucisOf = (plies) => plies.map((p) => p.uci);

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
 * @param desk     what app.js lets a lesson do with the board, see layBoard() there
 * @param engine   gives an engine for judging moves
 * @param onLeave  the person is done
 */
export function lessons({ desk, engine, openings, onLeave }) {
  let session = null; // everything about the lesson that is open
  let turn = 0; // goes up whenever an answer on its way no longer matters

  async function open({ pattern, calm, names, memory, history }) {
    const mine = (session = {
      pattern, calm, names, memory, history, steps: [], at: 0, results: [], set: null, book: null,
      progress: memory.get('progress') ?? noProgress(),
    });
    turn++;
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
    const { steps, at, pattern } = session;
    const { kind } = step();
    const same = steps.filter((s) => s.kind === kind);
    status(THEMES[pattern.theme].title,
      `${kind === 'teach' ? 'Example' : 'Position'} ${same.indexOf(step()) + 1} of ${same.length}`, at / steps.length);
    if (kind === 'teach') teach();
    else ask();
    $('lesson-detail').querySelector('h2')?.focus({ preventScroll: true });
  }
  function next() {
    if (last()) return finish();
    session.at++;
    show();
  }

  /** Rows of moves to click through, which show their position on the board. */
  function lines(list, redraw) {
    let current = null;
    const box = el('div', { class: 'lines' });
    const draw = () => box.replaceChildren(...list.filter(({ moves }) => moves?.length).map(({ name, moves }) =>
      desk.movesRow(name, moves, current?.name === name ? current.at : 0, (at) => {
        // The same move again goes back to where the row started.
        current = current?.name === name && current.at === at ? null : { name, at };
        if (current) desk.lay({ fen: moves[at - 1].fen, last: moves[at - 1], flipped: flipped() });
        else redraw();
        draw();
        box.querySelector('[aria-current]')?.focus({ preventScroll: true });
      })));
    draw();
    return box;
  }
  const flipped = () => step().slip.color === 'b';

  function teach() {
    const { slip, game, evals, moves } = step();
    const { i } = slip;
    const { idea, reasons, better, reply } = explain({ game, evals, moves, index: i });
    const { theme } = session.pattern;
    if (!session.progress.taught.includes(keyOf(slip))) {
      session.progress = { ...session.progress, taught: [...session.progress.taught, keyOf(slip)] };
      session.memory.set('progress', session.progress);
    }
    const board = () => desk.lay({
      fen: game.plies[i].fenAfter, last: game.plies[i], flipped: flipped(), shapes: desk.marks(game.plies[i], moves[i]),
    });
    desk.players(game, flipped(), game.plies[i].fenAfter);
    desk.caption(`Your game against ${foeOf(step())}`);
    board();
    const following = session.steps[session.at + 1];
    put(
      session.at === 0 ? el('p', {}, THEMES[theme].about) : null,
      heading(moves[i].label, nameIn(game, i)),
      idea ? el('p', { class: 'idea' }, idea) : null,
      reasons.length ? el('p', {}, reasons.join(' ')) : null,
      lines([{ name: 'Better', moves: better }, { name: 'What follows', moves: reply }], board),
      el('p', { class: 'habit' }, el('b', {}, 'The habit: '), THEMES[theme].habit),
      actions(button(!following ? 'Finish' : following.kind === 'test' ? 'Now try it yourself' : 'Next example', next, true)),
    );
  }

  // ---------- Solving ----------

  /** The position as it was before the mistake, waiting for a move. */
  function setBoard(free = true) {
    const { slip, game } = step();
    const ply = game.plies[slip.i];
    desk.players(game, flipped(), ply.fenBefore);
    desk.lay({ fen: ply.fenBefore, last: game.plies[slip.i - 1], flipped: flipped(), free });
  }
  function ask() {
    const { slip } = step();
    desk.caption(`${SIDE[slip.color]} to play`);
    setBoard();
    put(
      el('h2', { tabindex: '-1' }, 'What would you play?'),
      el('p', {}, `You are ${SIDE[slip.color]} against ${foeOf(step())}. Make a move on the board. Any good move counts, not only the best one.`),
      el('p', { class: 'muted' }, 'Some positions hide something and some don\'t, as in a real game.'),
      actions(button('Show the answer', () => {
        record(false);
        answer();
      })),
    );
  }
  /** Only the first try counts. */
  function record(right) {
    if (session.results.some((r) => r.step === step())) return;
    session.results.push({ step: step(), right });
    session.progress = answered(session.progress, keyOf(step().slip), right);
    session.memory.set('progress', session.progress);
  }

  async function play(uci) {
    const mine = ++turn;
    const { slip } = step();
    const before = step();
    const branch = branchOf(before.game, [...ucisOf(before.game.plies.slice(0, slip.i)), uci]);
    const ply = branch.plies[slip.i];
    desk.lay({ fen: ply.fenAfter, last: ply, flipped: flipped() });
    desk.sound(ply);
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
      put(el('p', {}, 'The engine could not check this move. Reload the page to try again.'), actions(button('Take it back', ask), button('Show the answer', answer)));
      return;
    }
    if (mine !== turn) return;
    record(tried.right);
    if (tried.right) solved(tried);
    else wrong(tried);
  }

  function solved(tried, shown = false) {
    const { slip, game, moves } = step();
    const { idea, reasons, reply } = explain(tried);
    const board = () => desk.lay({
      fen: tried.ply.fenAfter, last: tried.ply, flipped: flipped(), shapes: desk.marks(tried.ply, tried.moves[slip.i]),
    });
    board();
    const played = game.plies[slip.i];
    const inGame = slip.calm ? 'This one was calm: several moves are fine here, and nothing was hiding.'
      : played.uci === tried.ply.uci ? null
        : `In the game you played ${played.san}, ${phrase(moves[slip.i].label).replace(/^is /, '')}.`;
    put(
      shown ? null : el('p', { class: 'right' }, 'Yes, that works.'),
      heading(tried.label, nameIn(tried.game, slip.i)),
      idea ? el('p', { class: 'idea' }, idea) : null,
      reasons.length ? el('p', {}, reasons.join(' ')) : null,
      inGame ? el('p', {}, inGame) : null,
      lines([{ name: 'What follows', moves: reply }], board),
      actions(button(last() ? 'Finish' : 'Next position', next, true)),
    );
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
    const board = () => desk.lay({
      fen: tried.ply.fenAfter, last: tried.ply, flipped: flipped(), shapes: desk.marks(tried.ply, { ...tried.moves[slip.i], best: null }),
    });
    board();
    put(
      heading(tried.label, nameIn(tried.game, slip.i)),
      why ? el('p', { class: 'idea' }, why) : null,
      el('p', {}, [
        tried.ply.uci === game.plies[slip.i].uci ? 'This is what you played in the game.' : null,
        reply[0] ? `The strongest answer is ${reply[0].san}.` : null,
        describeChange(tried.evals[slip.i].score, tried.evals[slip.i + 1].score),
      ].filter(Boolean).join(' ')),
      lines([{ name: 'What follows', moves: reply }], board),
      actions(button('Try again', ask, true), button('Show the answer', answer)),
    );
    $('lesson-detail').querySelector('.strong').focus({ preventScroll: true });
  }

  async function answer() {
    const { slip, evals } = step();
    const mine = ++turn;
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
    status(THEMES[pattern.theme].title, 'Done', 1);
    desk.caption('');
    put(
      el('h2', { tabindex: '-1' }, results.length ? `${right} of ${results.length} solved at the first try` : 'That was the lesson'),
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
    $('lesson-detail').querySelector('h2').focus({ preventScroll: true });
  }

  $('lesson-leave').addEventListener('click', close);
  return {
    open,
    close,
    play,
    /** Draw the position again, after a move that was started and taken back. */
    redraw: () => session && setBoard(),
    /** The position someone is asked about, for the board. */
    get fen() {
      return session ? step().game.plies[step().slip.i].fenBefore : null;
    },
  };
}
