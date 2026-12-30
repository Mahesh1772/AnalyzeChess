import { Chessground } from '../vendor/chessground/chessground.min.js';
import { parseGame, PgnError, readHeaders, siteOf, splitGames, withRatings } from './pgn.js';
import { judge, PRESETS, review } from './review.js';
import { formatScore, gameAccuracy, isError, LABELS, winPercent } from './score.js';
import { explain } from './explain.js';
import { loadOpenings } from './openings.js';
import { startEngines } from './loader.js';
import { askForThreads } from './threads.js';
import { phrase, tile, tileMarkup, title } from './labels.js';
import { estimator, reviewClock, timeLeft } from './eta.js';
import { branchOf, destsOf, endOf, explorer, isPromotion, takenBy } from './explore.js';
import { soundFor, sounds } from './sound.js';
import { voice, VOICES } from './voice.js';
import { fastForward } from './forward.js';
import { SUPABASE } from './config.js';
import { el } from './dom.js';
import { accounts, nameOf as accountName, PROVIDERS } from './account.js';
import { DEPTH, DEPTH_NAME, historyOf, packReview, rowFor, unpackEvals } from './history.js';
import { gameFrom, reviewQueue } from './queue.js';
import { latestGame } from './latest.js';
import { learning, PASTE } from './learn.js';
import { lessons } from './lesson.js';
import { deeperThan, merged } from './rescore.js';

const $ = (id) => document.getElementById(id);
const SIDE = { w: 'White', b: 'Black' };
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const DOWNLOAD_MB = 95;
const GLIDE = 220; // milliseconds
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Labels that get a mark in the move list, the squares and the graph. */
const stands = (label) => isError(label) || label === 'brilliant' || label === 'great';

const state = {
  game: null,
  evals: [],
  moves: [],
  accuracy: null,
  opening: null,
  at: 0, // how many moves have been played on the board
  line: null, // { moves, at, base, before, score, title } while looking at an engine line
  trial: null, // { game, at } while trying other moves: the game as it would have gone, see branchOf
  book: null,
  flipped: false,
  run: null,
  status: 'idle', // starting, download, draft, refine, deeper, done, stopped
  fresh: [], // positions checked again since the draft
  draftLabels: [],
  auto: null, // what moves the board by itself: replay, tour, play, forward or null
  pgn: '',
  depth: DEPTH.none, // how far this review was asked to go, see DEPTH
  mine: false, // opened from "My games"
  before: null, // the finished review that is being made again with a deeper setting, see rescore
};
let board = null;

// ---------- Setup ----------

let games = [];
let previewTimer = 0;

function readInput() {
  latest.close(); // Someone brought a game of their own.
  games = splitGames($('pgn').value);
  $('picker').hidden = games.length < 2;
  if (games.length > 1) {
    $('which').replaceChildren(
      ...games.map((g, i) => {
        const h = readHeaders(g);
        const date = h.Date && !h.Date.includes('?') ? `, ${h.Date}` : '';
        return el('option', { value: i }, `${i + 1}. ${h.White ?? 'White'} vs ${h.Black ?? 'Black'}${date}`);
      }),
    );
  }
  showAll();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(preview, 120);
}
/** Many games at once are only worth reviewing where the reviews can be kept. */
function showAll() {
  const some = Math.min(games.length, PASTE);
  $('review-all').hidden = !account.user;
  $('review-all').textContent = `Review ${some < games.length ? `the first ${some}` : `all ${some}`} games`;
  $('all-note').textContent = !account.available ? ''
    : account.user ? 'Or review them one after the other, at the Quick setting. They are kept in My games.'
      : 'Sign in to review all of them in one go and learn from your own mistakes.';
}
const chosenText = () => (games.length > 1 ? games[Number($('which').value) || 0] : $('pgn').value);

let offered = null; // a game from Chess.com that someone is being asked about
/** Put the pasted game's last position on the board, so people can see it is the right one. */
function preview() {
  if (document.body.dataset.view !== 'setup') return;
  let game = null;
  const text = offered ?? ($('pgn').value.trim() && chosenText());
  if (text) {
    try {
      game = parseGame(text);
    } catch {
      // Problems are explained when the form is sent, not while typing.
    }
  }
  // A game that is only being asked about leaves the form as it is.
  if (!offered) {
    if (game) fillRatings(game);
    else if (!$('pgn').value.trim()) clearRatings();
  }
  const last = game?.plies.at(-1);
  if (board.state.orientation === 'white') board.cancelMove(); // Same as in renderBoard.
  board.set({
    viewOnly: true, fen: last?.fenAfter ?? START, orientation: 'white', lastMove: last ? [last.from, last.to] : undefined,
  });
  board.setAutoShapes([]);
  drawn = shaped = '';
  renderEval(null, null, false);
  if (offered) renderPlayers(game, false);
  else {
    previewed = game;
    showRatings();
  }
  $('caption').replaceChildren(
    ...(game
      ? [
          el('b', {}, `${playerName('w', game)} vs ${playerName('b', game)}`),
          ` ${[lengthText(game), resultText(game)].filter(Boolean).join('. ')}`,
        ]
      : ['Your game appears here once you paste it.']),
  );
}

// ---------- Ratings ----------

const RATING = { w: $('rating-w'), b: $('rating-b') };
let previewed = null; // the game on the board while setting up
let ratedGame = null; // which game the fields were last filled for
let typed = false;

const ratingIn = (text) => {
  const value = text.trim();
  if (!value) return null;
  return /^\d+$/.test(value) && value >= 100 && value <= 4000 ? Number(value) : NaN;
};

/** Fill in what the PGN says, once per game, so nothing typed for that game is lost. */
function fillRatings({ headers, plies }) {
  const key = JSON.stringify([headers.White, headers.Black, headers.WhiteElo, headers.BlackElo, plies.map((p) => p.uci)]);
  if (key === ratedGame) return;
  // Ratings typed before any game was pasted still count, unless the PGN has its own.
  const early = ratedGame === null && typed;
  for (const color of ['w', 'b']) {
    const given = ratingIn(String(Number.parseInt(headers[`${SIDE[color]}Elo`], 10)));
    if (given || !early) RATING[color].value = given || '';
  }
  if (!early) $('rating-site').value = siteOf(headers);
  ratedGame = key;
  typed = false;
  showRatingError(null);
}
function clearRatings() {
  if (ratedGame === null) return;
  ratedGame = null;
  typed = false;
  RATING.w.value = RATING.b.value = '';
  $('rating-site').value = 'chess.com';
  showRatingError(null);
}

/** The closed line and the names by the board say what will be used. */
function showRatings() {
  const [white, black] = [ratingIn(RATING.w.value), ratingIn(RATING.b.value)];
  $('ratings-now').textContent = white || black
    ? `White ${white || 'unknown'}, Black ${black || 'unknown'}` : 'optional';
  renderPlayers(previewed && withRatings(previewed, { white: white || null, black: black || null }), false);
}

function showRatingError(color) {
  $('rating-error').textContent = color
    ? `${SIDE[color]}'s rating should be a whole number from 100 to 4000. You can also leave it blank.` : '';
  $('rating-error').hidden = !color;
  for (const side of ['w', 'b']) RATING[side].setAttribute('aria-invalid', String(side === color));
  if (!color) return;
  $('ratings').open = true;
  RATING[color].focus();
}

for (const input of [RATING.w, RATING.b, $('rating-site')]) {
  input.addEventListener('input', () => {
    typed = true;
    showRatingError(null);
    showRatings();
  });
}

function showError(message) {
  $('error').textContent = message ?? '';
  $('error').hidden = !message;
  $('pgn').setAttribute('aria-invalid', message ? 'true' : 'false');
}

// Browsers can restore the text after a reload without an input event.
window.addEventListener('pageshow', readInput);
$('pgn').addEventListener('input', () => {
  showError(null);
  readInput();
});
$('which').addEventListener('change', preview);
$('open-file').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  if (!file) return;
  $('pgn').value = await file.text();
  $('file').value = '';
  showError(null);
  readInput();
});
// The next game starts with the setting used for the last one, also on a later visit.
const PRESET_KEY = 'preset';
function rememberPreset(name) {
  try {
    localStorage.setItem(PRESET_KEY, name);
  } catch { /* Storage is blocked. The choice still lasts until the page closes. */ }
}
function restorePreset() {
  try {
    const name = localStorage.getItem(PRESET_KEY);
    const input = [...$('form').elements.preset].find((i) => i.value === name);
    if (input) input.checked = true;
  } catch { /* Keep the default. */ }
}
restorePreset();

$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  // The game list is already up to date here. Rebuilding it would reset the choice.
  try {
    const game = parseGame(chosenText());
    showError(null);
    fillRatings(game);
    const [white, black] = [ratingIn(RATING.w.value), ratingIn(RATING.b.value)];
    if (Number.isNaN(white)) return showRatingError('w');
    if (Number.isNaN(black)) return showRatingError('b');
    const preset = new FormData($('form')).get('preset');
    rememberPreset(preset);
    start(withRatings(game, { white, black, site: $('rating-site').value }), preset, chosenText().trim());
  } catch (err) {
    if (!(err instanceof PgnError)) console.error(err);
    showError(err instanceof PgnError ? err.message : 'This game could not be read.');
    $('pgn').focus();
  }
});

function setView(view) {
  document.body.dataset.view = view;
  $('setup').hidden = view !== 'setup';
  $('review').hidden = view !== 'review';
  $('lesson').hidden = view !== 'lesson';
  $('new-game').hidden = view !== 'review';
  window.scrollTo(0, 0);
}

function showSetup() {
  state.run?.abort();
  state.run = null;
  state.status = 'idle';
  setAuto(null);
  hush();
  lookout?.close();
  lookout = null;
  closePromotion();
  stayAwake(false);
  setView('setup');
  showTab('new');
  queue.resume();
  document.title = 'AnalyzeChess: free game review';
  preview();
}
$('new-game').addEventListener('click', showSetup);
$('stop').addEventListener('click', () => {
  if (state.before) return putBack();
  if (!draftReady()) return showSetup();
  // The draft is already a usable review, so stopping keeps it.
  state.run?.abort();
  finish('stopped');
  keep(DEPTH.early);
  render();
});

// ---------- Running the review ----------

