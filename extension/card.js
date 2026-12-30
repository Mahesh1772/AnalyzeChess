// The small card in the corner of the page. It lives in a closed shadow root, so chess.com's styles
// and this card's styles can't touch each other.

globalThis.reviewCard = (() => {
  const STYLE = `
    :host { all: initial; }
    .card {
      position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
      box-sizing: border-box; width: min(320px, calc(100vw - 32px)); padding: 16px;
      border: 1px solid #8a6480; border-radius: 12px;
      background: #4b2a42; color: #f7eef3; box-shadow: 0 8px 28px rgb(0 0 0 / .4);
      font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      animation: rise .2s ease-out;
    }
    h2 { margin: 0 0 6px; font-size: 16px; font-weight: 650; }
    p { margin: 0; overflow-wrap: anywhere; }
    .outcome { color: #dcc6d3; }
    .error { margin-top: 10px; padding: 8px 10px; border-radius: 8px; background: #f7eef3; color: #4b2a42; }
    .error:empty { display: none; }
    .buttons { display: flex; gap: 8px; margin-top: 14px; }
    button { padding: 9px 14px; border: 1px solid transparent; border-radius: 8px; font: inherit; font-weight: 600; cursor: pointer; }
    .review { flex: 1; background: #f7eef3; color: #4b2a42; }
    .review:hover { background: #fff; }
    .review:disabled { opacity: .7; cursor: default; }
    .dismiss { background: transparent; border-color: #8a6480; color: #f7eef3; }
    .dismiss:hover { background: #5f3a55; }
    button:focus-visible { outline: 3px solid #f0b8d8; outline-offset: 2px; }
    @keyframes rise { from { opacity: 0; transform: translateY(12px); } }
    @media (prefers-reduced-motion: reduce) { .card { animation: none; } }
  `;

  let host = null;

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text; // Never HTML: names come from the page.
    return el;
  }

  function hide() {
    host?.remove();
    host = null;
  }

  /** Shows the card. `open()` starts the review and returns an error to show, or nothing. */
  function show({ players, outcome, error = '', open }) {
    hide();
    host = document.createElement('analyzechess-card');
    const root = host.attachShadow({ mode: 'closed' });
    const card = make('section', 'card');
    card.setAttribute('aria-label', 'Review your finished game');
    const problem = make('p', 'error', error);
    problem.setAttribute('role', 'alert');
    const review = make('button', 'review', 'Review this game');
    const dismiss = make('button', 'dismiss', 'Not now');
    const buttons = make('div', 'buttons');
    const news = make('div');
    news.setAttribute('role', 'status'); // Read out by screen readers, without taking the focus.
    buttons.append(review, dismiss);
    news.append(make('h2', '', 'Game finished'), make('p', '', players), make('p', 'outcome', outcome));
    card.append(news, problem, buttons);
    root.append(make('style', '', STYLE), card);

    dismiss.addEventListener('click', hide);
    // Keys pressed in the card must not also move the board, which listens on the whole page.
    card.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') hide();
    });
    review.addEventListener('click', async () => {
      review.disabled = true;
      problem.textContent = '';
      const failed = await open();
      if (!failed) return hide();
      problem.textContent = failed;
      review.textContent = 'Try again';
      review.disabled = false;
      review.focus();
    });
    // Outside <body>, so that chess.com redrawing its page can't remove or trip over it.
    document.documentElement.append(host);
  }

  return { show, hide };
})();
