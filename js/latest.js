// "Get my latest game": looks up the last game on Chess.com, asks whether it is
// the right one, and hands it over for a review.
import { gamesOf, ImportError, outcomeFor, paceOf, usernameIn, whenText } from './chesscom.js';
import { el } from './dom.js';

/** Someone who asks for a game has usually just played it. If the newest is older than this, it may not be listed yet. */
const RECENT = 30 * 60;

/**
 * @param who      { get, set } the Chess.com name of whoever is signed in
 * @param onOffer  (pgn) someone is being asked about this game, or null when that is over
 * @param onTake   (pgn) this is the one
 */
export function latestGame({ who, onOffer, onTake }) {
  const box = document.getElementById('latest');
  let search = null; // { name, games, stop } while going back through someone's games
  let offering = false;

  const button = (text, act, kind = 'button') => el('button', { type: 'button', class: kind, onclick: act }, text);
  const actions = (...all) => el('div', { class: 'actions' }, ...all.filter(Boolean));
  const put = (...parts) => box.replaceChildren(...parts.filter(Boolean));
  const focus = (selector) => box.querySelector(selector)?.focus({ preventScroll: true });

  function stop() {
    search?.stop.abort();
    search = null;
    if (offering) {
      offering = false;
      onOffer(null);
    }
  }

  /** The way in: one button once the name is known, and a field for it before that. */
  function start(problem = '') {
    stop();
    const name = who.get();
    const error = problem ? el('p', { class: 'error', role: 'alert' }, problem) : null;
    if (name) {
      return put(
        actions(button('Get my latest Chess.com game', () => look(name), 'button strong')),
        el('p', { class: 'fine' }, `Looks up ${name}. `, button('Change', ask, 'link')),
        error,
      );
    }
    ask();
    if (error) box.append(error);
  }
  function ask() {
    stop();
    const input = el('input', {
      id: 'latest-name', type: 'text', maxlength: '100', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', value: who.get(),
    });
    put(
      el('form', {
        class: 'import-form', onsubmit(event) {
          event.preventDefault();
          const name = usernameIn(input.value);
          if (name) return look(name);
          box.querySelector('.error')?.remove();
          box.append(el('p', { class: 'error', role: 'alert' }, 'Type a Chess.com username, for example hikaru.'));
          input.focus();
        },
      },
      el('label', { for: 'latest-name', class: 'field-label' }, 'Your Chess.com username'),
      el('div', { class: 'import-row' }, input, el('button', { type: 'submit', class: 'button strong' }, 'Get my latest game'))),
    );
  }

  function cancel() {
    start();
    focus('button');
  }

  function look(name) {
    stop();
    const stopper = new AbortController();
    search = { name, stop: stopper, games: gamesOf(name, { signal: stopper.signal }), first: true };
    next();
  }

  /** Go one game further back, and ask about it. */
  async function next() {
    const mine = search;
    put(el('p', { class: 'muted', role: 'status' }, mine.first ? 'Asking Chess.com for your latest game.' : 'Getting the game before that.'),
      actions(button('Cancel', cancel)));
    focus('button');
    let found;
    try {
      found = await mine.games.next();
    } catch (err) {
      if (search !== mine) return;
      if (!(err instanceof ImportError)) console.warn(err);
      const known = who.get();
      start(err instanceof ImportError ? err.message : 'That did not work. Try again, or paste the game below.');
      if (!known) box.querySelector('input').value = mine.name;
      return;
    }
    if (search !== mine) return;
    if (found.done) return start(mine.first ? 'No games of standard chess found in the last 12 months played.' : 'There are no older games to show.');
    if (mine.first) who.set(mine.name);
    offer(found.value, mine);
    mine.first = false;
  }

  function offer(game, { name, first }) {
    const { white, black, end_time: ended, pgn } = game;
    const late = first && Date.now() / 1000 - ended > RECENT;
    const side = ({ username, rating }) => `${username}${rating ? ` (${rating})` : ''}`;
    offering = true;
    onOffer(pgn);
    put(
      el('h2', { tabindex: '-1' }, 'Is this the game?'),
      el('p', {}, el('b', {}, `${side(white)} vs ${side(black)}`)),
      el('p', {}, `${outcomeFor(game, name)}. ${paceOf(game)}.`),
      el('p', {}, `Ended ${whenText(ended)}.`),
      late ? el('p', { class: 'fine' }, 'Just finished a newer one? It may not be listed yet. ',
        button('Check again', () => look(name), 'link'), ' in a minute, or paste it below.') : null,
      actions(
        button('Yes, review it', () => {
          start();
          onTake(pgn);
        }, 'button strong'),
        button('Show the one before', next),
        button('Cancel', cancel),
      ),
    );
    focus('.strong');
  }

  return {
    /** Someone signed in, or null when they left. */
    use(user) {
      box.hidden = !user;
      if (user) start();
      else {
        stop();
        put();
      }
    },
    /** Back to the button, for when the person goes on with something else. */
    close: () => (search || offering) && start(),
  };
}