const draftReady = () => state.moves.length > 0 && state.moves.every(Boolean);
const running = () => state.run !== null;
const working = () => running() || queue.state.busy;

const openings = () => loadOpenings(new URL('../data/openings.json', import.meta.url)).catch((err) => {
  console.warn(err); // Only names and "book" labels are lost.
  return null;
});

/** Clear the desk for a game. What is known about it already comes in `known`. */
function lay(game, known) {
  setAuto(null); // Whatever was moving belongs to the game before.
  Object.assign(state, {
    game, run: null, evals: new Array(game.plies.length + 1).fill(null), moves: [], accuracy: null,
    opening: null, at: 0, line: null, trial: null, book: null, fresh: [], draftLabels: [], mine: false, before: null, ...known,
  });
  lookout?.close();
  lookout = openLookout();
  heard = null;
  keeping = null;
  $('save-again').hidden = $('deeper').hidden = $('deeper-error').hidden = true;
  setView('review');
  buildMoves();
  buildSquares();
}

async function start(game, presetName, pgn) {
  latest.close();
  queue.pause(); // This one has someone waiting for it.
  const run = new AbortController();
  lay(game, { run, pgn, depth: DEPTH[presetName], status: 'starting' });
  keep(DEPTH.none);
  getGoing('Stop');
  setAuto(calm.matches ? null : 'replay');
  render();
  await work(run, presetName);
}

function getGoing(stop) {
  $('stop').textContent = stop;
  $('stop').classList.remove('spent');
  stayAwake(true);
  setStatus('Starting the engine', '', 0);
}

/** Have the engine review the game on the screen, start to finish. */
async function work(run, presetName) {
  const preset = PRESETS[presetName];
  const { game } = state;
  let set = null;
  let early = null;
  const clock = reviewClock(preset, eventful);
  try {
    const book = await openings();
    if (state.run !== run) return;
    state.book = book;
    state.opening = book?.nameFor(game) ?? null;
    render();
    const download = estimator();
    set = await startEngines(preset.engine, {
      signal: run.signal,
      onDownload: (part) => {
        if (state.run !== run) return;
        // The small engine drafts the review while the big one is on its way.
        if (!early && !state.before && part < 0.9) early = earlyDraft(game, book, run);
        download.add(part, 1 - part);
        const first = state.status !== 'download';
        state.status = 'download';
        setStatus(
          'Downloading the full engine',
          withTime(`${Math.round(part * DOWNLOAD_MB)} of ${DOWNLOAD_MB} MB`, download), part,
        );
        if (first) render();
      },
    });
    early?.stop();
    if (state.run !== run) return;
    await review({
      game,
      engines: set.engines,
      nodes: preset.nodes,
      recheck: preset.recheck,
      draft: preset.draft,
      isBook: book?.has,
      signal: run.signal,
      onUpdate: (update) => state.run === run && take(update, clock, early?.found),
    });
  } catch (err) {
    if (run.signal.aborted || state.run !== run) return;
    console.error(err);
    if (state.before) return putBack(err.message || 'The analysis stopped unexpectedly.');
    showSetup();
    showError(err.message || 'The analysis stopped unexpectedly. Try again.');
  } finally {
    early?.stop();
    set?.close();
  }
}

/** A quick draft from the small engine, shown while the full-strength one downloads. */
function earlyDraft(game, book, run) {
  const stopper = new AbortController();
  const stop = () => stopper.abort();
  run.signal.addEventListener('abort', stop, { once: true });
  const early = { found: null, stop };
  (async () => {
    const set = await startEngines('compact', { signal: stopper.signal });
    try {
      await review({
        ...PRESETS.quick, game, engines: set.engines, isBook: book?.has, signal: stopper.signal,
        onUpdate: (update) => {
          if (stopper.signal.aborted || state.run !== run) return;
          early.found = { evals: [...update.evals], moves: update.moves, accuracy: update.accuracy ?? null };
          Object.assign(state, early.found);
          if (update.phase !== 'draft') stop();
          renderSoon();
        },
      });
    } finally {
      set.close();
    }
  })().catch((err) => stopper.signal.aborted || console.warn(err));
  return early;
}

/** How far the review on the screen really went. */
const depthNow = () => (state.status === 'stopped' ? DEPTH.early : state.depth);

/**
 * Review the game on the screen again with a deeper setting. The finished review stays
 * until there is something better, see take(), and comes back if this doesn't get to the end.
 */
async function rescore(presetName) {
  if (running() || !deeperThan(depthNow()).includes(presetName)) return;
  queue.pause();
  const run = new AbortController();
  const { evals, moves, accuracy, fresh, draftLabels, depth, status } = state;
  Object.assign(state, {
    before: { evals, moves, accuracy, fresh, draftLabels, depth, status, keeping },
    run, depth: DEPTH[presetName], status: 'starting', draftLabels: moves.map((m) => m.label),
  });
  keeping = null; // What becomes of the earlier review is noted there, but no longer shown.
  $('save-again').hidden = $('deeper').hidden = $('deeper-error').hidden = true;
  getGoing('Cancel');
  $('stop').focus({ preventScroll: true }); // The button that was just used is gone.
  announce(`Reviewing again at the ${DEPTH_NAME[state.depth]} setting. Your earlier review stays until there is something better.`);
  render();
  await work(run, presetName);
}
/** Go back to the finished review, exactly as it was. `problem` says why, unless someone asked for it. */
function putBack(problem = null) {
  const { keeping: kept, ...review } = state.before;
  const focused = document.activeElement === $('stop');
  state.run.abort();
  Object.assign(state, review);
  keeping = kept;
  finish(review.status);
  document.title = matchTitle();
  if (focused) $('deeper').focus({ preventScroll: true });
  announce(problem ? '' : 'Your earlier review is back.');
  $('deeper-error').textContent = problem ? `${problem} Your earlier review is still here.` : '';
  $('deeper-error').hidden = !problem;
  keepShown(); // Someone may have signed in meanwhile.
  render();
}

/** Roughly how many positions will get the deeper look: both sides of every move that shifted the score. */
function eventful() {
  const { evals, moves } = state;
  const found = new Set();
  moves.forEach((move, i) => {
    if (!move || !evals[i] || !evals[i + 1]) return;
    if (isError(move.label) || Math.abs(winPercent(evals[i].score) - winPercent(evals[i + 1].score)) >= 3) {
      found.add(i).add(i + 1);
    }
  });
  return found.size;
}

/** One progress report from the engine. */
function take(update, clock, early) {
  const { phase, done, total } = update;
  const { before } = state;
  if (before) Object.assign(state, merged(state.game, before, update.evals, state.book?.has));
  else {
    // Until the new draft reaches a move, keep what the early one said about it.
    state.evals = early ? update.evals.map((e, i) => e ?? early.evals[i]) : update.evals;
    state.moves = early ? update.moves.map((m, i) => m ?? early.moves[i]) : update.moves;
    state.accuracy = update.accuracy ?? early?.accuracy ?? null;
  }
  clock.add(update);
  const wasReady = state.draftLabels.length > 0;
  const part = update.progress ?? (phase === 'scan' ? (done / total) * 0.6 : phase === 'done' ? 1 : null);

  if (phase === 'draft') {
    state.status = 'draft';
    state.draftEvals = [...update.evals];
    setStatus(before ? 'Looking deeper' : early ? 'Checking the draft' : 'First look at every move', `${done} of ${total}`, part);
  } else if (phase === 'done') {
    finish('done');
    keep(state.depth);
  } else {
    state.status = phase === 'recheck' ? 'deeper' : 'refine';
    state.fresh = update.evals.map((e, i) =>
      Boolean(e) && (phase === 'recheck' || !e.lines?.length || e !== state.draftEvals?.[i]));
    if (before) state.fresh = state.evals.map((e, i) => Boolean(before.fresh[i]) || e !== before.evals[i]);
    setStatus(
      phase === 'recheck' ? 'Last look at key moments' : 'Second look, deeper',
      withTime(`${done} of ${total}`, clock), part,
    );
  }
  if (!wasReady && draftReady()) {
    state.draftLabels = state.moves.map((m) => m.label);
    if (phase !== 'done') {
      $('stop').textContent = 'Finish early';
      announce('A draft review is ready. It is still being refined.');
      if (state.auto === 'replay') setAuto('tour');
    }
  }
  renderSoon();
}

/** Several engines can report at once. Draw once per frame at most. */
let drawing = false;
function renderSoon() {
  if (drawing) return;
  drawing = true;
  const draw = () => {
    if (!drawing) return;
    drawing = false;
    if (document.body.dataset.view === 'review') render();
  };
  requestAnimationFrame(draw);
  setTimeout(draw, 200); // Frames stop in a hidden tab.
}

function finish(status) {
  state.run = state.before = null;
  state.status = status;
  if (state.auto === 'replay' || state.auto === 'tour') setAuto(null);
  stayAwake(false);
  queue.resume();
  if (status === 'done') state.fresh = state.evals.map(() => true);
  showOutcome();
  // Keep the space so nothing moves, but take the button out of reach.
  if (document.activeElement === $('stop')) $('next').focus({ preventScroll: true });
  $('stop').classList.add('spent');
  document.title = `${status === 'done' ? 'Ready: ' : ''}${matchTitle()}`;
  announce(status === 'done' ? 'The review is ready.' : 'Finished early.');
}

function showOutcome() {
  const stopped = state.status === 'stopped';
  const about = stopped ? 'Parts of this are still a draft' : [resultText(state.game), lengthText(state.game)].filter(Boolean).join(', ');
  setStatus(stopped ? 'Finished early' : `${DEPTH_NAME[state.depth]} review ready`, [about, KEEPING[keeping?.status]].filter(Boolean).join('. '), 1);
  $('save-again').hidden = keeping?.status !== 'failed';
  $('deeper').hidden = !deeperThan(depthNow()).length;
}

/** The deeper settings, in the words they have in the form. */
function buildDeeperMenu() {
  $('deeper-choices').replaceChildren(...deeperThan(depthNow()).map((name) => {
    const { nextElementSibling: about } = $('form').querySelector(`[name="preset"][value="${name}"]`);
    return el('button', {
      type: 'button', class: 'choice',
      onclick() {
        $('deeper-menu').hidePopover();
        rescore(name);
      },
    }, ...about.cloneNode(true).childNodes);
  }));
}
$('deeper-menu').addEventListener('beforetoggle', (event) => event.newState === 'open' && buildDeeperMenu());

