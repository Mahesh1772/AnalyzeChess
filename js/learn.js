// The top of "My games": getting many games in, and reviewing them one by one.
import { ImportError, recentGames, usernameIn } from './chesscom.js';
import { el } from './dom.js';
import { DEPTH, ROOM, rowFor, unpackEvals } from './history.js';
import { ENOUGH, isCurrent, lessonsOf, likelyPlayer, oldestOf, outcomeOf, playersIn, report, THEMES } from './lessons.js';
import { parseGame } from './pgn.js';
import { gameFrom, unreviewed } from './queue.js';
import { judge } from './review.js';

const $ = (id) => document.getElementById(id);
/** The most games taken from one paste. */
export const PASTE = 100;
/** The largest choice in the import form. */
const MOST_ASKED = 50;
/** Minutes to review a game on a laptop, at the Quick setting. */
const EACH = 0.5;
/** Shorter games were given up at the start, and have nothing to teach. */
const SHORTEST = 20;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Small things kept on this device for each account. Everything works without them. */
export function memoryFor(userId, storage = globalThis.localStorage) {
  const key = `learn:${userId}`;
  const read = () => {
    try {
      return JSON.parse(storage.getItem(key)) ?? {};
    } catch {
      return {};
    }
  };
  let kept = read();
  return {
    get: (name) => kept[name],
    set(name, value) {
      kept = { ...read(), [name]: value };
      try {
        storage.setItem(key, JSON.stringify(kept));
      } catch { /* Storage is blocked or full. It still counts until the page closes. */ }
    },
  };
}

/** Games out of a paste or an import, ready to be saved. Leaves out what can't be read, is too short or already there. */
export async function newRows(pgns, have) {
  const rows = [];
  const seen = new Set(have);
  for (const pgn of pgns) {
    const row = await rowOf(pgn);
    if (!row || seen.has(row.fingerprint)) continue;
    seen.add(row.fingerprint);
    rows.push(row);
  }
  return rows;
}
async function rowOf(pgn) {
  try {
    const game = parseGame(pgn);
    return game.plies.length < SHORTEST ? null : await rowFor(pgn.trim(), game);
  } catch {
    return null;
  }
}

/**
 * @param history   gives the calls that reach the saved games, or null for guests
 * @param queue     see queue.js
 * @param openings  gives the opening book, or null
 * @param onGames   the list of games has changed
 * @param onNames   someone said who they are, which decides which games they won
 * @param onLesson  someone wants to work on a habit
 */
