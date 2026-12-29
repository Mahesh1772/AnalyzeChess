import { Chessground } from '../vendor/chessground/chessground.min.js';
import { parseGame, PgnError, readHeaders, splitGames } from './pgn.js';
import { PRESETS, review } from './review.js';
import { formatScore, isError, LABELS, winPercent } from './score.js';
import { explain } from './explain.js';
import { loadOpenings } from './openings.js';
import { startEngines } from './loader.js';

const $ = (id) => document.getElementById(id);
const SIDE = { w: 'White', b: 'Black' };
const TITLES = {
  brilliant: 'Brilliant', great: 'Great', miss: 'Miss', book: 'Book', best: 'Best', excellent: 'Excellent', good: 'Good', forced: 'Forced',
  inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder',
};
const PHRASE = {
  brilliant: 'is brilliant', great: 'is a great move', miss: 'is a miss', book: 'is a book move', best: 'is the best move', excellent: 'is an excellent move', good: 'is a good move',
  forced: 'is forced', inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', blunder: 'is a blunder',
};
const GLYPH = { brilliant: '!!', great: '!', inaccuracy: '?!', miss: '\u00d7', mistake: '?', blunder: '??' };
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
  status: 'idle',
};
let board = null;

// ---------- Setup ----------

let games = [];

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
$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  // The game list is already up to date here. Rebuilding it would reset the choice.
  const text = games.length > 1 ? games[Number($('which').value) || 0] : $('pgn').value;
  try {
    const game = parseGame(text);
    showError(null);
    start(game, new FormData($('form')).get('preset'));
  } catch (err) {
    if (!(err instanceof PgnError)) console.error(err);
    showError(err instanceof PgnError ? err.message : 'This game could not be read.');
    $('pgn').focus();
  }
});

function showSetup() {
  state.run?.abort();
  state.run = null;
  $('review').hidden = true;
  $('setup').hidden = false;
  $('new-game').hidden = true;
  document.title = 'AnalyzeChess: free game review';
}
$('new-game').addEventListener('click', showSetup);
$('stop').addEventListener('click', showSetup);

// ---------- Running the review ----------

async function start(game, presetName) {
  const preset = PRESETS[presetName];
  const run = new AbortController();
  Object.assign(state, {
    game, run, evals: new Array(game.plies.length + 1).fill(null), moves: [], accuracy: null,
    opening: null, at: 0, line: null, status: 'running',
  });
  $('setup').hidden = true;
  $('review').hidden = false;
  $('new-game').hidden = false;
  window.scrollTo(0, 0);
  document.title = `${playerName('w')} vs ${playerName('b')}: AnalyzeChess`;
  setProgress('Starting the engine', null);
  buildBoard();
  buildMoves();
  render();

  let set = null;
  try {
    const book = await loadOpenings(new URL('../data/openings.json', import.meta.url)).catch((err) => {
      console.warn(err); // Only names and "book" labels are lost.
      return null;
    });
    if (state.run !== run) return;
    state.opening = book?.nameFor(game) ?? null;
    render();
    set = await startEngines(preset.engine, {
      signal: run.signal,
      onDownload: (part) =>
        state.run === run && setProgress(`Downloading the full-strength engine, ${Math.round(part * 100)}%`, part),
    });
    await review({
      game,
      engines: set.engines,
      draft: preset.draft,
      nodes: preset.nodes,
      recheck: preset.recheck,
      isBook: book?.has,
      signal: run.signal,
      onUpdate: (update) => {
        if (state.run !== run) return;
        state.evals = update.evals;
        state.moves = update.moves;
        state.accuracy = update.accuracy ?? null;
        if (update.phase === 'draft') {
          setProgress(`Drafting the review, ${update.done} of ${update.total} positions`, update.progress);
        } else if (update.phase === 'scan') {
          setProgress(`Checked ${update.done} of ${update.total} positions. Labels may still change.`, update.progress);
        } else if (update.phase === 'recheck') {
          setProgress(
            `Taking a deeper look at the key moments, ${update.done} of ${update.total}. Labels may still change.`,
            update.progress,
          );
        } else {
          state.status = 'done';
          $('progress').hidden = true;
        }
        render();
      },
    });
  } catch (err) {
    if (run.signal.aborted || state.run !== run) return;
    console.error(err);
    showSetup();
    showError(err.message || 'The analysis stopped unexpectedly. Try again.');
  } finally {
    set?.close();
  }
}

function setProgress(text, part) {
  $('progress').hidden = false;
  $('progress-text').textContent = text;
  if (part === null) $('progress-bar').removeAttribute('value');
  else $('progress-bar').value = part;
}

// ---------- Moving around ----------