const matchTitle = () => `${playerName('w')} vs ${playerName('b')}`;
/** Book moves are settled by the openings list, so they get no second check to wait for. */
const moveIsFresh = (i) => Boolean(state.fresh[i] && state.fresh[i + 1]) || (state.draftLabels.length > 0 && state.moves[i]?.label === 'book');

const withTime = (count, clock) => [count, timeLeft(clock.seconds())].filter(Boolean).join(', ');

function setStatus(main, side, part) {
  if ($('status-main').textContent !== main) $('status-main').textContent = main;
  if ($('status-side').textContent !== side) $('status-side').textContent = side;
  if (part === null || part === undefined) return;
  const percent = Math.round(part * 100);
  $('bar').style.setProperty('--part', part);
  $('bar').setAttribute('aria-valuenow', percent);
  $('bar').classList.toggle('full', part >= 1);
  const text = state.status === 'starting' ? matchTitle() : `${Math.floor(percent / 5) * 5}% ${matchTitle()}`;
  if (document.title !== text) document.title = text;
}

/** Said once to screen readers. Progress itself is not announced. */
function announce(text) {
  $('announce').textContent = text;
}

// Phones would otherwise dim and pause the engine halfway through.
let lock = null;
async function stayAwake(on) {
  try {
    if (on && !document.hidden) lock = await navigator.wakeLock?.request('screen');
    if (!on || !working()) {
      await lock?.release();
      lock = null;
    }
  } catch {
    // Not allowed here. The review still runs.
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && working()) stayAwake(true);
});

// ---------- The board moving by itself ----------
//
// replay: plays the game while the first look is running
// tour:   walks through the key moments while the engine looks deeper
// play:   the Play button
// forward: runs ahead to the next mistake

let ticking = 0;
let toured = -1;
let forward = null; // { goal, stop, finish } while running ahead

function setAuto(mode) {
  clearTimeout(ticking);
  if (forward) {
    forward.stop();
    forward = null;
    glide();
  }
  state.auto = mode;
  if (mode === 'tour') toured = -1;
  if (mode && mode !== 'forward') ticking = setTimeout(tick, mode === 'tour' ? 1200 : 700);
  $('play').setAttribute('aria-label', mode ? 'Pause' : 'Play through the game');
  $('play').title = mode ? 'Pause (p)' : 'Play through the game (p)';
  $('play').querySelector('use').setAttribute('href', mode ? '#i-pause' : '#i-play');
}

let touchedDetail = -Infinity;
for (const type of ['pointermove', 'pointerdown']) {
  $('detail').addEventListener(type, () => (touchedDetail = performance.now()));
}
/** Wait while someone is busy with the explanation, or has scrolled the board away. */
const busyReading = () =>
  document.hidden || performance.now() - touchedDetail < 6000 || $('detail').matches(':focus-within')
  || !getSelection().isCollapsed
  || $('board').getBoundingClientRect().bottom < 160;

function tick() {
  const again = (ms) => (ticking = setTimeout(tick, ms));
  const n = state.game.plies.length;
  if (state.auto === 'replay') {
    const checked = state.status === 'draft' ? state.evals[state.at + 1] : true;
    if (state.at < n && checked && !document.hidden) show(state.at + 1);
    return again(550);
  }
  if (state.auto === 'play') {
    if (talking()) return again(300);
    if (state.at >= n) {
      setAuto(null);
      return render();
    }
    if (!document.hidden) show(state.at + 1);
    return again(1300);
  }
  if (state.auto !== 'tour') return;
  if (busyReading() || talking()) return again(800);
  const next = keyMoments().find((i) => i > toured);
  if (next === undefined) {
    // Been through them all: rest on the overview.
    setAuto(null);
    show(0);
    return;
  }
  toured = next;
  show(next + 1);
  // Long enough to read the explanation at an easy pace.
  again(3500 + 55 * $('detail').textContent.length);
}
function show(at) {
  state.at = at;
  render();
}
/** Run through the moves from `from` and stop at `goal`, whatever the labels say by then. */
function forwardTo(goal, from) {
  state.line = state.trial = null;
  setAuto('forward');
  forward = { goal, ...fastForward(from, goal, {
    show,
    done() {
      painted = []; // Told afresh, also when the run came back to the mistake it started from.
      byHand(() => {});
    },
  }) };
  glide(forward.pace);
  show(from);
}

// ---------- Moving around ----------

/** Something the person asked for: the board is theirs from here on. */
function byHand(change) {
  if (state.auto) setAuto(null);
  $('detail').setAttribute('aria-live', 'polite');
  change();
  render();
  $('detail').setAttribute('aria-live', 'off');
}
function goTo(at) {
  if (inLesson()) return lesson.goTo(at);
  byHand(() => {
    state.line = state.trial = null;
    state.at = Math.max(0, Math.min(state.game.plies.length, at));
  });
}
function step(by) {
  if (inLesson()) return lesson.step(by);
  if (!state.line && state.trial) {
    const { game, at } = state.trial;
    if (at + by <= game.from) return goTo(game.from);
    return byHand(() => (state.trial.at = Math.min(game.plies.length, at + by)));
  }
  if (!state.line) return goTo(state.at + by);
  const next = state.line.at + by;
  if (next < 0) return leaveLine();
  byHand(() => (state.line.at = Math.min(state.line.moves.length, next)));
}
function openLine(line, at) {
  // During a run the panel still explains the move it started from, and so do its lines.
  const from = forward ? painted[1] : state.at;
  byHand(() => Object.assign(state, { at: from, line: { ...line, at } }));
  // The buttons were just redrawn, so put keyboard focus back.
  $('detail').querySelector('[aria-current]')?.focus({ preventScroll: true });
}
function leaveLine() {
  byHand(() => (state.line = null));
}
/** One step out: from an engine line, or from the moves being tried, back to where it started. */
const leave = () => (state.line ? leaveLine() : byHand(() => (state.trial = null)));
function nextError() {
  if (forward) return forward.finish(); // Asked twice: no more waiting.
  const n = state.game.plies.length;
  for (let k = 0; k < n; k++) {
    const i = (state.at + k) % n;
    if (!isError(state.moves[i]?.label)) continue;
    // With none left ahead, it starts over from the beginning of the game.
    return calm.matches ? goTo(i + 1) : forwardTo(i + 1, i < state.at ? 0 : state.at);
  }
}
function flip() {
  state.flipped = !state.flipped;
  render();
}
function togglePlay() {
  if (state.auto) setAuto(null);
  else {
    state.line = state.trial = null;
    if (state.at >= state.game.plies.length) state.at = 0;
    setAuto('play');
  }
  render();
}

$('first').addEventListener('click', () => goTo(0));
$('prev').addEventListener('click', () => step(-1));
$('play').addEventListener('click', togglePlay);
$('next').addEventListener('click', () => step(1));
$('last').addEventListener('click', () => goTo(Infinity));
$('next-error').addEventListener('click', nextError);
$('flip').addEventListener('click', flip);
document.addEventListener('keydown', (event) => {
  if (inLesson()) return lessonKey(event);
  if ($('review').hidden || event.ctrlKey || event.metaKey || event.altKey) return;
  if (document.querySelector('.menu:popover-open')) return; // A menu needs the arrow keys and Escape itself.
  if (promoting) return event.key === 'Escape' && cancelPromotion();
  const action = {
    ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => goTo(0), End: () => goTo(Infinity),
    f: flip, m: nextError, p: togglePlay, Escape: () => (state.line || state.trial || forward) && leave(),
  }[event.key];
  if (!action) return;
  event.preventDefault();
  action();
});

function lessonKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('.menu:popover-open')) return;
  if (promoting) return event.key === 'Escape' && cancelPromotion();
  const action = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => goTo(0), End: () => goTo(Infinity) }[event.key];
  if (!action) return;
  event.preventDefault();
  action();
}

// ---------- Trying other moves ----------

/** The engine for moves that were not in the game. The review's own are busy, or already closed. */
let lookout = null;
function openLookout() {
  let set = null;
  const explore = explorer({
    start: async () => (await (set ??= startEngines('compact', { copies: 1 }))).engines[0],
    drop: () => {
      const old = set;
      set = null;
      old?.then((s) => s.close(), () => {});
    },
    onFound: renderSoon,
  });
  return {
    ...explore,
    get failed() {
      return explore.failed;
    },
    close() {
      explore.close();
      set?.then((s) => s.close(), () => {});
    },
  };
}

const ucisOf = (plies) => plies.map((p) => p.uci);

/** What is on the board right now, whichever way it got there. */
function place() {
  const { line, trial, game } = state;
  if (line) {
    const last = line.moves[line.at - 1];
    return { moves: [...line.before, ...ucisOf(line.moves.slice(0, line.at))], fen: last?.fen ?? line.base, last };
  }
  const plies = (trial?.game ?? game).plies.slice(0, trial?.at ?? state.at);
  return { moves: ucisOf(plies), fen: plies.at(-1)?.fenAfter ?? game.startFen, last: plies.at(-1) };
}

const endings = new WeakMap();
/** What is known about position `i` of the moves being tried: from the review, while it is still the same game. */
function trialEval({ game }, i) {
  if (i <= game.from && state.evals[i]) return state.evals[i];
  const ply = game.plies[i - 1];
  if (ply && !endings.has(ply)) endings.set(ply, endOf(ply.fenAfter));
  return (ply && endings.get(ply)) ?? lookout.get(ucisOf(game.plies.slice(0, i)));
}

/** The game being shown with its evaluations and labels: the real one, or the one being tried. */
function scene() {
  const { trial } = state;
  if (!trial) return state;
  const evals = Array.from({ length: trial.game.plies.length + 1 }, (_, i) => trialEval(trial, i));
  return { game: trial.game, at: trial.at, evals, moves: judge(trial.game, evals, state.book?.has) };
}

/** Point the engine at what is on the board, if the review doesn't already cover it. */
function lookAt(here, { game, at, evals }) {
  const wanted = [];
  const want = (moves, fen) => wanted.push({ startFen: state.game.startFen, moves, turn: fen.split(' ')[1] });
  if (state.line) {
    if (!endOf(here.fen)) want(here.moves, here.fen);
  } else if (state.trial) {
    // A move is judged by the positions on both sides of it.
    for (const i of [at, at - 1]) {
      if (evals[i] && (i <= game.from || !evals[i].lines.length)) continue;
      want(here.moves.slice(0, i), game.plies[i - 1]?.fenAfter ?? game.startFen);
    }
  }
  lookout.look(wanted);
}

