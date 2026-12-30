// Everything that depends on how chess.com's pages are built. If the extension stops noticing
// games after chess.com changes something, this is the only file to fix.
//
// Content scripts can't be ES modules, so this hangs its functions on one global.
// Nothing here runs by itself, and `moves` and `players` are only called once a game is over.

globalThis.chessPage = (() => {
  // chess.com does not document any of this. Seen on live pages by other open source projects in
  // August to October 2026. Class names lose and gain suffixes, so most match on a part of the name.
  const SELECTORS = {
    board: 'wc-chess-board, chess-board',
    // Signs that a game is over: the result under the move list...
    result: 'wc-simple-move-list .game-result, [class*="move-list"] .game-result',
    // ...and the box over the board, or the buttons that replace the game controls.
    endBox: '[class*="game-over-modal"], [data-cy="game-over-dialog"], [class*="game-review-button"], [class*="new-game-buttons"]',
    endTitle: '[class*="game-over-modal-title"], [class*="game-over-header"]',
    endReason: '[class*="game-over-modal-subtitle"]',
    // Signs that a game is still being played.
    resign: '[class*="resign-button"], [data-cy*="resign" i], button[aria-label="Resign"]',
    // The finished game's own address, for pages whose address doesn't name the game.
    reviewLink: 'a[class*="game-over-primary-cta"][href], a[href*="/analysis/game/"][href*="review"]',
    moves: ['.node.main-line-ply', '.main-line-ply', 'wc-simple-move-list .node'],
    moveText: '.node-highlight-content',
    blackBelow: '.clock-bottom.clock-black, wc-chess-board.flipped, chess-board.flipped',
    top: '#board-layout-player-top, .player-component.player-top',
    bottom: '#board-layout-player-bottom, .player-component.player-bottom',
    name: '[data-test-element="user-tagline-username"], [class*="user-username"], [class*="user-tagline-username"]',
    newRating: '.rating-score-rating',
    ratingChange: '.rating-score-change',
    rating: '[class*="user-tagline-rating"], [class*="user-rating"]',
    me: 'nav a[href*="/member/"], [class*="sidebar"] a[href*="/member/"]',
  };

  /** Pages where games are played. Puzzles, lessons and analysis boards are left alone. */
  const isGamePage = (path) => /^\/(game|play|live|daily)(\/|$)/.test(path);

  /** Pages about a finished game's review. chess.com is always asked whether that game is over. */
  const isReviewPage = (path) => /^\/analysis\/game\/(live|daily)\/\d/.test(path);

  /** The game an address names, as { kind, id }, or null. */
  function gameRef(url) {
    const m =
      /chess\.com\/(?:analysis\/)?game\/(live|daily)\/(\d+)/.exec(url) ??
      /chess\.com\/(live|daily)\/game\/(\d+)/.exec(url) ??
      /chess\.com\/(game)\/(\d+)/.exec(url);
    return m && { kind: m[1] === 'game' ? 'live' : m[1], id: m[2] };
  }

  /** "1-0", "0-1" or "1/2-1/2", or null for anything else. */
  function readResult(text) {
    const t = (text ?? '').replace(/\s/g, '').replace(/\u00bd/g, '1/2').replace(/[\u2013\u2014]/g, '-');
    return ['1-0', '0-1', '1/2-1/2'].includes(t) ? t : null;
  }

  const visible = (el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true;
  const shown = (doc, selector) => [...doc.querySelectorAll(selector)].find(visible) ?? null;
  const textOf = (el) => el?.textContent?.replace(/\s+/g, ' ').trim() || null;

  /** What the page says about whether a game is over. Never looks at the moves or the pieces. */
  function signs(doc) {
    const title = textOf(shown(doc, SELECTORS.endTitle)) ?? '';
    return {
      board: !!shown(doc, SELECTORS.board),
      result: readResult(shown(doc, SELECTORS.result)?.textContent),
      endBox: !!shown(doc, SELECTORS.endBox),
      aborted: /abort/i.test(title),
      resign: [...doc.querySelectorAll(SELECTORS.resign)].some((el) => visible(el) && !el.disabled),
    };
  }

  /**
   * Is the game over? This is the fair play rule, and every doubt counts as "no".
   *
   * There are three signs: the result under the moves, the end-of-game box or buttons, and
   * chess.com's own data for the game. Two have to agree, and any sign of play overrules them.
   *
   * `server` is chess.com's answer about this game: 'finished', 'playing', 'missing' (it has nothing
   * to say, as it does for a live game being played), or null if there is no game number to ask about.
   * `named` is true if the number came from the page's address, so it can't be some other game's.
   * `waited` is true once chess.com has had plenty of time to publish the game.
   *
   * Returns 'over', 'ask' (find out what chess.com says first), or 'no'.
   */
  function verdict(signs, { server = null, named = false, waited = false } = {}) {
    if (signs.aborted || signs.resign) return 'no';
    if (!signs.result && !signs.endBox) return 'no';
    if (server === 'playing') return waited ? 'no' : 'ask';
    const both = !!signs.result && signs.endBox;
    if (server === 'finished') return named || both ? 'over' : 'no';
    if (server === 'missing' && !waited) return 'ask';
    return both ? 'over' : 'no';
  }

  /** The finished game's number, from the link chess.com shows next to the result. */
  const reviewRef = (doc) => gameRef(shown(doc, SELECTORS.reviewLink)?.href ?? '');

  const PIECES = { king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N' };
  const FIGURINES = '\u2654\u2655\u2656\u2657\u2658\u2659\u265a\u265b\u265c\u265d\u265e\u265f';

  /** The letter for a piece drawn as an icon: <span class="icon-font-chess knight-white" data-figurine="N">. */
  function figurine(el) {
    const letter = el.getAttribute('data-figurine');
    if (/^[KQRBN]$/.test(letter ?? '')) return letter;
    const name = /\b(king|queen|rook|bishop|knight)-(?:white|black)\b/.exec(el.getAttribute('class') ?? '');
    return name ? PIECES[name[1]] : '';
  }

  /** One move as plain text, whether the page writes "Nf3", an icon and "f3", or a figurine character. */
  function readMove(node) {
    const text = (n) => (n.nodeType === 3 ? n.textContent : figurine(n) || [...n.childNodes].map(text).join(''));
    return text(node.querySelector(SELECTORS.moveText) ?? node)
      .replace(/[\u2654-\u265f]/g, (c) => 'KQRBN'[FIGURINES.indexOf(c) % 6] ?? '')
      .replace(/0/g, 'O')
      .replace(/[^KQRBNOa-h1-8x=+#-]/g, '');
  }

  function moves(doc) {
    for (const selector of SELECTORS.moves) {
      const nodes = [...doc.querySelectorAll(selector)];
      if (nodes.length) return nodes.map(readMove);
    }
    return [];
  }

  const number = (el) => Number(/-?\d+/.exec((el?.textContent ?? '').replace(/[,.\s]/g, '').replace(/\u2212/g, '-'))?.[0]);

  function player(box) {
    // After a game the page shows the new rating and the change. The game was played at the old one.
    const after = number(box?.querySelector(SELECTORS.newRating));
    const change = number(box?.querySelector(SELECTORS.ratingChange)) || 0;
    const rating = after > 0 ? after - change : number(box?.querySelector(SELECTORS.rating));
    return { name: textOf(box?.querySelector(SELECTORS.name)), rating: rating > 0 ? rating : null };
  }

  function players(doc) {
    const top = player(doc.querySelector(SELECTORS.top));
    const bottom = player(doc.querySelector(SELECTORS.bottom));
    return doc.querySelector(SELECTORS.blackBelow) ? { white: top, black: bottom } : { white: bottom, black: top };
  }

  const endReason = (doc) => textOf(shown(doc, SELECTORS.endReason));

  /** The name of whoever is signed in, or null if the page doesn't say. */
  const me = (doc) => /\/member\/([\w-]+)/.exec(doc.querySelector(SELECTORS.me)?.href ?? '')?.[1] ?? null;

  return { SELECTORS, isGamePage, isReviewPage, gameRef, readResult, signs, verdict, reviewRef, readMove, moves, players, endReason, me };
})();
