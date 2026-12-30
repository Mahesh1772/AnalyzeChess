// Turns a finished game into a PGN and opens the review. Content scripts can't do either:
// they can't import modules, and a check of the site's address from chess.com would be refused.
import { fromPage, fromServer, NoReview } from './pgn.js';
import { cleanSite, DEFAULTS, reviewUrl, unreachable } from './site.js';

const settings = () => chrome.storage.local.get(DEFAULTS);

/** The best copy of the game: chess.com's own data first, then the moves on the page. */
function readGame({ server, page }) {
  let refusal;
  try {
    if (server) return { game: fromServer(server.data, server.ref) };
  } catch (err) {
    // A reason such as "this is a Chess960 game" holds whatever the page says.
    if (err instanceof NoReview) return { error: err.message };
    console.warn(err);
  }
  try {
    if (page) return { game: fromPage(page) };
  } catch (err) {
    if (err instanceof NoReview) refusal = err.message;
    else console.warn(err);
  }
  return { error: refusal ?? "Couldn't read the moves of this game, so there is nothing to review." };
}

async function openReview(pgn) {
  const site = cleanSite((await settings()).site) ?? DEFAULTS.site;
  try {
    // "no-cors" only tells whether anything answered, which is all this needs.
    // It is also why the extension can do without access to the site's address.
    await fetch(`${site}/`, { mode: 'no-cors', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(5000) });
  } catch {
    return { error: unreachable(site) };
  }
  await chrome.tabs.create({ url: reviewUrl(site, pgn) });
  return { ok: true };
}

const answer = {
  read: async (message) => readGame(message),
  open: async ({ pgn }) => openReview(pgn),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!Object.hasOwn(answer, message?.type)) return false;
  answer[message.type](message).then(reply, (err) => {
    console.warn(err);
    reply({ error: 'Something went wrong. Please try again.' });
  });
  return true; // The reply comes later.
});