function tryMove(uci) {
  if (inLesson()) return lesson.play(uci);
  const ucis = [...place().moves, uci];
  const branch = branchOf(state.game, ucis);
  // The move that was played anyway just moves the game along.
  if (branch.from === ucis.length) return goTo(ucis.length);
  byHand(() => {
    state.line = null;
    const { trial } = state;
    // Playing the next move again keeps the ones after it.
    if (trial && ucis.every((u, i) => trial.game.plies[i]?.uci === u)) trial.at = ucis.length;
    else state.trial = { game: branch, at: ucis.length };
  });
}

let promoting = null;
function closePromotion() {
  promoting?.remove();
  promoting = null;
}
function cancelPromotion() {
  closePromotion();
  drawn = ''; // The pawn has already moved on the board, so put it back.
  if (inLesson()) return lesson.redraw();
  render();
}
function choosePromotion(orig, dest) {
  closePromotion();
  const color = dest[1] === '8' ? 'white' : 'black';
  const file = 'abcdefgh'.indexOf(dest[0]);
  const choices = [['q', 'queen'], ['n', 'knight'], ['r', 'rook'], ['b', 'bishop']];
  promoting = el('div', {
    class: 'promotion', role: 'dialog', 'aria-label': 'Promote to', onclick: (event) => event.target === promoting && cancelPromotion(),
  }, el('div', {
    class: (color === 'white') === state.flipped ? 'from-below' : undefined,
    style: `left:${(state.flipped ? 7 - file : file) * 12.5}%`,
  }, ...choices.map(([letter, role]) => el('button', {
    type: 'button', 'aria-label': role, onclick: () => (closePromotion(), tryMove(orig + dest + letter)),
  }, pieceIcon(role, color)))));
  $('board').parentElement.append(promoting);
  promoting.querySelector('button').focus();
}
function moved(orig, dest) {
  if (isPromotion(inLesson() ? lesson.fen : place().fen, orig, dest)) choosePromotion(orig, dest);
  else tryMove(orig + dest);
}

// ---------- Sound and voice ----------

const APART = 130; // Least milliseconds between two moves that sound while running ahead.
let heard = null; // the moves on the board when it last made a sound
let knocked = -Infinity; // when that was
/**
 * Stepping back takes a move away, so it is a plain knock. Anywhere else, the move on the board says what it
 * sounds like. `passing`: only on the way to another move, so it may be left out.
 */
function hear({ moves, last, passing = forward && state.at !== forward.goal }) {
  const now = moves.join(' ');
  const skipped = passing && performance.now() - knocked < APART;
  if (heard !== null && heard !== now && moves.length && !skipped) {
    knocked = performance.now();
    sounds.play(heard.slice(0, heard.lastIndexOf(' ')) === now ? 'move' : soundFor(last));
  }
  heard = now;
}

function showSound() {
  $('sound').setAttribute('aria-pressed', String(sounds.on));
  $('sound').title = sounds.on ? 'Move sounds are on' : 'Move sounds are off';
  $('sound').querySelector('use').setAttribute('href', sounds.on ? '#i-sound' : '#i-mute');
}
$('sound').addEventListener('click', () => {
  sounds.on = !sounds.on;
  sounds.play('move');
  showSound();
});
showSound();

let said = null; // which move was last read out, or is about to be
let saying = 0;
const talking = () => saying !== 0 || voice.speaking;
function hush() {
  clearTimeout(saying);
  saying = 0;
  said = null;
  voice.stop();
}
function say(text) {
  clearTimeout(saying);
  voice.stop();
  // Let someone skipping through moves get to the one they want.
  saying = setTimeout(() => {
    saying = 0;
    voice.speak(text);
  }, 350);
}
const spokenText = ({ game, moves, evals }, i) => {
  const { idea, aloud } = explain({ game, moves, evals, index: i });
  return [`${game.plies[i].san} ${phrase(moves[i].label)}.`, idea, ...aloud].filter(Boolean).join(' ');
};
/** Read out the move on the board, once, when there is something final enough to say. */
function narrate(here, shown) {
  if (state.line) return; // Looking at a line doesn't change what is explained.
  const i = shown.at - 1;
  const settled = !state.trial || shown.evals[i + 1]?.pass >= 2;
  const key = i >= 0 && state.auto !== 'replay' && !forward ? here.moves.join(' ') : null;
  if (key === said) return;
  if (key === null) return hush();
  if (!shown.moves[i] || !settled) {
    if (said !== null) hush();
    return;
  }
  said = key;
  if (state.trial) announce(`${nameOf(i, shown.game)} ${phrase(shown.moves[i].label)}.`);
  if (voice.kind !== 'off') say(spokenText(shown, i));
}

function buildVoiceMenu() {
  $('voice-choices').replaceChildren(...VOICES.map(({ id, name, note }) =>
    el('label', {},
      el('input', { type: 'radio', name: 'voice', value: id, onchange: () => chooseVoice(id) }),
      el('span', {}, el('b', {}, name), note ? ` ${note}` : ''))));
  showVoice();
}
function chooseVoice(id) {
  voice.choose(id);
  said = null; // Read the move on the board straight away, as a sample.
  showVoice();
  if (document.body.dataset.view === 'review') render();
  if (inLesson() && id !== 'off') lesson.read();
}
let voiceNews = null;
function showVoice() {
  const on = voice.kind !== 'off';
  $('voice').classList.toggle('on', on);
  $('voice').title = on ? 'Moves are read aloud' : 'Read moves aloud';
  // In a lesson, one button offers to read it and later reads it again.
  if (on) $('lesson-voice').removeAttribute('popovertarget');
  else $('lesson-voice').setAttribute('popovertarget', 'voice-menu');
  $('lesson-voice').querySelector('span').textContent = on ? 'Read again' : 'Read aloud';
  for (const input of $('voice-choices').querySelectorAll('input')) input.checked = input.value === voice.kind;
  const { status, part, message } = voiceNews ?? {};
  const loading = on && status === 'loading';
  $('voice-status').textContent = !on ? '' : message
    ?? (loading ? `Downloading the voice${part ? `, ${Math.round(part * 100)}%` : ''}.` : '');
}
voice.onState((news) => {
  voiceNews = news;
  showVoice();
});

$('lesson-voice').addEventListener('click', () => voice.kind !== 'off' && lesson.read());

// ---------- Menus ----------

/** Open a menu by the button that was pressed for it, inside the window. Low on the screen, it goes above the button. */
function placeMenu(name) {
  let opener = $(name);
  for (const button of document.querySelectorAll(`[popovertarget="${name}-menu"]`)) {
    button.addEventListener('click', () => (opener = button));
  }
  $(`${name}-menu`).addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const box = opener.getBoundingClientRect();
    const room = document.documentElement.clientWidth;
    const width = Math.min(352, room - 16);
    const above = box.top > innerHeight * 0.55;
    Object.assign($(`${name}-menu`).style, {
      width: `${width}px`, left: `${Math.max(8, Math.min(room - 8, box.right + 60) - width)}px`,
      top: above ? 'auto' : `${box.bottom + 6}px`, bottom: above ? `${innerHeight - box.top + 6}px` : 'auto',
    });
  });
}
placeMenu('voice');
placeMenu('pieces');
placeMenu('account');
placeMenu('deeper');

// The pictures are in css/pieces.css. The first set is the default, also in index.html.
const PIECE_SETS = [['merida', 'Merida'], ['celtic', 'Celtic'], ['fantasy', 'Fantasy']];
const PIECES_KEY = 'pieces';
function buildPiecesMenu() {
  try {
    const saved = localStorage.getItem(PIECES_KEY);
    if (PIECE_SETS.some(([id]) => id === saved)) document.documentElement.dataset.pieces = saved;
  } catch { /* Keep the default. */ }
  $('pieces-choices').replaceChildren(...PIECE_SETS.map(([id, name]) => el('label', {},
    el('input', {
      type: 'radio', name: 'pieces', value: id, checked: document.documentElement.dataset.pieces === id,
      onchange: () => choosePieces(id),
    }),
    el('b', {}, name),
    el('span', { class: 'set', 'data-pieces': id },
      ...['white', 'black'].flatMap((color) => ['king', 'queen', 'knight'].map((role) => pieceIcon(role, color)))))));
}
function choosePieces(id) {
  document.documentElement.dataset.pieces = id;
  try {
    localStorage.setItem(PIECES_KEY, id);
  } catch { /* Storage is blocked. The choice still lasts until the page closes. */ }
}

// ---------- Account and My games ----------

const account = accounts();
/** Null for guests. */
const history = () => (account.user ? historyOf(account.client) : null);
let known = null; // the id of the person whose games are listed

let queueing = false;
const queue = reviewQueue({
  start: ({ signal }) => startEngines('compact', { signal }),
  openings,
  onChange() {
    if (queueing !== queue.state.busy) stayAwake(queueing = queue.state.busy);
    learn.draw();
  },
  onSaved(row, lessons) {
    learn.reviewed(row, lessons);
    if (!$('games').hidden && !picked) loadGames(false); // Not under the hands of someone choosing.
  },
});
const latest = latestGame({
  who: { get: () => learn.username, set: (name) => (learn.username = name) },
  onOffer(pgn) {
    offered = pgn;
    preview();
  },
  onTake(pgn) {
    $('pgn').value = pgn;
    showError(null);
    readInput();
    $('form').requestSubmit();
  },
});
const learn = learning({
  history, queue, openings, onGames: () => loadGames(false), onNames: () => listed.length && showGames(moreGames), onLesson: openLesson,
});

