// Runs quickly through the moves of a game and stops at the one that matters.
// The review uses it for "Next mistake", and lessons to lead up to a position.

/** Milliseconds for the whole run, and the least and most for one move of it. */
const WHOLE = 3200;
const LEAST = 70;
const MOST = 320;

/** How long each of `moves` moves stays on the board. */
export const paceFor = (moves) => Math.max(LEAST, Math.min(MOST, Math.round(WHOLE / Math.max(1, moves))));

/**
 * Shows every position after `from`, up to and including `to`, at an even pace.
 *   show(at)  put this position on the board
 *   done()    it has arrived. Not called when it was stopped on the way.
 * Returns stop(), to stay where it is, and finish(), to be there at once.
 */
export function fastForward(from, to, { show, done = () => {}, pace = paceFor(to - from), timers = globalThis }) {
  let at = from;
  let timer = 0;
  let over = false;
  const arrive = () => {
    over = true;
    done();
  };
  function next() {
    if (over) return;
    if (at >= to) return arrive();
    show(++at);
    if (!over) timer = timers.setTimeout(next, pace); // show() may have stopped it.
  }
  function stop() {
    over = true;
    timers.clearTimeout(timer);
  }
  timer = timers.setTimeout(next, at >= to ? 0 : pace);
  return {
    pace,
    stop,
    finish() {
      if (over) return;
      stop();
      if (at < to) show(to);
      arrive();
    },
  };
}
