// The top of "My games": getting many games in, and reviewing them one by one.
import { ImportError, recentGames, usernameIn } from './chesscom.js';
import { el } from './dom.js';
import { fingerprintOf, rowFor } from './history.js';
import { parseGame } from './pgn.js';
import { unreviewed } from './queue.js';

const $ = (id) => document.getElementById(id);
/** Games per import. Enough to learn from, and about ten minutes of reviewing on a laptop. */
const BATCH = 20;
/** The most games taken from one paste. */
export const PASTE = 40;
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
    const row = await rowOf(pgn, seen);
    if (!row) continue;
    seen.add(row.fingerprint);
    rows.push(row);
  }
  return rows;
}
async function rowOf(pgn, have) {
  try {
    const game = parseGame(pgn);
    if (game.plies.length < SHORTEST || have.has(await fingerprintOf(game))) return null;
    return await rowFor(pgn.trim(), game);
  } catch {
    return null;
  }
}

/**
 * @param history   gives the calls that reach the saved games, or null for guests
 * @param queue     see queue.js
 * @param onGames   the list of games has changed
 */
export function learning({ history, queue, onGames }) {
  let rows = []; // every saved game, see overview() in history.js
  let memory = null;
  let importing = null;
  let asked = 0;

  /** Read everything again. Only the latest answer counts. */
  async function refresh() {
    const games = history();
    if (!games) return;
    const turn = ++asked;
    try {
      const found = await games.overview();
      if (turn !== asked) return;
      rows = found;
    } catch (err) {
      console.warn(err); // The list below says so when the games can't be reached.
    }
    draw();
  }

  /** Save games, oldest first so that the newest ends up on top, and put them in line for a review. */
  async function keepAll(found, signal) {
    const games = history();
    for (const row of [...found].reverse()) {
      signal?.throwIfAborted();
      await games.save(row);
    }
    await refresh();
    const mine = new Set(found.map((row) => row.fingerprint));
    queue.add(unreviewed(rows).filter((row) => mine.has(row.fingerprint)), games);
    onGames();
  }

  // ---------- Import ----------

  const tell = (text, bad = false) => {
    $('import-status').textContent = text;
    $('import-status').classList.toggle('error', bad);
  };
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
      await recentGames(name, {
        count: BATCH, bullet: $('bullet').checked, signal: mine.signal,
        wanted: async (pgn) => {
          const row = await rowOf(pgn, have);
          if (row) found.push(row);
          return Boolean(row);
        },
      });
      if (!found.length) {
        tell(rows.length ? 'No new games found. New ones can take up to 12 hours to show up on Chess.com\'s side.'
          : 'No games of that kind found in the last 12 months played.', true);
        return;
      }
      memory.set('chesscom', name);
      tell(`Saving ${plural(found.length, 'game')}.`);
      await keepAll(found, mine.signal);
      tell(`Added ${plural(found.length, 'game')}.`);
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
  function draw() {
    drawQueue();
  }

  return {
    refresh,
    draw,
    /** Someone signed in, or null when they left. */
    use(user) {
      asked++;
      importing?.abort();
      importing = null;
      queue.clear();
      rows = [];
      memory = user && memoryFor(user.id);
      $('chesscom').value = memory?.get('chesscom') ?? '';
      tell('');
      draw();
    },
    /** Every game of a paste. Resolves to how many were new. */
    async addAll(pgns) {
      await refresh();
      const found = await newRows(pgns.slice(0, PASTE), rows.map((row) => row.fingerprint));
      if (found.length) await keepAll(found);
      return found.length;
    },
    /** A review was saved by the queue. */
    reviewed(row, lessons) {
      rows = rows.map((r) => (r.id === row.id ? { ...r, depth: Math.max(r.depth, 2), lessons } : r));
      draw();
    },
    removed(id) {
      rows = rows.filter((row) => row.id !== id);
      queue.drop(id);
      draw();
    },
    removedAll() {
      rows = [];
      queue.clear();
      draw();
    },
  };
}
