// Asks the browser for multi-threading, which makes Maximum over twice as fast.
// See sw.js for how. If it doesn't work out, the site runs as before.

const TRIED = 'asked-for-threads';

/** `idle()` says whether reloading now would lose anything. */
export async function askForThreads(idle) {
  const memory = globalThis.sessionStorage;
  try {
    if (globalThis.crossOriginIsolated) return memory.removeItem(TRIED);
    if (!('serviceWorker' in navigator) || memory.getItem(TRIED)) return;
    await navigator.serviceWorker.register(new URL('../sw.js', import.meta.url));
    await navigator.serviceWorker.ready;
    // The headers only count from the next time the page loads.
    if (!idle()) return;
    memory.setItem(TRIED, '1'); // Once only, so a browser that refuses can't loop.
    location.reload();
  } catch (err) {
    console.warn(err); // Private windows may block this. Nothing else depends on it.
  }
}
