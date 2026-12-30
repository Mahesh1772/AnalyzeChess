// Reviews many saved games, one after the other. Each review is saved as soon as
// it is done, so closing the page loses one game's work at most.
import { DEPTH, packReview } from './history.js';
import { parseGame, siteOf, withRatings } from './pgn.js';
import { PRESETS, review } from './review.js';
import { gameAccuracy } from './score.js';
import { timeLeft } from './eta.js';

/** A saved game as the review wants it, with the ratings that were kept beside it. */
export function gameFrom(row) {
  const parsed = parseGame(row.pgn);
  return withRatings(parsed, {
    white: row.white_rating, black: row.black_rating, site: row.rating_site ?? siteOf(parsed.headers),
  });
}

/**
 *   start()    gives { engines, close } when there is work
 *   openings() gives the opening book, or null
 *   onChange() something to show has changed
 *   onSaved(row, lessons)  a review was saved
 */
export function reviewQueue({ start, openings, onChange = () => {}, onSaved = () => {}, now = () => performance.now() }) {
  let waiting = [];
  let run = null; // the AbortController of the work in hand
  let paused = false;
  let store = null;
  let current = null; // { row, part }
  let done = 0;
  let failed = 0;
  let error = null;
  let took = []; // milliseconds per finished game

  async function work() {
    if (run || paused || !waiting.length) return;
    const mine = (run = new AbortController());
    const { signal } = mine;
    let set = null;
    error = null;
    onChange();
    try {
      const book = await openings();
      signal.throwIfAborted();
      set = await start({ signal });
      while (waiting.length) {
        signal.throwIfAborted();
        const [row] = waiting;
        const began = now();
        current = { row, part: 0 };
        onChange();
        const full = await store.open(row.id);
        signal.throwIfAborted();
        let game;
        try {
          game = gameFrom(full);
        } catch (err) {
          console.warn(err); // One odd game shouldn't hold up the others.
          failed++;
          waiting.shift();
          continue;
        }
        const { evals, moves } = await review({
          game, engines: set.engines, ...PRESETS.quick, isBook: book?.has, signal,
          onUpdate: ({ progress }) => {
            if (run !== mine || !current) return;
            current.part = progress;
            onChange();
          },
        });
        const packed = packReview({
          game, evals, moves, accuracy: gameAccuracy(moves, game.plies.map((p) => p.color)), opening: book?.nameFor(game) ?? null,
        });
        await store.saveReview(row.id, DEPTH.quick, packed);
        signal.throwIfAborted();
        waiting.shift();
        done++;
        took.push(now() - began);
        onSaved(row, packed.lessons);
      }
    } catch (err) {
      if (!signal.aborted) {
        console.warn(err);
        error = 'Reviewing stopped. Check your connection and try again. The games that are done are saved.';
        paused = true;
      }
    } finally {
      set?.close();
      if (run === mine) {
        run = current = null;
        onChange();
      }
    }
  }
  function halt() {
    const old = run;
    run = current = null;
    old?.abort();
  }

  return {
    /** Games that have no review yet. Those already in line are left where they are. */
    add(rows, history) {
      if (!run && !waiting.length) {
        done = failed = 0;
        took = [];
      }
      store = history;
      waiting.push(...rows.filter((row) => !waiting.some((w) => w.id === row.id)));
      paused = false;
      work();
    },
    /** Make way for something more urgent. The game in hand starts over afterwards. */
    pause() {
      paused = true;
      halt();
      onChange();
    },
    resume() {
      paused = false;
      work();
    },
    /** A game that was deleted, or reviewed some other way. */
    drop(id) {
      if (current?.row.id === id) halt();
      waiting = waiting.filter((row) => row.id !== id);
      work();
      onChange();
    },
    clear() {
      waiting = [];
      halt();
      error = null;
      paused = false;
      onChange();
    },
    get state() {
      const left = waiting.length;
      const pace = took.length ? took.reduce((a, b) => a + b, 0) / took.length : null;
      const seconds = pace && ((left - (current?.part ?? 0)) * pace) / 1000;
      return {
        busy: Boolean(run), paused, error, failed, done, left, total: done + failed + left, current: current?.row ?? null,
        part: left + done + failed ? (done + failed + (current?.part ?? 0)) / (done + failed + left) : 0,
        time: seconds ? timeLeft(seconds > 90 ? Math.ceil(seconds / 60) * 60 : Math.max(10, Math.ceil(seconds / 30) * 30)) : '',
      };
    },
  };
}

/** Saved games whose review is missing or was cut short, newest first. */
export const unreviewed = (rows) => rows.filter((row) => row.depth < DEPTH.quick);
