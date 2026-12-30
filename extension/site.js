// The AnalyzeChess page that reviews are opened on. Its address is a setting.

export const DEFAULT_SITE = 'http://localhost:8000';
export const DEFAULTS = { site: DEFAULT_SITE, autoOpen: false };

/** A typed address without the parts that don't belong, or null if it isn't a web address. */
export function cleanSite(text) {
  const typed = text.trim();
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `http://${typed}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return null;
    return (url.origin + url.pathname).replace(/\/(index\.html)?$/, '');
  } catch {
    return null;
  }
}

/** The part after # never leaves the browser, so the game isn't sent to any server. */
export const reviewUrl = (site, pgn) => `${site}/#pgn=${encodeURIComponent(pgn)}`;

/** What to tell the user when nothing answers at the site's address. */
export function unreachable(site) {
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(site);
  return local
    ? `AnalyzeChess isn't running at ${site}. Start it with "py serve.py" in its folder, then try again.`
    : `Can't reach ${site}. Check your connection, and the address in the extension's settings.`;
}
