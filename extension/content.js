// Watches chess.com for the end of a game, then offers to review it.
//
// Fair play: while a game is on, this only looks for signs that it has ended (see `signs` and
// `verdict` in page.js). It reads no moves, asks chess.com nothing and shows nothing until then.

(() => {
  const page = globalThis.chessPage;
  const card = globalThis.reviewCard;

  const LOOK_EVERY = 1000;
  // chess.com can take a few seconds to publish a game that just ended. The waits between questions:
  const PATIENT = [0, 1000, 2000, 3000, 5000, 8000, 10000];
  const BRIEF = [0, 1000, 2000]; // For the toolbar button, where someone is waiting.
  const PLAYED_AFTER = 5000; // A page takes a moment to show a result, so a short look proves nothing.
  const JUST_NOW = 10 * 60 * 1000;
  const REMEMBER = 200;

  const newWatch = () => ({ boardSince: null, played: false, ended: false, lastSigns: '' });
  let watch = newWatch();
  let game = null; // The number of the game being watched, if the address has one.
  let busy = false;

  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const send = (message) => chrome.runtime.sendMessage(message);
  const keyOf = (ref) => (ref ? `${ref.kind}/${ref.id}` : null);

  /** Asks chess.com about one game: the same data its own page for that game is built from. */
  async function ask({ kind, id }) {
    try {
      const response = await fetch(`/callback/${kind}/game/${id}`, { cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!response.ok) return { server: 'missing' };
      const data = await response.json();
      if (data?.game?.isFinished === true) return { server: 'finished', data };
      return { server: data?.game?.isFinished === false ? 'playing' : 'missing' };
    } catch {
      return { server: 'missing' };
    }
  }

  /** The finished game on this page, or null if there is any doubt that it is over. */
  async function finishedGame(waits) {
    let asked = null;
    let answer = {};
    for (let i = 0; ; i++) {
      // Looked at again every time round, because a new game may have started while waiting.
      const signs = page.signs(document);
      if (!signs.result && !signs.endBox) return null;
      const address = page.gameRef(location.href);
      const ref = address ?? page.reviewRef(document);
      if (keyOf(ref) !== asked) answer = {};
      const what = page.verdict(signs, {
        server: ref ? answer.server ?? 'missing' : null,
        named: !!address,
        waited: i >= waits.length,
      });
      if (what === 'no') return null;
      if (what === 'over') return { ref, data: answer.data, named: !!address, result: signs.result };
      await sleep(waits[i] ?? 0);
      asked = keyOf(ref);
      answer = await ask(ref);
    }
  }

  /** Has the background script build the PGN. Only ever called with a game that is over. */
  function read({ ref, data, named, result }) {
    const moves = result ? page.moves(document) : [];
    const fromPage = result && {
      moves, result, ref, players: page.players(document), reason: page.endReason(document), url: location.href.split(/[?#]/)[0],
    };
    // A number that came from a link could belong to another game, so its length has to match.
    const same = named || !moves.length || data?.game?.moveList?.length === moves.length * 2;
    return send({ type: 'read', server: data && same ? { data, ref } : null, page: fromPage || null });
  }

  /** A short fingerprint, to recognise a game that has no number. */
  function fingerprint(text) {
    let hash = 7;
    for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
    return `page/${hash >>> 0}`;
  }

  /** True the first time a game is seen, and false ever after, reloads included. */
  async function firstTime(key) {
    const { shown } = await chrome.storage.local.get({ shown: [] });
    if (shown.includes(key)) return false;
    await chrome.storage.local.set({ shown: [...shown, key].slice(-REMEMBER) });
    return true;
  }

  async function offerReview() {
    const current = watch;
    const found = await finishedGame(PATIENT);
    if (!found || current !== watch) return;

    // Opening an old game is not finishing one. chess.com knows when a game ended. Without that,
    // this tab has to have seen it being played.
    const ended = found.data?.game?.endTime;
    if (ended ? Date.now() - ended * 1000 > JUST_NOW : !current.played) return;

    const { game: finished } = await read(found);
    if (!finished || current !== watch) return;
    // Someone else's game, being watched.
    const me = page.me(document)?.toLowerCase();
    if (found.data && me && !finished.names.some((name) => name.toLowerCase() === me)) return;
    if (!(await firstTime(keyOf(found.ref) ?? fingerprint(finished.pgn)))) return;

    const open = async () => (await send({ type: 'open', pgn: finished.pgn })).error;
    const { autoOpen } = await chrome.storage.local.get({ autoOpen: false });
    const error = autoOpen ? await open() : '';
    if (current !== watch || (autoOpen && !error)) return;
    card.show({ players: finished.players, outcome: finished.outcome, error, open });
  }

  function look() {
    // After an update, this copy of the script is cut off from the extension. A new one takes over.
    if (!chrome.runtime?.id) {
      card.hide();
      return clearInterval(timer);
    }
    const onGamePage = page.isGamePage(location.pathname);
    const signs = onGamePage ? page.signs(document) : {};
    const over = !!(signs.result || signs.endBox);

    // chess.com changes games without loading a new page. A different number in the address, or an
    // ending that has gone from the page, means another game.
    const ref = keyOf(page.gameRef(location.href));
    if (!onGamePage || (ref && game && ref !== game) || (watch.ended && !over)) {
      card.hide();
      watch = newWatch();
    }
    game = ref ?? (onGamePage ? game : null);
    if (!onGamePage) return;

    if (!over) {
      if (signs.board) watch.boardSince ??= Date.now();
      if (signs.resign || (signs.board && Date.now() - watch.boardSince >= PLAYED_AFTER)) watch.played = true;
      return;
    }
    watch.ended = true;
    // Once per set of signs: the result and the box may not appear at the same moment.
    const now = JSON.stringify([signs, ref]);
    if (busy || now === watch.lastSigns) return;
    watch.lastSigns = now;
    busy = true;
    offerReview().catch((err) => console.debug('AnalyzeChess:', err)).finally(() => (busy = false));
  }

  /** The toolbar button: opens the review of the finished game on this page, or says why not. */
  async function reviewThisPage() {
    let found = null;
    if (page.isReviewPage(location.pathname)) {
      const ref = page.gameRef(location.href);
      const { server, data } = await ask(ref);
      if (server === 'finished') found = { ref, data, named: true, result: null };
    } else if (page.isGamePage(location.pathname)) {
      found = await finishedGame(BRIEF);
      if (!found) return { error: "There is no finished game here. If you are still playing, click again when it's over." };
    }
    if (!found) return { error: 'There is no finished game on this page. Open one of your games, then click again.' };
    const { game: finished, error } = await read(found);
    if (!finished) return { error };
    const reply = await send({ type: 'open', pgn: finished.pgn });
    if (reply.ok) card.hide();
    return reply;
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== 'toolbar') return false;
    reviewThisPage().then(reply, () => reply({ error: "Couldn't read this page. Reload it and try again." }));
    return true; // The reply comes later.
  });

  const timer = setInterval(look, LOOK_EVERY);
  look();
})();
