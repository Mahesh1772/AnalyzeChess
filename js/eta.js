// Time left, from work measured on this device. Says nothing until the pace is
// known, counts in coarse steps, and only goes up when it was clearly too low.

const ENOUGH_TIME = 8_000;
const MARGIN = 1.2; // The deeper look often finds a little more to do. Better early than late.
const PATIENCE = 15_000; // How long an estimate must look too low before it is raised.

export function estimator(now = () => performance.now()) {
  let first = null; // Pace is taken over the whole run. Shorter stretches swing too much to be useful.
  let last = 0;
  let shown = null; // seconds, already rounded
  let lowSince = null;
  return {
    /** Work done so far and work still to do, in any one unit. */
    add(spent, left) {
      const t = now();
      if (spent <= last) return;
      last = spent;
      first ??= { t, spent };
      const took = t - first.t;
      if (took < ENOUGH_TIME) return;
      const pace = (spent - first.spent) / took;
      const next = round(((left / pace) * MARGIN) / 1000);
      if (shown === null || next <= shown) {
        shown = next;
        lowSince = null;
      } else if (next > shown * 1.25) {
        lowSince ??= t;
        if (t - lowSince > PATIENCE) {
          shown = next;
          lowSince = null;
        }
      } else lowSince = null;
    },
    /** Rounded seconds left, or null while there is not enough to go on. */
    seconds: () => shown,
  };
}

/**
 * Time left for a whole review, counted in engine nodes.
 * `expected()` guesses how many positions will get the deeper look.
 */
export function reviewClock({ nodes, recheck }, expected, now) {
  const eta = estimator(now);
  const each = { scan: nodes, recheck };
  let spent = 0;
  let last = { phase: null, done: 0 };
  return {
    add({ phase, done, total }) {
      if (!(phase in each)) return;
      // The deeper look can run in several rounds, each counting from zero.
      if (phase !== last.phase || done < last.done) last = { phase, done: 0 };
      spent += (done - last.done) * each[phase];
      last = { phase, done };
      // Nothing is finished at the very start, so the pace counts from the first result.
      if (!spent) return;
      eta.add(spent, (total - done) * each[phase] + (phase === 'scan' ? expected() * recheck : 0));
    },
    seconds: eta.seconds,
  };
}

function round(seconds) {
  if (seconds > 90) return Math.ceil(seconds / 60) * 60;
  if (seconds > 60) return 90;
  return Math.max(10, Math.ceil(seconds / 10) * 10);
}

export function timeLeft(seconds) {
  if (seconds === null) return '';
  if (seconds <= 10) return 'nearly there';
  if (seconds < 60) return `about ${seconds} sec left`;
  if (seconds === 60) return 'about 1 min left';
  if (seconds === 90) return 'under 2 min left';
  return `about ${seconds / 60} min left`;
}