function goTo(at) {
  state.line = null;
  state.at = Math.max(0, Math.min(state.game.plies.length, at));
  render();
}
function step(by) {
  if (!state.line) return goTo(state.at + by);
  const next = state.line.at + by;
  if (next < 0) return leaveLine();
  state.line.at = Math.min(state.line.moves.length, next);
  render();
}
function openLine(title, moves, base, at) {
  state.line = { title, moves, base, at };
  render();
  // The buttons were just redrawn, so put keyboard focus back.
  $('detail').querySelector('[aria-current]')?.focus({ preventScroll: true });
}
function leaveLine() {
  state.line = null;
  render();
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

$('first').addEventListener('click', () => goTo(0));
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('last').addEventListener('click', () => goTo(Infinity));
$('next-error').addEventListener('click', nextError);
$('flip').addEventListener('click', flip);
document.addEventListener('keydown', (event) => {
  if ($('review').hidden || event.ctrlKey || event.metaKey || event.altKey) return;
  const action = {
    ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => goTo(0), End: () => goTo(Infinity),
    f: flip, m: nextError, Escape: () => state.line && leaveLine(),
  }[event.key];
  if (!action) return;
  event.preventDefault();
  action();
});

// ---------- Drawing ----------

function playerName(color) {
  return state.game.headers[SIDE[color]]?.replace(/^\?$/, '') || SIDE[color];
}

function buildBoard() {
  board?.destroy();
  $('board').replaceChildren();
  board = Chessground($('board'), {
    viewOnly: true,
    coordinates: true,
    animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 180 },
    drawable: { enabled: false, visible: true },
  });
}

function badge(label) {
  return `<g transform="translate(78 0)"><circle cx="11" cy="11" r="19" style="fill:var(--${label})"/>
    <text x="11" y="19" text-anchor="middle" font-size="24" font-weight="700" style="fill:var(--on-label)">${GLYPH[label]}</text></g>`;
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
  if (move && GLYPH[move.label]) {
    if (isError(move.label)) shapes.push({ orig: move.best.slice(0, 2), dest: move.best.slice(2, 4), brush: 'green' });
    shapes.push({ orig: ply.to, customSvg: { html: badge(move.label), center: 'orig' } });
  }
  board.setAutoShapes(shapes);
}

function renderEval() {
  const score = state.line ? null : state.evals[state.at]?.score;
  const bar = $('eval');
  bar.classList.toggle('flipped', state.flipped);
  bar.classList.toggle('unknown', !score);
  // The number sits at the end of whoever is ahead, where there is room for it.
  bar.classList.toggle('black-ahead', Boolean(score) && winPercent(score) < 50);
  bar.querySelector('.eval-white').style.setProperty('--part', `${score ? winPercent(score) : 50}%`);
  bar.querySelector('.eval-text').textContent = score ? formatScore(score) : '';
  bar.setAttribute('aria-label', score ? `Evaluation ${formatScore(score)}` : 'Not evaluated');
}

function renderPlayers() {
  const top = state.flipped ? 'w' : 'b';
  for (const [id, color] of [['player-top', top], ['player-bottom', top === 'w' ? 'b' : 'w']]) {
    const rating = state.game.headers[`${SIDE[color]}Elo`];
    $(id).replaceChildren(
      el('span', { class: `chip ${color}`, 'aria-hidden': 'true' }),
      el('span', { class: 'player-name' }, playerName(color)),
      rating && /\d/.test(rating) ? el('span', { class: 'rating' }, rating) : '',
    );
  }
}

const numbered = (m, first) => (m.color === 'w' ? `${m.moveNumber}. ` : first ? `${m.moveNumber}... ` : '');

function lineRow(title, moves, base) {
  if (!moves?.length) return null;
  const open = state.line?.title === title;
  return el(
    'div', { class: 'line' },
    el('span', { class: 'line-title' }, title),
    el('span', { class: 'line-moves' }, ...moves.map((m, i) =>
      el('button', {
        type: 'button', 'aria-current': open && state.line.at === i + 1 ? 'true' : undefined,
        onclick: () => openLine(title, moves, base, i + 1),
      }, numbered(m, i === 0) + m.san))),
  );
}

function renderDetail() {
  const { game, at } = state;
  const box = $('detail');
  if (at === 0) {
    const errors = state.moves.filter((m) => isError(m?.label)).length;
    box.replaceChildren(
      el('h2', {}, state.opening ? state.opening.name : 'Start of the game'),
      el('p', {}, state.status !== 'done'
        ? 'You can step through the moves while the engine works.'
        : errors
          ? `${errors} ${errors === 1 ? 'move is' : 'moves are'} worth a look. Press Next mistake to go through them.`
          : 'No inaccuracies, mistakes or blunders by either side.'),
    );
    return;
  }
  const ply = game.plies[at - 1];
  const move = state.moves[at - 1];
  const name = `${numbered(ply, true)}${ply.san}`;
  if (!move) {
    box.replaceChildren(el('h2', {}, name), el('p', { class: 'muted' }, 'Not checked yet.'));
    return;
  }
  const { reasons, better, reply } = explain({ ...state, index: at - 1 });
  const showBetter = better && move.label !== 'book' && move.label !== 'forced';
  box.replaceChildren(
    el('h2', {}, `${name} `, el('span', { class: `verdict ${move.label}` }, PHRASE[move.label])),
    el('p', {}, reasons.join(' ')),
    ...[
      showBetter ? lineRow('Better', better, ply.fenBefore) : null,
      lineRow('What follows', reply, ply.fenAfter),
      state.line
        ? el('button', { type: 'button', class: 'button', onclick: leaveLine }, 'Back to the game')
        : null,
    ].filter(Boolean),
  );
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
        ply.san, el('span', { class: 'mark' })),
    );
  }
  $('moves').replaceChildren(...rows);
}