export function learning({ history, queue, openings, onGames, onNames, onLesson }) {
  let rows = []; // every saved game, see overview() in history.js
  let memory = null;
  let importing = null;
  let asked = 0;

  /** Read everything again. Only the latest answer counts. Resolves to whether this was it. */
  async function refresh() {
    const games = history();
    if (!games) return false;
    const turn = ++asked;
    let fresh = false;
    try {
      const found = await games.overview();
      if (turn !== asked) return false;
      rows = found;
      fresh = true;
    } catch (err) {
      console.warn(err); // The list below says so when the games can't be reached.
    }
    draw();
    readOld(turn);
    return fresh;
  }

  /**
   * Delete the oldest games beyond ROOM, but never the one with this fingerprint. Resolves to how many went.
   * Going by an outdated list could delete too many, so without a fresh one nothing is deleted.
   */
  async function makeRoom(spare = null) {
    const games = history();
    if (!await refresh()) return 0;
    const safe = rows.filter((row) => row.fingerprint === spare);
    const gone = oldestOf(rows.filter((row) => row.fingerprint !== spare), names(), ROOM - safe.length);
    if (!gone.length) return 0;
    await games.removeMany(gone.map((row) => row.id));
    const ids = new Set(gone.map((row) => row.id));
    rows = rows.filter((row) => !ids.has(row.id));
    ids.forEach((id) => queue.drop(id));
    draw();
    return gone.length;
  }

  /** Reviews from before there were lessons get theirs now, one by one. */
  async function readOld(turn) {
    const games = history();
    const old = rows.filter((row) => row.depth >= DEPTH.quick && !isCurrent(row.lessons));
    if (!old.length) return;
    const book = await openings();
    for (const { id } of old) {
      if (turn !== asked) return;
      try {
        const row = await games.open(id);
        const game = gameFrom(row);
        const evals = unpackEvals(row.review, game);
        if (!evals) continue;
        const lessons = lessonsOf({ game, evals, moves: judge(game, evals, book?.has) });
        await games.saveReview(id, row.depth, { ...row.review, lessons });
        if (turn !== asked) return;
        rows = rows.map((r) => (r.id === id ? { ...r, lessons } : r));
        draw();
      } catch (err) {
        console.warn(err); // Next time, then.
      }
    }
  }

  /**
   * Save games, make room for them, and put them in line for a review, the newest first.
   * Any that would be the first to go again are not saved at all: { added, gone, left }.
   */
  async function keepAll(found) {
    const games = history();
    const late = new Set(oldestOf([...rows, ...found], names(), ROOM));
    const fit = found.filter((row) => !late.has(row));
    if (!fit.length) return { added: 0, gone: 0, left: found.length };
    await games.saveMany(fit);
    const gone = await makeRoom();
    const mine = new Set(fit.map((row) => row.fingerprint));
    queue.add(unreviewed(rows).filter((row) => mine.has(row.fingerprint)), games);
    onGames();
    return { added: fit.length, gone, left: found.length - fit.length };
  }
  /** What became of them, in words. */
  const outcome = ({ added, gone, left }) => [
    added ? `Added ${plural(added, 'game')}.` : '',
    gone ? `Your ${gone === 1 ? 'oldest game was' : `${gone} oldest games were`} removed, to stay at ${ROOM}.` : '',
    left ? `${plural(left, 'game')} ${left === 1 ? 'is' : 'are'} older than the ${ROOM} you have, so ${left === 1 ? 'it was' : 'they were'} left out.` : '',
  ].filter(Boolean).join(' ');

  // ---------- Import ----------

  const tell = (text, bad = false) => {
    $('import-status').textContent = text;
    $('import-status').classList.toggle('error', bad);
  };
  const wanted = () => Number($('import-count').value);
  const sayTime = () => {
    $('import-time').textContent = `Reviewing ${wanted()} games takes about ${wanted() * EACH} minutes on a laptop, once. `
      + 'You can pause, or close the page and go on another day.';
  };
  $('import-count').addEventListener('change', sayTime);
  sayTime();
  $('import').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (importing) return;
    const name = usernameIn($('chesscom').value);
    if (!name) {
      tell('Type a Chess.com username, for example hikaru.', true);
      return $('chesscom').focus();
    }
    const mine = (importing = new AbortController());
    $('import-go').disabled = true;
    tell('Getting your games from Chess.com.');
    try {
      await refresh();
      const have = new Set(rows.map((row) => row.fingerprint));
      const found = [];
      // The last 50 are the last 50, also when 20 of them are here already.
      const all = await recentGames(name, {
        count: wanted(), bullet: $('bullet').checked, signal: mine.signal,
        wanted: async (pgn) => {
          const row = await rowOf(pgn);
          if (row && !have.has(row.fingerprint)) {
            have.add(row.fingerprint); // The database refuses the same game twice in one go.
            found.push(row);
          }
          return Boolean(row);
        },
      });
      if (!found.length) {
        tell(all.length ? `Your last ${plural(all.length, 'game')} ${all.length === 1 ? 'is' : 'are'} already here.${wanted() < MOST_ASKED ? ' Choose more to go further back.' : ''}`
          : 'No games of that kind found in the last 12 months played.', !all.length);
        return;
      }
      learn.username = name;
      tell(`Saving ${plural(found.length, 'game')}.`);
      mine.signal.throwIfAborted();
      const became = await keepAll(found);
      const had = all.length - found.length;
      tell(`${outcome(became)}${had ? ` The other ${had === 1 ? 'one was' : `${had} were`} already here.` : ''}`);
    } catch (err) {
      if (mine.signal.aborted) return;
      if (!(err instanceof ImportError)) console.warn(err);
      tell(err instanceof ImportError ? err.message : 'Your games could not be saved. Check your connection and try again.', true);
    } finally {
      if (importing === mine) importing = null;
      $('import-go').disabled = false;
    }
  });

  // ---------- Drawing ----------

  /** Built once per kind of thing to say, so a button isn't replaced under someone's finger. */
  let queueKind = null;
  function drawQueue() {
    const { busy, paused, error, failed, done, left, total, current, part, time } = queue.state;
    const box = $('queue');
    const waiting = unreviewed(rows).length;
    const kind = busy ? 'busy' : error ? 'error' : paused && left ? 'paused' : waiting ? 'waiting' : done ? 'done' : null;
    box.hidden = !kind;
    if (kind !== queueKind) {
      queueKind = kind;
      const button = (text, act) => el('button', { type: 'button', class: 'button', onclick: act }, text);
      box.replaceChildren(...(kind ? [
        el('div', { class: 'status-text' }, el('b', {}), el('span', {})),
        kind === 'busy' ? button('Pause', () => queue.pause())
          : kind === 'done' ? ''
            : button(kind === 'error' ? 'Try again' : kind === 'paused' ? 'Continue' : 'Review them', () => queue.add(unreviewed(rows), history())),
        kind === 'busy' || kind === 'paused' ? el('div', { class: 'bar' }, el('i', {})) : '',
      ] : []));
    }
    if (!kind) return;
    const [main, side] = {
      busy: [`Reviewing game ${Math.min(done + failed + 1, total)} of ${total}`,
        [current && `${current.white ?? 'White'} vs ${current.black ?? 'Black'}`, time].filter(Boolean).join(', ')],
      error: ['Reviewing stopped', error],
      paused: ['Paused', `${plural(left, 'game')} left. What is done is saved.`],
      waiting: [`${plural(waiting, 'game')} without a full review`, 'Each takes about half a minute on a laptop. Keep this page open meanwhile.'],
      done: [`${plural(done, 'game')} reviewed`, failed ? `${plural(failed, 'game')} could not be read.` : 'All of them are saved below.'],
    }[kind];
    box.querySelector('b').textContent = main;
    box.querySelector('span').textContent = side;
    box.querySelector('.bar')?.style.setProperty('--part', part);
  }

  // ---------- Who, and what they keep getting wrong ----------

  const names = () => memory?.get('names') ?? [];
  function setNames(all) {
    memory.set('names', all);
    onNames();
  }
  function addName(name) {
    if (!names().some((n) => n.toLowerCase() === name.toLowerCase())) setNames([...names(), name]);
  }
  const button = (text, act, kind = 'button') => el('button', { type: 'button', class: kind, onclick: act }, text);
  let choosing = false;

  /** "Are you mahesh123?", or a list to choose from when the games don't make it clear. */
  function whoParts() {
    const guess = likelyPlayer(rows);
    if (guess && !choosing) {
      return [
        el('h2', {}, `Are you ${guess}?`),
        el('p', {}, 'That name is in most of your games. Knowing which side was yours, your mistakes can be told from your opponents\'.'),
        el('div', { class: 'actions' },
          button('Yes, that\'s me', () => (addName(guess), draw()), 'button strong'),
          button('No, choose another', () => ((choosing = true), draw()))),
      ];
    }
    const players = playersIn(rows).slice(0, 8);
    const boxes = players.map(({ name, games }) => el('label', { class: 'check' },
      el('input', { type: 'checkbox', value: name, checked: names().some((n) => n.toLowerCase() === name.toLowerCase()) }),
      el('span', {}, name, el('span', { class: 'muted' }, ` in ${plural(games, 'game')}`))));
    return [
      el('h2', {}, 'Which of these are you?'),
      el('p', {}, 'Choose more than one if your name differs between sites.'),
      ...boxes,
      el('div', { class: 'actions' }, button('Save', () => {
        setNames(boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value));
        choosing = false;
        draw();
      }, 'button strong')),
    ];
  }
  const whoLine = () => el('p', { class: 'fine' }, `Counting games by ${names().join(' and ')}. `,
    button('Not you?', () => ((choosing = true), draw()), 'link'));

  function fewParts({ games }) {
    return [
      el('h2', {}, 'Learn from your own mistakes'),
      el('p', {}, `With ${ENOUGH} reviewed games, the mistakes you repeat start to show. You get a short lesson on the costliest one, from your own positions.`),
      el('div', {
        class: 'bar', role: 'progressbar', 'aria-label': 'Reviewed games', 'aria-valuemin': '0', 'aria-valuemax': String(ENOUGH),
        'aria-valuenow': String(games), style: `--part:${games / ENOUGH}`,
      }, el('i', {})),
      el('p', {}, el('b', {}, `${games} of ${ENOUGH}`), ` games reviewed. ${plural(ENOUGH - games, 'game')} to go.`),
      whoLine(),
    ];
  }

  function trendText({ trend }) {
    if (!trend || trend.now === trend.before) return '';
    const times = (n) => ['never', 'once', 'twice'][n] ?? `${n} times`;
    return ` In your latest ${trend.span} games it happened ${times(trend.now)}, in the ${trend.span} before ${times(trend.before)}.`;
  }
  function leakParts(found) {
    const { games, patterns, others, calm } = found;
    const [first, ...rest] = patterns;
    const work = (pattern) => onLesson({ pattern, calm, names: names(), memory, history: history() });
    if (!first) {
      return [
        el('h2', {}, 'No habit stands out yet'),
        el('p', {}, `None of the mistakes in your ${games} games keeps coming back often enough to call it one. More games may show it.`),
        whoLine(),
      ];
    }
    const { title, about } = THEMES[first.theme];
    const common = first.common ? ` Most often it was ${first.common.name}.` : '';
    return [
      el('p', { class: 'fine kicker' }, `Your biggest leak in ${games} games`),
      el('h2', {}, title),
      el('p', {}, about),
      el('p', {}, el('b', {}, `${plural(first.slips.length, 'time')} in ${plural(first.games, 'game')}.`), common + trendText(first)),
      el('div', { class: 'actions' }, button('Start the lesson', () => work(first), 'button strong')),
      rest.length ? el('h3', {}, 'Also worth your time') : null,
      rest.length ? el('ul', { class: 'habits' }, ...rest.map((p) => el('li', {},
        el('span', {}, THEMES[p.theme].title, el('span', { class: 'muted' }, ` ${plural(p.slips.length, 'time')} in ${plural(p.games, 'game')}`)),
        button('Practice', () => work(p))))) : null,
      others ? el('p', { class: 'fine' }, `${plural(others, 'other mistake')} did not fit any of these.`) : null,
      whoLine(),
    ].filter(Boolean);
  }

  let shown = null;
  let drawnFrom = [];
  /** Redrawn only when it says something else, because the queue reports many times a second. */
  function drawHabits() {
    const from = [rows, memory?.get('names'), choosing];
    if (from.every((v, i) => v === drawnFrom[i]) && drawnFrom.length) return;
    drawnFrom = from;
    const box = $('habits');
    const some = rows.length > 1;
    const found = some && names().length && !choosing ? report(rows, names()) : null;
    const kind = !some ? null : !found ? 'who' : found.games < ENOUGH ? 'few' : 'leak';
    const text = JSON.stringify([kind, choosing, names(), kind === 'who' ? playersIn(rows) : [found?.games, found?.patterns, found?.others]]);
    if (text === shown) return;
    shown = text;
    box.hidden = !kind;
    box.replaceChildren(...(kind ? { who: whoParts, few: () => fewParts(found), leak: () => leakParts(found) }[kind]() : []));
  }
  function draw() {
    drawQueue();
    drawHabits();
  }

  const learn = {
    refresh,
    draw,
    makeRoom,
    /** How a game went for whoever is signed in, see outcomeOf() in lessons.js. */
    outcome: (row) => outcomeOf(row, names()),
    /** The Chess.com name of whoever is signed in, or ''. */
    get username() {
      return memory?.get('chesscom') ?? '';
    },
    set username(name) {
      memory.set('chesscom', name);
      addName(name);
      $('chesscom').value = name;
      draw();
    },
    /** Someone signed in, or null when they left. */
    use(user) {
      asked++;
      importing?.abort();
      importing = null;
      queue.clear();
      rows = [];
      choosing = false;
      memory = user && memoryFor(user.id);
      $('chesscom').value = memory?.get('chesscom') ?? '';
      tell('');
      draw();
    },
    /** Every game of a paste. Resolves to { added, text }: how many were saved, and what became of all of them. */
    async addAll(pgns) {
      await refresh();
      const found = await newRows(pgns.slice(0, PASTE), rows.map((row) => row.fingerprint));
      if (!found.length) return { added: 0, text: 'These games are already in My games, or could not be read.' };
      const became = await keepAll(found);
      tell(became.added ? outcome(became) : '');
      return { added: became.added, text: outcome(became) };
    },
    /** A review was saved by the queue. */
    reviewed(row, lessons) {
      rows = rows.map((r) => (r.id === row.id ? { ...r, depth: Math.max(r.depth, 2), lessons } : r));
      draw();
    },
    removed(ids) {
      rows = rows.filter((row) => !ids.includes(row.id));
      ids.forEach((id) => queue.drop(id));
      draw();
    },
    removedAll() {
      rows = [];
      queue.clear();
      memory.set('progress', undefined); // It is about positions that are gone.
      draw();
    },
  };
  return learn;
}