/** What a lesson may do with the board and the names beside it. */
const lesson = lessons({
  openings,
  engine: () => startEngines('compact', { copies: 1 }),
  desk: {
    lay: layBoard,
    marks: (ply, move) => () => marksOf(ply, move),
    movesRow: (...about) => movesRow(...about),
    players: (game, flipped, fen) => renderPlayers(game, flipped, fen),
    caption: (text) => ($('caption').textContent = text),
    hear: (here) => hear(here),
    glide: (pace) => glide(pace),
    calm: () => calm.matches,
    steps({ back, on }) {
      $('first').disabled = $('prev').disabled = !back;
      $('next').disabled = $('last').disabled = !on;
    },
    say: (text) => voice.kind !== 'off' && say(text),
    hush: () => hush(),
    clear() {
      heard = null;
      hush();
      this.steps({ back: false, on: false });
      layBoard({ fen: START, flipped: false });
      renderPlayers(null, false);
      $('caption').textContent = '';
    },
  },
  onLeave() {
    state.flipped = turned;
    showSetup();
    openGames();
  },
});
const inLesson = () => document.body.dataset.view === 'lesson';
let turned = false; // which way the board was before the lesson
function openLesson(about) {
  turned = state.flipped;
  setView('lesson');
  document.title = 'Lesson: AnalyzeChess';
  lesson.open(about);
}
$('review-all').addEventListener('click', async () => {
  $('review-all').disabled = true;
  try {
    const { added, text } = await learn.addAll(games);
    if (added) openGames();
    else showError(text);
  } catch (err) {
    console.warn(err);
    showError('These games could not be saved. Check your connection and try again.');
  }
  $('review-all').disabled = false;
});

function showAccount() {
  $('account').hidden = !account.available;
  if (!account.available) return;
  const { user, busy, error } = account;
  $('account').classList.toggle('on', Boolean(user));
  $('account').title = user ? `Signed in as ${accountName(user)}` : 'Sign in';
  $('tabs').hidden = !user;
  showAll();
  $('kept-where').textContent = user ? 'The game and its review are saved in My games.' : 'Your game stays on your device.';
  $('account-error').textContent = error ?? '';
  $('account-error').hidden = !error;
  const button = (text, act, off = false) => el('button', { type: 'button', class: 'button', disabled: off, onclick: act }, text);
  const buttons = (...all) => el('div', { class: 'menu-buttons' }, ...all);
  // Both of these leave the page or the review, which would throw away what the engine is doing.
  const wait = running() ? el('p', { class: 'fine' }, 'Available when this review has finished.') : null;
  $('account-menu').replaceChildren(...(busy ? [el('p', { role: 'status' }, 'Signing in.')] : user ? [
    el('h2', {}, `Signed in as ${accountName(user)}`),
    buttons(button('My games', openGames, running()), button('Sign out', signOut)), wait ?? '',
  ] : [
    el('h2', {}, 'Sign in to keep your games'),
    el('p', { class: 'fine' }, 'Your games and reviews are saved, so you can open them again on any device and learn from the mistakes you repeat. Without an account, they stay on this one.'),
    buttons(...SUPABASE.providers.map((id) => {
      const choice = button(`Continue with ${PROVIDERS[id]}`, () => signIn(id), running());
      choice.classList.add('provider');
      choice.prepend(icon(`#i-${id}`));
      return choice;
    })), wait ?? '',
  ]));
}
$('account-menu').addEventListener('beforetoggle', (event) => event.newState === 'open' && showAccount());

account.onChange(() => {
  const id = account.user?.id ?? null;
  if (id !== known) {
    known = id;
    picked = null;
    learn.use(account.user);
    latest.use(account.user);
    listed = [];
    $('games-list').replaceChildren();
    if (!id) {
      // On a shared computer, the next person shouldn't find someone's games on the screen.
      if (inLesson()) lesson.close();
      if (state.mine) {
        $('pgn').value = '';
        readInput();
        showSetup();
      }
      showTab('new');
    } else keepShown();
  }
  showAccount();
});

async function signOut() {
  $('account-menu').hidePopover();
  await account.signOut();
}

// Signing in goes to another page and back, so what was on the screen is put aside until then.
const ASIDE = 'before-sign-in';
async function signIn(provider) {
  $('account-menu').querySelectorAll('button').forEach((b) => (b.disabled = true));
  const reviewed = document.body.dataset.view === 'review';
  const form = {
    pgn: $('pgn').value, which: $('which').value, preset: new FormData($('form')).get('preset'),
    white: RATING.w.value, black: RATING.b.value, site: $('rating-site').value,
  };
  const row = reviewed ? { ...await rowFor(state.pgn, state.game), ...packed(depthNow()) } : null;
  // A file with thousands of games can be too big to put aside. Then only the chosen one is.
  for (const aside of [{ form, row }, { form: { ...form, pgn: chosenText(), which: '' }, row }]) {
    try {
      sessionStorage.setItem(ASIDE, JSON.stringify(aside));
      break;
    } catch { /* Try the smaller one, or leave without. */ }
  }
  if (!await account.signIn(provider)) sessionStorage.removeItem(ASIDE);
  showAccount();
}
function takeBack() {
  let aside = null;
  try {
    aside = JSON.parse(sessionStorage.getItem(ASIDE));
    sessionStorage.removeItem(ASIDE);
  } catch { /* Storage is blocked, so nothing was put aside. */ }
  if (!aside) return;
  const { form, row } = aside;
  fillForm(form.pgn, form);
  const preset = [...$('form').elements.preset].find((i) => i.value === form.preset);
  if (preset) preset.checked = true;
  // Whichever is ready last, the account or the review, sees to it that the review is saved.
  if (row) showRow(row).then(keepShown, (err) => console.warn(err));
}
/** Put a game in the form, with ratings that may differ from the ones in its PGN. */
function fillForm(pgn, { white, black, site, which }) {
  $('pgn').value = pgn;
  showError(null);
  readInput();
  if (which) $('which').value = which; // First, because the ratings belong to the chosen game.
  try {
    fillRatings(parseGame(chosenText()));
  } catch { /* Not a whole game yet. */ }
  RATING.w.value = white ?? '';
  RATING.b.value = black ?? '';
  if (site) $('rating-site').value = site;
}

const KEEPING = { saving: 'Saving', saved: 'Saved in My games', failed: 'Not saved' };
let keeping = null; // { status } of the review on the screen
const packed = (depth) => ({ depth, review: packReview(state) });
/** Save the game on the screen, with its review unless `depth` says there is none yet. */
async function keep(depth) {
  const games = history();
  if (!games) return;
  const mine = (keeping = { depth, status: 'saving' });
  const { game, pgn } = state;
  // Taken now, because the person may open another game while this is on its way.
  const { review: found } = depth ? packed(depth) : { review: null };
  const show = (status) => {
    mine.status = status;
    if (keeping === mine && depth && document.body.dataset.view === 'review') showOutcome();
  };
  show('saving');
  try {
    const row = await rowFor(pgn, game);
    await games.save(row, depth, found);
    show('saved');
    // The game itself is safe by now, so a failure here is no reason to say otherwise.
    if (depth) learn.makeRoom(row.fingerprint).catch((err) => console.warn(err));
  } catch (err) {
    console.warn(err);
    show('failed'); // A game that could not be saved at the start gets another try with its review.
  }
}
/** Save a finished review that was made as a guest. */
function keepShown() {
  if (document.body.dataset.view !== 'review' || running() || !draftReady() || state.mine || keeping) return;
  keep(depthNow());
}
$('save-again').addEventListener('click', () => keep(keeping.depth));

function showTab(name) {
  const games = name === 'games';
  $('new').hidden = games;
  $('games').hidden = !games;
  $('tab-new').setAttribute('aria-pressed', String(!games));
  $('tab-games').setAttribute('aria-pressed', String(games));
}
$('tab-new').addEventListener('click', () => showTab('new'));
$('tab-games').addEventListener('click', openGames);