function renderMoves() {
  for (const button of $('moves').querySelectorAll('button')) {
    const at = Number(button.dataset.at);
    const label = state.moves[at - 1]?.label;
    const mark = button.querySelector('.mark');
    mark.className = `mark ${label ?? ''}`;
    mark.textContent = GLYPH[label] ?? '';
    button.title = label ? TITLES[label] : '';
    const current = at === state.at;
    if (current === (button.getAttribute('aria-current') === 'true')) continue;
    if (!current) button.removeAttribute('aria-current');
    else {
      button.setAttribute('aria-current', 'true');
      // Scroll the list only, never the page.
      const list = $('moves');
      const top = button.offsetTop - list.offsetTop;
      if (top < list.scrollTop || top + button.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - list.clientHeight / 2;
      }
    }
  }
}

const SVG = 'http://www.w3.org/2000/svg';
function renderGraph() {
  const { evals, moves, at } = state;
  const n = evals.length - 1;
  const box = $('graph');
  const points = evals.map((e, i) => (e ? [(i / n) * 100, 100 - winPercent(e.score)] : null)).filter(Boolean);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const shape = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    svg.append(node);
  };
  if (points.length > 1) {
    const path = points.map((p) => p.map((v) => v.toFixed(2)).join(' ')).join(' L');
    shape('path', { class: 'area', d: `M${points[0][0]} 100 L${path} L${points.at(-1)[0]} 100 Z` });
  }
  shape('line', { class: 'middle', x1: 0, x2: 100, y1: 50, y2: 50 });
  const place = (i) => `${(i / n) * 100}%`;
  const dots = moves
    .map((m, i) =>
      isError(m?.label)
        ? el('span', {
            class: `dot ${m.label}`,
            style: `left:${place(i + 1)};top:${100 - winPercent(evals[i + 1].score)}%`,
          })
        : null)
    .filter(Boolean);
  box.replaceChildren(svg, ...dots, el('span', { class: 'cursor', style: `left:${place(at)}` }));
}
$('graph').addEventListener('click', (event) => {
  const box = $('graph').getBoundingClientRect();
  goTo(Math.round(((event.clientX - box.left) / box.width) * state.game.plies.length));
});

const ENDINGS = {
  checkmate: 'checkmate', stalemate: 'stalemate', insufficient: 'not enough material',
  repetition: 'repetition', fifty: 'the fifty-move rule',
};
function resultText() {
  const { result, ending } = state.game;
  const how = ending ? ` by ${ENDINGS[ending]}` : '';
  if (result === '1-0') return `White won${how}`;
  if (result === '0-1') return `Black won${how}`;
  if (result === '1/2-1/2') return `Draw${how}`;
  return ending === 'checkmate' ? `${state.game.plies.at(-1).color === 'w' ? 'White' : 'Black'} won${how}` : null;
}

function renderSummary() {
  const box = $('summary');
  if (state.status !== 'done') return box.replaceChildren();
  const count = (label, color) =>
    state.moves.filter((m, i) => m.label === label && state.game.plies[i].color === color).length;
  const accuracy = (color) => {
    const value = state.accuracy?.[color];
    return value === null || value === undefined ? 'n/a' : `${value.toFixed(1)}%`;
  };
  const row = (title, w, b, cls) =>
    el('tr', { class: cls }, el('th', { scope: 'row' }, title), el('td', {}, String(w)), el('td', {}, String(b)));
  const about = [resultText(), state.opening && `${state.opening.eco} ${state.opening.name}`].filter(Boolean);
  box.replaceChildren(
    el('table', {},
      el('thead', {}, el('tr', {}, el('td', {}), ...['w', 'b'].map((c) => el('th', { scope: 'col' }, playerName(c))))),
      el('tbody', {},
        row('Accuracy', accuracy('w'), accuracy('b'), 'accuracy'),
        ...LABELS.map((label) => [label, count(label, 'w'), count(label, 'b')])
          .filter(([, w, b]) => w || b)
          .map(([label, w, b]) =>
            row(el('span', { class: `key ${label}` }, TITLES[label]), w, b)))),
    ...(about.length ? [el('p', { class: 'muted' }, about.join('. '))] : []),
  );
}

function render() {
  renderBoard();
  renderEval();
  renderPlayers();
  renderDetail();
  renderMoves();
  renderGraph();
  renderSummary();
  const n = state.game.plies.length;
  $('first').disabled = !state.line && state.at === 0;
  $('prev').disabled = !state.line && state.at === 0;
  $('next').disabled = state.line ? state.line.at === state.line.moves.length : state.at === n;
  $('last').disabled = !state.line && state.at === n;
  $('next-error').disabled = !state.moves.some((m) => isError(m?.label));
}
