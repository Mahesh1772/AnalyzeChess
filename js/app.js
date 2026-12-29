import { Chessground } from '../vendor/chessground/chessground.min.js';
import { parseGame, PgnError, readHeaders, siteOf, splitGames, withRatings } from './pgn.js';
import { PRESETS, review } from './review.js';
import { formatScore, isError, LABELS, winPercent } from './score.js';
import { explain } from './explain.js';
import { loadOpenings } from './openings.js';
import { startEngines } from './loader.js';
import { askForThreads } from './threads.js';
import { phrase, tile, tileMarkup, title } from './labels.js';
import { estimator, reviewClock, timeLeft } from './eta.js';

const $ = (id) => document.getElementById(id);
const SIDE = { w: 'White', b: 'Black' };
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const DOWNLOAD_MB = 95;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** Labels that get a mark in the move list, the squares and the graph. */
const stands = (label) => isError(label) || label === 'brilliant' || label === 'great';
const SAMPLE = `[Event "Paris Opera"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

/** Small DOM helper. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

const state = {
  game: null,
  evals: [],
  moves: [],
  accuracy: null,
  opening: null,
  at: 0, // how many moves have been played on the board
  line: null, // { moves, at, base, title } while looking at an engine line
  flipped: false,
  run: null,
  status: 'idle', // starting, download, draft, refine, deeper, done, stopped
  fresh: [], // positions checked again since the draft
  draftLabels: [],
  auto: null, // what moves the board by itself: replay, tour, play or null
};
let board = null;

// ---------- Setup ----------

let games = [];
let previewTimer = 0;

function readInput() {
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
  clearTimeout(previewTimer);
  previewTimer = setTimeout(preview, 120);
}
const chosenText = () => (games.length > 1 ? games[Number($('which').value) || 0] : $('pgn').value);

/** Put the pasted game's last position on the board, so people can see it is the right one. */
function preview() {
  if (document.body.dataset.view !== 'setup') return;
  let game = null;
  if ($('pgn').value.trim()) {
    try {
      game = parseGame(chosenText());
    } catch {
      // Problems are explained when the form is sent, not while typing.
    }
  }
  if (game) fillRatings(game);
  else if (!$('pgn').value.trim()) clearRatings();
  const last = game?.plies.at(-1);
  board.set({
    fen: last?.fenAfter ?? START, orientation: 'white', lastMove: last ? [last.from, last.to] : undefined,
  });
  board.setAutoShapes([]);
  renderEval(null, false);
  previewed = game;
  showRatings();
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
$('sample').addEventListener('click', () => {
  $('pgn').value = SAMPLE;
  showError(null);
  readInput();
});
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
    start(withRatings(game, { white, black, site: $('rating-site').value }), preset);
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
  $('new-game').hidden = view !== 'review';
  window.scrollTo(0, 0);
}

function showSetup() {
  state.run?.abort();
  state.run = null;
  state.status = 'idle';
  setAuto(null);
  stayAwake(false);
  setView('setup');
  document.title = 'AnalyzeChess: free game review';
  preview();
}
$('new-game').addEventListener('click', showSetup);
$('stop').addEventListener('click', () => {
  if (!draftReady()) return showSetup();
  // The draft is already a usable review, so stopping keeps it.
  state.run?.abort();
  finish('stopped');
  render();
});

// ---------- Running the review ----------

const draftReady = () => state.moves.length > 0 && state.moves.every(Boolean);
const running = () => state.run !== null;

async function start(game, presetName) {
  const preset = PRESETS[presetName];
  const run = new AbortController();
  Object.assign(state, {
    game, run, evals: new Array(game.plies.length + 1).fill(null), moves: [], accuracy: null,
    opening: null, at: 0, line: null, status: 'starting', fresh: [], draftLabels: [],
  });
  setView('review');
  $('stop').textContent = 'Stop';
  $('stop').classList.remove('spent');
  stayAwake(true);
  buildMoves();
  buildSquares();
  setStatus('Starting the engine', '', 0);
  setAuto(calm.matches ? null : 'replay');
  render();

  let set = null;
  let early = null;
  const clock = reviewClock(preset, eventful);
  try {
    const book = await loadOpenings(new URL('../data/openings.json', import.meta.url)).catch((err) => {
      console.warn(err); // Only names and "book" labels are lost.
      return null;
    });
    if (state.run !== run) return;
    state.opening = book?.nameFor(game) ?? null;
    render();
    const download = estimator();
    set = await startEngines(preset.engine, {
      signal: run.signal,
      onDownload: (part) => {
        if (state.run !== run) return;
        // The small engine drafts the review while the big one is on its way.
        if (!early && part < 0.9) early = earlyDraft(game, book, run);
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
  // Until the new draft reaches a move, keep what the early one said about it.
  state.evals = early ? update.evals.map((e, i) => e ?? early.evals[i]) : update.evals;
  state.moves = early ? update.moves.map((m, i) => m ?? early.moves[i]) : update.moves;
  state.accuracy = update.accuracy ?? early?.accuracy ?? null;
  clock.add(update);
  const wasReady = state.draftLabels.length > 0;
  const part = update.progress ?? (phase === 'scan' ? (done / total) * 0.6 : phase === 'done' ? 1 : null);

  if (phase === 'draft') {
    state.status = 'draft';
    state.draftEvals = [...update.evals];
    setStatus(early ? 'Checking the draft' : 'First look at every move', `${done} of ${total}`, part);
  } else if (phase === 'done') {
    finish('done');
  } else {
    state.status = phase === 'recheck' ? 'deeper' : 'refine';
    state.fresh = update.evals.map((e, i) =>
      Boolean(e) && (phase === 'recheck' || !e.lines?.length || e !== state.draftEvals?.[i]));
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
  state.run = null;
  state.status = status;
  if (state.auto === 'replay' || state.auto === 'tour') setAuto(null);
  stayAwake(false);
  if (status === 'done') state.fresh = state.evals.map(() => true);
  setStatus(
    status === 'stopped' ? 'Finished early' : 'Review ready',
    status === 'stopped' ? 'Parts of this are still a draft' : [resultText(state.game), lengthText(state.game)].filter(Boolean).join(', '),
    1,
  );
  // Keep the space so nothing moves, but take the button out of reach.
  if (document.activeElement === $('stop')) $('next').focus({ preventScroll: true });
  $('stop').classList.add('spent');
  document.title = `${status === 'done' ? 'Ready: ' : ''}${matchTitle()}`;
  announce(status === 'done' ? 'The review is ready.' : 'Finished early.');
}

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
    if (!on || !running()) {
      await lock?.release();
      lock = null;
    }
  } catch {
    // Not allowed here. The review still runs.
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && running()) stayAwake(true);
});

// ---------- The board moving by itself ----------
//
// replay: plays the game while the first look is running
// tour:   walks through the key moments while the engine looks deeper
// play:   the Play button

let ticking = 0;
let toured = -1;

function setAuto(mode) {
  clearTimeout(ticking);
  state.auto = mode;
  if (mode === 'tour') toured = -1;
  if (mode) ticking = setTimeout(tick, mode === 'tour' ? 1200 : 700);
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
    if (state.at >= n) {
      setAuto(null);
      return render();
    }
    if (!document.hidden) show(state.at + 1);
    return again(1300);
  }
  if (state.auto !== 'tour') return;
  if (busyReading()) return again(800);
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
  byHand(() => {
    state.line = null;
    state.at = Math.max(0, Math.min(state.game.plies.length, at));
  });
}
function step(by) {
  if (!state.line) return goTo(state.at + by);
  const next = state.line.at + by;
  if (next < 0) return leaveLine();
  byHand(() => (state.line.at = Math.min(state.line.moves.length, next)));
}
function openLine(name, moves, base, at) {
  byHand(() => (state.line = { title: name, moves, base, at }));
  // The buttons were just redrawn, so put keyboard focus back.
  $('detail').querySelector('[aria-current]')?.focus({ preventScroll: true });
}
function leaveLine() {
  byHand(() => (state.line = null));
}
function nextError() {
  const n = state.game.plies.length;
  for (let k = 0; k < n; k++) {
    const i = (state.at + k) % n;
    if (isError(state.moves[i]?.label)) return goTo(i + 1);
  }
}
function flip() {
  state.flipped = !state.flipped;
  render();
}
function togglePlay() {
  if (state.auto) setAuto(null);
  else {
    state.line = null;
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
  if ($('review').hidden || event.ctrlKey || event.metaKey || event.altKey) return;
  const action = {
    ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => goTo(0), End: () => goTo(Infinity),
    f: flip, m: nextError, p: togglePlay, Escape: () => state.line && leaveLine(),
  }[event.key];
  if (!action) return;
  event.preventDefault();
  action();
});

// ---------- Drawing ----------

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function playerName(color, game = state.game) {
  return game?.headers[SIDE[color]]?.replace(/^\?$/, '') || SIDE[color];
}

function buildBoard() {
  board = Chessground($('board'), {
    viewOnly: true,
    coordinates: true,
    animation: { enabled: !calm.matches, duration: 220 },
    drawable: {
      enabled: false, visible: true,
      brushes: { better: { key: 'better', color: '#1f7a45', opacity: 1, lineWidth: 11 } },
    },
  });
  calm.addEventListener('change', () => board.set({ animation: { enabled: !calm.matches } }));
}

function renderBoard() {
  const { game, at, line } = state;
  const orientation = state.flipped ? 'black' : 'white';
  if (line) {
    const move = line.moves[line.at - 1];
    board.set({
      fen: move?.fen ?? line.base, orientation,
      lastMove: move ? [move.uci.slice(0, 2), move.uci.slice(2, 4)] : undefined,
    });
    board.setAutoShapes([]);
    return;
  }
  const ply = game.plies[at - 1];
  board.set({
    fen: ply ? ply.fenAfter : game.startFen, orientation,
    lastMove: ply ? [ply.from, ply.to] : undefined,
  });
  const shapes = [];
  const move = state.moves[at - 1];
  if (move && isError(move.label) && move.best) {
    shapes.push({ orig: move.best.slice(0, 2), dest: move.best.slice(2, 4), brush: 'better' });
  }
  if (move) {
    // On the corner of the square, but inside the board at its edges.
    const right = (ply.to[0] === 'h') !== state.flipped && (ply.to[0] === 'h' || ply.to[0] === 'a') ? 60 : 70;
    const top = ply.to[1] === (state.flipped ? '1' : '8') ? 0 : -14;
    shapes.push({
      orig: ply.to,
      customSvg: { html: `<g transform="translate(${right} ${top}) scale(1.7)">${tileMarkup(move.label)}</g>`, center: 'orig' },
    });
  }
  board.setAutoShapes(shapes);
}

function renderEval(score = state.line ? null : state.evals[state.at]?.score, flipped = state.flipped) {
  const bar = $('eval');
  bar.classList.toggle('flipped', flipped);
  bar.classList.toggle('unknown', !score);
  // The number sits at the end of whoever is ahead, where there is room for it.
  bar.classList.toggle('black-ahead', Boolean(score) && winPercent(score) < 50);
  bar.querySelector('.eval-white').style.setProperty('--part', `${score ? winPercent(score) : 50}%`);
  bar.querySelector('.eval-text').textContent = score ? formatScore(score) : '';
  bar.setAttribute('aria-label', score ? `Evaluation ${formatScore(score)}` : 'Not evaluated');
}

function renderPlayers(game = state.game, flipped = state.flipped) {
  const top = flipped ? 'w' : 'b';
  for (const [id, color] of [['player-top', top], ['player-bottom', top === 'w' ? 'b' : 'w']]) {
    const rating = game?.headers[`${SIDE[color]}Elo`];
    $(id).replaceChildren(
      el('span', { class: `chip ${color}`, 'aria-hidden': 'true' }),
      el('span', { class: 'player-name', title: playerName(color, game) }, playerName(color, game)),
      rating && /\d/.test(rating) ? el('span', { class: 'rating' }, rating) : '',
    );
  }
}

const numbered = (m, first) => (m.color === 'w' ? `${m.moveNumber}. ` : first ? `${m.moveNumber}... ` : '');
const nameOf = (i) => `${numbered(state.game.plies[i], true)}${state.game.plies[i].san}`;

function lineRow(name, moves, base) {
  if (!moves?.length) return null;
  const open = state.line?.title === name;
  return el(
    'div', { class: 'line' },
    el('span', { class: 'line-title' }, name),
    el('span', { class: 'line-moves' }, ...moves.map((m, i) =>
      el('button', {
        type: 'button', 'data-key': `${name}${i}`,
        'aria-current': open && state.line.at === i + 1 ? 'true' : undefined,
        onclick: () => openLine(name, moves, base, i + 1),
      }, numbered(m, i === 0) + m.san))),
  );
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
    : 'No inaccuracies, misses, mistakes or blunders by either side.';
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
function renderDetail() {
  const { game, at, line } = state;
  const box = $('detail');
  const overview = !line && (at === 0 || state.auto === 'replay');
  const i = at - 1;
  let shows;
  if (overview) {
    const moments = keyMoments();
    shows = ['overview', overviewText(), state.opening, ...moments.flatMap((m) => [m, state.moves[m].label, state.evals[m], state.evals[m + 1]])];
  } else if (line) {
    // Updates wait until the person comes back from the line they are looking at.
    shows = ['line', line.title, line.at, at];
  } else {
    shows = ['move', at, state.moves[i]?.label, state.evals[i], state.evals[i + 1], state.moves[i - 1]?.label, moveIsFresh(i), running()];
  }
  if (shows.length === painted.length && shows.every((v, k) => v === painted[k])) return;
  const samePlace = shows[0] === painted[0] && (overview || shows[1] === painted[1]);
  const wasOverview = painted[0] === 'overview' ? new Set(painted.slice(3).filter((v) => typeof v === 'number')) : new Set();
  painted = shows;
  const key = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  box.replaceChildren(...(overview ? overviewParts(samePlace ? wasOverview : null) : moveParts(i)));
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
    ];
  }
  function moveParts() {
    const ply = game.plies[i];
    const move = state.moves[i];
    if (!move) {
      return [el('h2', {}, nameOf(i)), el('p', { class: 'muted' }, 'The engine has not reached this move yet.')];
    }
    const { reasons, better, reply } = explain({ ...state, index: i });
    const showBetter = better && move.label !== 'book' && move.label !== 'forced';
    const was = state.draftLabels[i];
    const note = was && was !== move.label
      ? `Changed from ${title(was)} after a deeper look.`
      : running() && !moveIsFresh(i) ? 'From the draft. A deeper check is on its way.' : null;
    return [
      el('div', { class: 'detail-head' },
        tile(move.label),
        el('h2', {}, `${nameOf(i)} `, el('span', { class: 'verdict', 'data-label': move.label }, phrase(move.label))),
        line ? el('button', { type: 'button', class: 'button', onclick: leaveLine }, 'Back to the game') : ''),
      el('p', {}, reasons.join(' ')),
      showBetter ? lineRow('Better', better, ply.fenBefore) ?? '' : '',
      lineRow('What follows', reply, ply.fenAfter) ?? '',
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
  const draft = running();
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
    : state.auto === 'replay' ? 'Playing through your game. Take over any time.'
      : state.auto === 'tour' ? 'Showing the key moments. Take over any time.'
        : state.opening ? `${state.opening.eco} ${state.opening.name}` : '';
  if ($('caption').textContent !== text) $('caption').textContent = text;
}

function render() {
  renderBoard();
  renderEval();
  renderPlayers();
  renderDetail();
  renderMoves();
  renderMap();
  renderSummary();
  renderCaption();
  const n = state.game.plies.length;
  $('first').disabled = !state.line && state.at === 0;
  $('prev').disabled = !state.line && state.at === 0;
  $('next').disabled = state.line ? state.line.at === state.line.moves.length : state.at === n;
  $('last').disabled = !state.line && state.at === n;
  $('next-error').disabled = !state.moves.some((m) => isError(m?.label));
}

buildBoard();
preview();

askForThreads(() => state.run === null && !$('pgn').value.trim());