let listed = [];
let asked = 0;
let picked = null; // the ids chosen so far, while someone is choosing games to delete
let moreGames = false;
function openGames() {
  if ($('account-menu').matches(':popover-open')) $('account-menu').hidePopover();
  if (inLesson()) return lesson.close(); // Which comes back here.
  if (document.body.dataset.view === 'review') showSetup();
  picked = null;
  showTab('games');
  $('games-title').focus({ preventScroll: true });
  loadGames(false);
  learn.refresh();
}
async function loadGames(more) {
  const games = history();
  if (!games) return;
  const turn = ++asked; // Only the latest answer counts.
  $('games-status').textContent = listed.length ? '' : 'Loading your games.';
  try {
    const page = await games.list(more ? listed.length : 0);
    if (turn !== asked) return;
    listed = more ? [...listed, ...page.rows.filter((row) => !listed.some((l) => l.id === row.id))] : page.rows;
    showGames(page.more);
  } catch (err) {
    if (turn !== asked) return;
    console.warn(err);
    $('games-status').textContent = 'Your games could not be loaded. Check your connection and try again.';
    $('games-more').replaceChildren(el('button', { type: 'button', class: 'link', onclick: () => loadGames(more) }, 'Try again'));
  }
}
function showGames(more) {
  moreGames = more;
  if (picked) picked = listed.length ? new Set(listed.map((row) => row.id).filter((id) => picked.has(id))) : null;
  $('games-status').textContent = listed.length ? '' : 'No games yet. Every game you analyze while signed in is kept here.';
  $('games-list').replaceChildren(...listed.map(picked ? pickItem : gameItem));
  showBar();
  $('games-more').replaceChildren(
    more ? el('button', { type: 'button', class: 'link', onclick: () => loadGames(true) }, 'Show more') : '',
    listed.length && !picked ? twice('Delete all my games', 'Really delete all of them?', { class: 'link' }, async () => {
      await history().removeAll();
      learn.removedAll();
      await loadGames(false);
    }) : '',
  );
}
/** Above the list: a way to start choosing, and then what to do with the chosen ones. */
function showBar() {
  const bar = $('games-bar');
  bar.hidden = !listed.length;
  bar.classList.toggle('picking', Boolean(picked));
  const button = (text, act, kind = 'link') => el('button', { type: 'button', class: kind, onclick: act }, text);
  if (!picked) return bar.replaceChildren(button('Select', () => choosing(true)));
  const all = picked.size === listed.length;
  const chosen = plural(picked.size, 'game');
  bar.replaceChildren(
    el('b', { role: 'status' }, picked.size ? `${chosen} selected` : 'Select the games to delete'),
    button(all ? 'Select none' : `Select all ${listed.length}`, () => {
      picked = new Set(all ? [] : listed.map((row) => row.id));
      showGames(moreGames);
      $('games-bar').querySelector('button').focus({ preventScroll: true });
    }),
    picked.size ? twice(`Delete ${chosen}`, `Really delete ${chosen}?`, { class: 'button' }, async () => {
      const ids = [...picked];
      await history().removeMany(ids);
      learn.removed(ids);
      listed = listed.filter((row) => !ids.includes(row.id));
      picked = null;
      await loadGames(false);
      $('games-title').focus({ preventScroll: true });
    }) : '',
    button('Cancel', () => choosing(false)),
  );
}
function choosing(on) {
  picked = on ? new Set() : null;
  showGames(moreGames);
  $('games-bar').querySelector('button').focus({ preventScroll: true });
  if (!on) loadGames(false); // Reviews may have come in meanwhile.
}
/** A game in the list while choosing: all of it is the checkbox. */
function pickItem(row) {
  return el('li', { 'data-outcome': learn.outcome(row) ?? undefined }, el('label', { class: 'open pick' },
    el('input', {
      type: 'checkbox', checked: picked.has(row.id),
      onchange(event) {
        if (event.target.checked) picked.add(row.id);
        else picked.delete(row.id);
        showBar();
      },
    }),
    el('div', {}, ...gameText(row))));
}
function dayText(date) {
  const [, y, m, d] = /^(\d{4})\.(\d\d)\.(\d\d)$/.exec(date ?? '') ?? [];
  return y ? new Date(y, m - 1, d).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null;
}
const gameNames = (row) => `${row.white ?? 'White'} vs ${row.black ?? 'Black'}`;
const OUTCOME = { won: 'You won', lost: 'You lost' };
function gameText(row) {
  const { accuracy } = row;
  const result = OUTCOME[learn.outcome(row)] ?? resultText({ result: row.result });
  const percent = (n) => (typeof n === 'number' ? n.toFixed(1) : 'n/a');
  return [
    el('b', {}, gameNames(row)),
    el('span', {}, [result, dayText(row.played_on), row.opening].filter(Boolean).join(', ') || 'No details'),
    el('span', {}, [DEPTH_NAME[row.depth], accuracy ? `accuracy ${percent(accuracy.w)} and ${percent(accuracy.b)}` : null].filter(Boolean).join(', ')),
  ];
}
function gameItem(row) {
  const names = gameNames(row);
  return el('li', { 'data-outcome': learn.outcome(row) ?? undefined },
    el('button', { type: 'button', class: 'open', onclick: (event) => openGame(row.id, event.currentTarget) }, ...gameText(row)),
    twice(icon('#i-bin'), 'Delete?', { class: 'delete', 'aria-label': `Delete ${names}`, title: 'Delete this game' }, async () => {
      await history().remove(row.id);
      learn.removed([row.id]);
      listed = listed.filter((l) => l !== row);
      await loadGames(false);
    }));
}
/** A button that asks once more before it does something that can't be undone. */
function twice(face, question, props, act) {
  const button = el('button', { type: 'button', ...props }, face);
  const label = props['aria-label'];
  const reset = () => {
    button.classList.remove('sure');
    button.replaceChildren(face);
    if (label) button.setAttribute('aria-label', label);
  };
  button.addEventListener('blur', reset);
  button.addEventListener('click', async () => {
    if (!button.classList.contains('sure')) {
      button.classList.add('sure');
      button.replaceChildren(question);
      button.removeAttribute('aria-label');
      button.focus(); // Safari doesn't by itself, and leaving the button is what takes the question back.
      return;
    }
    button.disabled = true;
    try {
      await act();
    } catch (err) {
      console.warn(err);
      $('games-status').textContent = 'That could not be deleted. Check your connection and try again.';
    }
    button.disabled = false;
    reset();
  });
  return button;
}

async function openGame(id, button) {
  button.disabled = true;
  const turn = ++asked;
  try {
    const row = await history().open(id);
    if (turn === asked) await showRow(row, true);
  } catch (err) {
    console.warn(err);
    if (turn === asked) $('games-status').textContent = 'This game could not be opened. Check your connection and try again.';
  }
  button.disabled = false;
}
/** Show a saved review without the engine. A game that has none yet goes back into the form. */
async function showRow(row, mine = false) {
  const game = gameFrom(row);
  fillForm(row.pgn, { white: row.white_rating, black: row.black_rating, site: game.headers.RatingSite });
  const evals = row.review && unpackEvals(row.review, game);
  if (!evals) return showSetup();
  const book = await openings();
  const moves = judge(game, evals, book?.has);
  lay(game, {
    evals, moves, book, mine, pgn: row.pgn, depth: row.depth, opening: book?.nameFor(game) ?? null,
    accuracy: gameAccuracy(moves, game.plies.map((p) => p.color)),
  });
  finish(row.depth === DEPTH.early ? 'stopped' : 'done');
  document.title = matchTitle();
  render();
}

// ---------- Drawing ----------

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function playerName(color, game = state.game) {
  return game?.headers[SIDE[color]]?.replace(/^\?$/, '') || SIDE[color];
}

function buildBoard() {
  // The board only listens for pieces being moved if it is built that way. preview() then locks it.
  board = Chessground($('board'), {
    viewOnly: false,
    coordinates: true,
    movable: { free: false, showDests: true, events: { after: moved } },
    premovable: { enabled: false },
    // Whoever reaches for a piece wants the board to hold still.
    events: { select: () => state.auto && byHand(() => {}) },
    animation: { enabled: !calm.matches, duration: GLIDE },
    drawable: {
      enabled: false, visible: true,
      brushes: { better: { key: 'better', color: '#1f7a45', opacity: 1, lineWidth: 11 } },
    },
  });
  calm.addEventListener('change', () => board.set({ animation: { enabled: !calm.matches } }));
}
/** How long a piece takes to its square. Moves that follow each other quickly leave it less time. */
const glide = (pace = GLIDE) => board.set({ animation: { enabled: !calm.matches, duration: Math.min(GLIDE, pace) } });

/**
 * An arrow for the better move. The board's own arrows are always straight, so
 * a knight's is drawn here: two squares along, then one across, like the piece moves.
 */
function betterArrow(uci) {
  const [orig, dest] = [uci.slice(0, 2), uci.slice(2, 4)];
  const turn = state.flipped ? -1 : 1;
  const x = (dest.charCodeAt(0) - orig.charCodeAt(0)) * turn;
  const y = (orig[1] - dest[1]) * turn;
  if (Math.abs(x * y) !== 2) return { orig, dest, brush: 'better' };
  // A square is 100 wide and this starts in the middle of one. The sizes match the straight arrows.
  const long = Math.abs(x) > Math.abs(y) ? [x * 100, 0] : [0, y * 100];
  const [across, down] = long[0] ? [0, y] : [x, 0];
  const angle = (Math.atan2(down, across) * 180) / Math.PI;
  const html = `<g class="knight-arrow"><path d="M50 50l${long.join(' ')}l${across * 60} ${down * 60}"/>`
    + `<path class="head" transform="translate(${50 + x * 100} ${50 + y * 100}) rotate(${angle})" d="M-51-34.500V34.500L1 0z"/></g>`;
  return { orig, customSvg: { html, center: 'orig' } };
}
/** Three quick beats on the square a better move goes to. */
const beat = (uci) => ({
  orig: uci.slice(2, 4), customSvg: { html: '<rect class="beat" x="5" y="5" width="90" height="90" rx="9"/>', center: 'orig' },
});

let drawn = '';
let shaped = '';
/** The engine reports many times a second. The board is only touched for real changes, or it would drop a piece being dragged. */
function renderBoard({ fen, last }, { game, at, moves }) {
  const orientation = state.flipped ? 'black' : 'white';
  const position = [fen, last?.uci, orientation].join();
  if (position !== drawn) {
    drawn = position;
    closePromotion();
    // Turning the board lets go of any piece by itself. Doing it here as well would queue a redraw
    // of the old board, after which the library takes the new arrows for drawn.
    if (board.state.orientation === orientation) board.cancelMove();
    const color = fen.split(' ')[1] === 'w' ? 'white' : 'black';
    board.set({
      viewOnly: false, fen, orientation, turnColor: color, movable: { color, dests: destsOf(fen) },
      lastMove: last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : undefined,
    });
  }
  const ply = state.line || forward ? null : game.plies[at - 1]; // Marks would only flash by while running ahead.
  const move = ply ? moves[at - 1] : null;
  const { line } = state;
  // Its first move is the better one. The rest only show where that leads.
  const better = line?.title === 'Better' && line.at === 1 ? line.moves[0].uci : null;
  const marks = [position, move?.label, move?.best, better].join();
  if (marks === shaped) return;
  shaped = marks;
  board.setAutoShapes([...(better ? [beat(better)] : []), ...(move ? marksOf(ply, move) : [])]);
}
/** A move's label on its square and, after a mistake, an arrow for the better move. */
function marksOf(ply, move) {
  const shapes = isError(move.label) && move.best ? [betterArrow(move.best), beat(move.best)] : [];
  // On the corner of the square, but inside the board at its edges.
  const right = (ply.to[0] === 'h') !== state.flipped && (ply.to[0] === 'h' || ply.to[0] === 'a') ? 60 : 70;
  const top = ply.to[1] === (state.flipped ? '1' : '8') ? 0 : -14;
  shapes.push({
    orig: ply.to,
    customSvg: { html: `<g transform="translate(${right} ${top}) scale(1.7)">${tileMarkup(move.label)}</g>`, center: 'orig' },
  });
  return shapes;
}
/** Put any position on the board, outside of a review. `free` lets the side to move play. `shapes` is asked once the board has turned. */
function layBoard({ fen, last, flipped, free = false, shapes = () => [] }) {
  state.flipped = flipped;
  drawn = shaped = '';
  closePromotion();
  const orientation = flipped ? 'black' : 'white';
  if (board.state.orientation === orientation) board.cancelMove(); // Same as in renderBoard.
  const color = fen.split(' ')[1] === 'w' ? 'white' : 'black';
  board.set({
    viewOnly: false, fen, orientation, turnColor: color, lastMove: last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : undefined,
    movable: { color: free ? color : undefined, dests: free ? destsOf(fen) : new Map() },
  });
  board.setAutoShapes(shapes());
}

/** Who is better, and by how much. `was` is the score one move earlier, which leaves a mark on the bar. */
function renderEval(score, was = null, flipped = state.flipped) {
  const bar = $('eval');
  bar.classList.toggle('flipped', flipped);
  bar.classList.toggle('unknown', !score);
  // The number sits at the end of whoever is ahead, where there is room for it.
  bar.classList.toggle('black-ahead', Boolean(score) && winPercent(score) < 50);
  bar.querySelector('.eval-white').style.setProperty('--part', `${score ? winPercent(score) : 50}%`);
  bar.querySelector('.eval-was').hidden = !score || !was;
  if (was) bar.querySelector('.eval-was').style.setProperty('--was', `${winPercent(was)}%`);
  bar.querySelector('.eval-text').textContent = score ? formatScore(score) : '';
  bar.setAttribute('aria-label', score ? `Evaluation ${formatScore(score)}` : 'Not evaluated');
}

function standing(here, { at, evals }) {
  if (!state.line) return [evals[at]?.score, evals[at - 1]?.score];
  // The line's own score stands in until the engine has looked at this very position.
  return [(endOf(here.fen) ?? lookout.get(here.moves))?.score ?? state.line.score];
}

const ROLE = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const pieceIcon = (role, color) => {
  const box = el('span', { class: 'cg-wrap piece-icon', 'aria-hidden': 'true' });
  box.append(el('piece', { class: `${role} ${color}` }));
  return box;
};
/** What a player has taken, and by how many points they are ahead. */
function takenParts({ pieces, lead }, color) {
  if (!pieces.length && !lead) return '';
  const foe = color === 'w' ? 'black' : 'white';
  return el('span', { class: 'taken' },
    ...pieces.map((type, i) => {
      const icon = pieceIcon(ROLE[type], foe);
      if (i && pieces[i - 1] !== type) icon.classList.add('next-kind');
      return icon;
    }),
    lead ? el('b', { title: 'Ahead by this many points of material' }, `+${lead}`) : '');
}

function renderPlayers(game = state.game, flipped = state.flipped, fen = null) {
  const taken = fen && takenBy(game.startFen, fen);
  const top = flipped ? 'w' : 'b';
  for (const [id, color] of [['player-top', top], ['player-bottom', top === 'w' ? 'b' : 'w']]) {
    const rating = game?.headers[`${SIDE[color]}Elo`];
    $(id).replaceChildren(
      el('span', { class: `chip ${color}`, 'aria-hidden': 'true' }),
      el('span', { class: 'player-name', title: playerName(color, game) }, playerName(color, game)),
      rating && /\d/.test(rating) ? el('span', { class: 'rating' }, rating) : '',
      taken ? takenParts(taken[color], color) : '',
    );
  }
}

const numbered = (m, first) => (m.color === 'w' ? `${m.moveNumber}. ` : first ? `${m.moveNumber}... ` : '');
const nameOf = (i, { plies } = state.game) => `${numbered(plies[i], true)}${plies[i].san}`;

/** A row of moves to click through. `current` is how many of them are on the board. */
const movesRow = (name, moves, current, open) => el(
  'div', { class: 'line' },
  el('span', { class: 'line-title' }, name),
  el('span', { class: 'line-moves' }, ...moves.map((m, i) =>
    el('button', {
      type: 'button', 'data-key': `${name}${i}`, 'aria-current': current === i + 1 ? 'true' : undefined,
      onclick: () => open(i + 1),
    }, numbered(m, i === 0) + m.san))),
);
/** An engine line: `base` is the position it starts from, `before` the moves that led there. */
function lineRow(line) {
  if (!line.moves?.length) return '';
  return movesRow(line.title, line.moves, state.line?.title === line.title ? state.line.at : 0, (at) => openLine(line, at));
}
/** The moves being tried, and what happened in the game instead. */
function trialRows({ game, at }) {
  const instead = state.game.plies[game.from];
  const score = state.evals[game.from + 1]?.score;
  return [
    movesRow('Your moves', game.plies.slice(game.from), state.line ? 0 : at - game.from, (n) => byHand(() => {
      state.line = null;
      state.trial.at = game.from + n;
    })),
    instead && at === game.from + 1 ? el('div', { class: 'line' },
      el('span', { class: 'line-title' }, 'In the game'),
      el('span', { class: 'line-moves' }, el('button', { type: 'button', onclick: () => goTo(game.from + 1) },
        `${nameOf(game.from)}${score ? ` (${formatScore(score)})` : ''}`))) : '',
  ];
}

const MOMENTS = 5;
/** The moves worth stopping at, in game order: mostly the costliest errors, with room for two fine moves. */
function keyMoments() {
  const all = state.moves.map((m, i) => (m && stands(m.label) ? i : -1)).filter((i) => i >= 0);
  const errors = all.filter((i) => isError(state.moves[i].label))
    .sort((a, b) => (state.moves[b].loss ?? 0) - (state.moves[a].loss ?? 0));
  const fine = all.filter((i) => !isError(state.moves[i].label))
    .sort((a, b) => (state.moves[b].label === 'brilliant') - (state.moves[a].label === 'brilliant'));
  const kept = fine.slice(0, Math.max(2, MOMENTS - errors.length));
  return [...kept, ...errors.slice(0, MOMENTS - kept.length)].sort((a, b) => a - b);
}

function overviewText() {
  const errors = state.moves.filter((m) => isError(m?.label)).length;
  const worth = errors
    ? `${plural(errors, 'move')} worth a look.`
    : 'No inaccuracies, missed chances, mistakes or blunders by either side.';
  if (state.before) return `Reviewing this game again at the ${DEPTH_NAME[state.depth]} setting. Labels and accuracy can still change as the engine looks deeper.`;
  switch (state.status) {
    case 'starting': return 'Key moments show up here as the engine finds them.';
    case 'download': return draftReady()
      ? 'This draft is from the small engine. The full-strength one takes over when its one-time download is done.'
      : 'This download happens once. Meanwhile, the small engine is drafting your review.';
    case 'draft': return 'Key moments show up here as the engine finds them.';
    case 'refine':
    case 'deeper': return 'This is a draft. Labels and accuracy can still change as the engine looks deeper.';
    default: return errors ? `${worth} Press Next mistake to ${errors === 1 ? 'see it' : 'go through them'}.` : worth;
  }
}

/** Everything the panel shows, as a list. When none of it changed the panel is left alone. */
let painted = [];
function renderDetail(here, shown) {
  const { line, trial } = state;
  const { game, at, evals, moves } = shown;
  const box = $('detail');
  // It would flicker while running ahead. Only what isn't about the game itself has to go.
  if (forward && (painted[0] === 'move' || painted[0] === 'overview')) return;
  const overview = !line && !trial && (at === 0 || state.auto === 'replay');
  const i = at - 1;
  let shows;
  if (overview) {
    const moments = keyMoments();
    shows = ['overview', overviewText(), state.opening, ...moments.flatMap((m) => [m, state.moves[m].label, state.evals[m], state.evals[m + 1]])];
  } else if (line) {
    // Updates wait until the person comes back from the line they are looking at.
    shows = ['line', line.title, line.at, at, trial?.game];
  } else if (trial) {
    shows = ['trial', trial.game, at, moves[i]?.label, evals[i], evals[i + 1], state.evals[trial.game.from + 1],
      lookout.settled(here.moves), lookout.failed];
  } else {
    shows = ['move', at, moves[i]?.label, evals[i], evals[i + 1], moves[i - 1]?.label, moveIsFresh(i), running()];
  }
  shows.push(voice.kind !== 'off');
  if (shows.length === painted.length && shows.every((v, k) => v === painted[k])) return;
  const samePlace = shows[0] === painted[0];
  const wasOverview = painted[0] === 'overview' ? new Set(painted.slice(3).filter((v) => typeof v === 'number')) : new Set();
  painted = shows;
  const key = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  box.replaceChildren(...(overview ? overviewParts(samePlace ? wasOverview : null) : moveParts()));
  if (key) box.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });

  function overviewParts(had) {
    const moments = keyMoments();
    return [
      el('h2', {}, state.opening ? state.opening.name : 'The game at a glance'),
      el('p', {}, overviewText()),
      moments.length ? el('ul', { class: 'moments' }, ...moments.map((m) => {
        const { label } = state.moves[m];
        const [before, after] = [state.evals[m]?.score, state.evals[m + 1]?.score];
        return el('li', { class: had && !had.has(m) ? 'arrives' : undefined },
          el('button', { type: 'button', 'data-key': `moment${m}`, onclick: () => goTo(m + 1) },
            tile(label),
            el('b', {}, nameOf(m)),
            el('span', { class: 'moment-label' }, title(label)),
            before && after
              ? el('span', { class: 'swing' }, `${formatScore(before)} to ${formatScore(after)}`) : ''));
      })) : '',
      draftReady() ? el('p', { class: 'note' }, 'Move any piece on the board to try an idea of your own.') : '',
    ];
  }
  function moveParts() {
    const ply = game.plies[i];
    const move = moves[i];
    const back = line || trial
      ? el('button', { type: 'button', class: 'button', 'data-key': 'back', onclick: leave }, line && trial ? 'Back to your moves' : 'Back to the game') : '';
    if (!move) {
      const waiting = !trial ? 'The engine has not reached this move yet.'
        : lookout.failed ? 'The engine could not start, so this move can\'t be checked. Reload the page to try again.'
          : 'Checking this move.';
      return [
        el('div', { class: 'detail-head' }, el('h2', {}, nameOf(i, game)), back),
        el('p', { class: 'muted' }, waiting),
        ...(trial ? trialRows(trial) : []),
      ];
    }
    const { idea, reasons, better, reply } = explain({ game, evals, moves, index: i });
    const showBetter = better && move.label !== 'book' && move.label !== 'forced';
    const was = trial ? null : state.draftLabels[i];
    const note = trial ? (lookout.settled(here.moves) || lookout.failed || !evals[i + 1].lines.length ? null : 'Still looking deeper.')
      : was && was !== move.label
      ? `Changed from ${title(was)} after a deeper look.`
      : running() && !moveIsFresh(i) ? 'From the draft. A deeper check is on its way.' : null;
    return [
      el('div', { class: 'detail-head' },
        tile(move.label),
        el('h2', {}, `${nameOf(i, game)} `, el('span', { class: 'verdict', 'data-label': move.label }, phrase(move.label))),
        voice.kind === 'off' ? '' : el('button', {
          type: 'button', class: 'button again', 'data-key': 'again', 'aria-label': 'Read this aloud again', title: 'Read this aloud again',
          onclick: () => say(spokenText(shown, i)),
        }, icon('#i-voice')),
        back),
      el('p', { class: 'change' }, el('span', {}, formatScore(evals[i].score)), ' to ', el('b', {}, formatScore(evals[i + 1].score))),
      idea ? el('p', { class: 'idea' }, idea) : '',
      reasons.length ? el('p', {}, reasons.join(' ')) : '',
      ...(trial ? trialRows(trial) : []),
      showBetter ? lineRow({
        title: 'Better', moves: better, base: ply.fenBefore, before: ucisOf(game.plies.slice(0, i)), score: evals[i].score,
      }) : '',
      lineRow({
        title: 'What follows', moves: reply, base: ply.fenAfter, before: ucisOf(game.plies.slice(0, i + 1)), score: evals[i + 1].score,
      }),
      note ? el('p', { class: 'note' }, note) : '',
    ];
  }
}

function buildMoves() {
  const rows = [];
  for (const ply of state.game.plies) {
    if (ply.color === 'w' || !rows.length) {
      rows.push(el('li', {}, el('span', { class: 'number' }, `${ply.moveNumber}.`)));
      if (ply.color === 'b') rows.at(-1).append(el('span', { class: 'gap' }, '...'));
    }
    rows.at(-1).append(
      el('button', { type: 'button', 'data-at': ply.index + 1, onclick: () => goTo(ply.index + 1) },
        el('span', {}, ply.san), el('span', { class: 'mark' })),
    );
  }
  $('moves').replaceChildren(...rows);
  $('moves').scrollTop = 0;
}

function renderMoves() {
  const list = $('moves');
  if (state.at === 0) list.scrollTop = 0;
  for (const button of list.querySelectorAll('button')) {
    const at = Number(button.dataset.at);
    const label = state.moves[at - 1]?.label;
    if (button.dataset.shows !== String(label)) {
      // A mark that comes, goes or changes after the draft glows once, quietly.
      if (at !== state.at && state.draftLabels.length && (stands(label) || stands(button.dataset.shows))) flash(button);
      button.dataset.shows = String(label);
      const mark = button.querySelector('.mark');
      mark.replaceChildren(...(label && stands(label) ? [tile(label)] : []));
      if (label) {
        button.title = title(label);
        mark.append(el('span', { class: 'sr-only' }, title(label)));
      }
    }
    button.classList.toggle('checked', moveIsFresh(at - 1));
    const current = at === state.at;
    if (current === (button.getAttribute('aria-current') === 'true')) continue;
    if (!current) button.removeAttribute('aria-current');
    else {
      button.getAnimations().forEach((glow) => glow.cancel()); // White on a pale glow can't be read.
      button.setAttribute('aria-current', 'true');
      // Scroll the list only, never the page.
      const top = button.offsetTop;
      if (top < list.scrollTop || top + button.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - list.clientHeight / 2;
      }
    }
  }
}

function flash(node) {
  node.animate?.([{ backgroundColor: 'var(--flash)' }, { backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' });
}

const SVG = 'http://www.w3.org/2000/svg';
function icon(id) {
  const svg = document.createElementNS(SVG, 'svg');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', id);
  svg.append(use);
  return svg;
}
/** One square per move, White above Black, in line with the curve. They fill in as the engine works. */
function buildSquares() {
  const { plies } = state.game;
  $('map').style.setProperty('--span', plies.length + 1);
  $('squares').replaceChildren(
    ...plies.map((ply) => el('i', { style: `--ply:${ply.index};grid-row:${ply.color === 'w' ? 1 : 2}` })),
  );
}

function renderMap() {
  const { evals, moves, at } = state;
  // One step more than there are moves, so the last square has room to sit under its point.
  const span = evals.length;
  const place = (e, i) => (e ? [(i / span) * 100, 100 - winPercent(e.score)] : null);
  const points = evals.map(place);
  points.push(evals.at(-1) ? [100, points.at(-1)[1]] : null);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  const shape = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    svg.append(node);
  };
  // Only draw where the engine has been: one shape per unbroken stretch.
  for (let from = 0; from < points.length; from++) {
    if (!points[from]) continue;
    let to = from;
    while (points[to + 1]) to++;
    const path = points.slice(from, to + 1).map((p) => p.map((v) => v.toFixed(2)).join(' ')).join(' L');
    if (to > from) shape('path', { class: 'area', d: `M${points[from][0]} 100 L${path} L${points[to][0]} 100 Z` });
    from = to;
  }
  shape('line', { class: 'middle', x1: 0, x2: 100, y1: 50, y2: 50 });
  // In a long game the squares below show every mark, and the curve keeps to the key moments.
  const marked = moves.filter((m) => m && stands(m.label)).length > 14 ? new Set(keyMoments()) : null;
  const dots = moves
    .map((m, i) => (m && stands(m.label) && (!marked || marked.has(i))
      ? el('span', {
          class: 'dot', 'data-label': m.label,
          style: `left:${((i + 1) / span) * 100}%;top:${100 - winPercent(evals[i + 1].score)}%`,
        })
      : null))
    .filter(Boolean);
  $('graph').replaceChildren(svg, ...dots);

  [...$('squares').children].forEach((square, i) => {
    const label = moves[i]?.label;
    const stage = !label ? '' : moveIsFresh(i) ? 'checked' : 'draft';
    if (square.className !== stage) square.className = stage;
    const shown = label && stands(label) ? label : undefined;
    if (square.dataset.label !== shown) {
      if (shown) square.dataset.label = shown;
      else delete square.dataset.label;
    }
  });
  $('cursor').style.setProperty('--at', at / span);
}
$('map').addEventListener('click', (event) => {
  const box = $('squares').getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * (state.game.plies.length + 1);
  if (event.clientY < box.top) return goTo(Math.round(x));
  // On the squares: the nearest move by the side whose row was clicked.
  const color = event.clientY < box.top + box.height / 2 ? 'w' : 'b';
  const near = state.game.plies.filter((p) => p.color === color)
    .sort((a, b) => Math.abs(a.index + 1 - x) - Math.abs(b.index + 1 - x))[0];
  if (near) goTo(near.index + 1);
});

const ENDINGS = {
  checkmate: 'checkmate', stalemate: 'stalemate', insufficient: 'not enough material',
  repetition: 'repetition', fifty: 'the fifty-move rule',
};
const lengthText = ({ plies }) => plural(plies.at(-1).moveNumber - plies[0].moveNumber + 1, 'move');
function resultText({ result, ending, plies }) {
  const how = ending ? ` by ${ENDINGS[ending]}` : '';
  if (result === '1-0') return `White won${how}`;
  if (result === '0-1') return `Black won${how}`;
  if (result === '1/2-1/2') return `Draw${how}`;
  return ending === 'checkmate' ? `${SIDE[plies.at(-1).color]} won${how}` : null;
}

function renderSummary() {
  const box = $('summary');
  const count = (label, color) =>
    state.moves.filter((m, i) => m?.label === label && state.game.plies[i].color === color).length;
  const accuracy = (color) => {
    const value = state.accuracy?.[color];
    return typeof value === 'number' ? value.toFixed(1) : state.accuracy ? 'n/a' : '';
  };
  const extra = [...new Set(state.moves.map((m) => m?.label))].filter((l) => l && !LABELS.includes(l));
  const rows = [...LABELS, ...extra].map((label) => [label, count(label, 'w'), count(label, 'b')]);
  const text = [state.status, accuracy('w'), accuracy('b'), ...rows.flat()].join();
  if (box.dataset.shows === text && box.game === state.game) return;
  box.dataset.shows = text;
  box.game = state.game;
  const draft = running() && !state.before;
  box.classList.toggle('draft', draft);
  const cell = (n) => el('td', { class: n ? undefined : 'none' }, String(n));
  box.replaceChildren(
    el('table', {},
      el('thead', {}, el('tr', {},
        el('td', {}),
        ...['w', 'b'].map((c) => el('th', { scope: 'col', title: playerName(c) },
          el('span', { class: 'clip' }, el('span', { class: `chip ${c}`, 'aria-hidden': 'true' }), playerName(c)))))),
      el('tbody', {},
        el('tr', { class: 'accuracy' },
          el('th', { scope: 'row' }, 'Accuracy', el('small', {}, draft ? 'draft' : '')),
          ...['w', 'b'].map((c) => el('td', {}, accuracy(c)))),
        ...rows.map(([label, w, b]) =>
          el('tr', { class: w || b ? undefined : 'empty' },
            el('th', { scope: 'row' }, tile(label), title(label)), cell(w), cell(b))))),
  );
}

function renderCaption() {
  const text = state.line
    ? `Looking at an engine line: ${state.line.title.toLowerCase()}`
    : state.trial ? 'Trying your own moves'
    : state.auto === 'replay' ? 'Playing through your game. Take over any time.'
      : state.auto === 'tour' ? 'Showing the key moments. Take over any time.'
      : forward ? 'On to the next mistake.'
        : state.opening ? `${state.opening.eco} ${state.opening.name}` : '';
  if ($('caption').textContent !== text) $('caption').textContent = text;
}

function render() {
  const here = place();
  const shown = scene();
  lookAt(here, shown);
  hear(here);
  renderBoard(here, shown);
  renderEval(...standing(here, shown));
  renderPlayers(state.game, state.flipped, here.fen);
  renderDetail(here, shown);
  narrate(here, shown);
  renderMoves();
  renderMap();
  renderSummary();
  renderCaption();
  const n = state.game.plies.length;
  const away = state.line || state.trial;
  $('first').disabled = !away && state.at === 0;
  $('prev').disabled = !away && state.at === 0;
  $('next').disabled = state.line ? state.line.at === state.line.moves.length
    : state.trial ? state.trial.at === state.trial.game.plies.length : state.at === n;
  $('last').disabled = !away && state.at === n;
  $('next-error').disabled = !state.moves.some((m) => isError(m?.label));
}

buildBoard();
buildVoiceMenu();
buildPiecesMenu();
preview();

showAccount();
account.begin();
window.addEventListener('pageshow', (event) => {
  // Back from the sign-in page without having used it: everything is still here.
  if (event.persisted) sessionStorage.removeItem(ASIDE);
  else takeBack();
  showAccount();
});

askForThreads(() => !working() && !account.busy && !$('pgn').value.trim());
