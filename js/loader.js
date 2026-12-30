// Gets the engines ready: how many copies to run, and the big download for Maximum.
import { Engine, workerTransport } from './engine.js';

const here = (path) => new URL(path, import.meta.url).href;
const CDN = 'https://unpkg.com/stockfish@19.0.2/bin/';
// The full-strength engine comes in two builds. The first shares one copy of the
// network between threads, so it is over twice as fast in less memory, but the
// browser has to allow it (see sw.js). The second runs anywhere.
const FULL = {
  threaded: {
    script: '../vendor/stockfish/stockfish-19.js',
    url: `${CDN}stockfish-19.wasm`,
    size: 99_076_105,
    sha256: 'a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667',
  },
  single: {
    script: '../vendor/stockfish/stockfish-19-single.js',
    url: `${CDN}stockfish-19-single.wasm`,
    size: 99_169_054,
    sha256: '991bede2f253ebb08ff01fcc48270f4b9c8e66b12d5bd5f8d6f52eb3e3b3a740',
  },
};
const CACHE = 'stockfish-19';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * How many engines to run, with how many threads each. Leaves at least half the
 * processor free, and keeps memory in check: a compact copy takes about 150 MB,
 * a full-strength one about 510 MB plus 60 MB a thread, and a tab that runs out
 * of memory crashes and loses the review.
 */
export function planFor(engine, {
  cores = navigator.hardwareConcurrency ?? 2,
  memory = navigator.deviceMemory ?? 8,
  threads = globalThis.crossOriginIsolated === true,
} = {}) {
  const half = Math.floor(cores / 2);
  if (engine !== 'full') return { copies: clamp(half, 1, memory < 4 ? 2 : memory < 8 ? 4 : 6), threads: 1 };
  if (threads && half > 1) return { copies: 1, threads: clamp(half, 2, memory < 8 ? 3 : 8) };
  return { copies: clamp(Math.floor(cores / 3), 1, memory < 8 ? 1 : 2), threads: 1 };
}

async function verified(blob, build) {
  if (blob.size !== build.size) return false;
  if (!globalThis.crypto?.subtle) return true;
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') === build.sha256;
}

async function fetchBuild(build, onDownload) {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const saved = await cache?.match(build.url);
  if (saved) {
    const blob = await saved.blob();
    if (await verified(blob, build)) return blob;
    await cache.delete(build.url);
  }
  let response;
  try {
    response = await fetch(build.url);
  } catch {
    throw new Error('The full-strength engine could not be downloaded. Check your connection, or use Thorough.');
  }
  if (!response.ok) throw new Error('The full-strength engine is unavailable right now. Use Thorough instead.');
  const reader = response.body.getReader();
  const parts = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    onDownload(Math.min(1, loaded / build.size));
  }
  const blob = new Blob(parts, { type: 'application/wasm' });
  if (!(await verified(blob, build))) throw new Error('The engine download was damaged. Try again, or use Thorough.');
  // Once the fast build is here, the other one is 95 MB of dead weight. Never the
  // other way round: a visit without threads must not cost the next one a download.
  if (build === FULL.threaded) await cache?.delete(FULL.single.url).catch(() => {});
  await cache
    ?.put(build.url, new Response(blob, { headers: { 'Content-Type': 'application/wasm' } }))
    .catch(() => {}); // Out of space: it still works, it just downloads again next visit.
  return blob;
}

/**
 * Get something once and keep it for the whole visit. Leaving a review doesn't
 * stop the download, so the next game picks up where it was.
 */
export function keepOnce(load) {
  let kept = null;
  let last = 0;
  const watchers = new Set();
  return (onProgress, signal) =>
    new Promise((resolve, reject) => {
      kept ??= load((part) => {
        last = part;
        watchers.forEach((tell) => tell(part));
      }).catch((err) => {
        kept = null; // Let the next attempt start afresh.
        last = 0;
        throw err;
      });
      watchers.add(onProgress);
      if (last > 0 && last < 1) onProgress(last);
      const leave = () => watchers.delete(onProgress);
      signal?.addEventListener('abort', () => (leave(), reject(signal.reason)), { once: true });
      kept.then(resolve, reject).finally(leave);
    });
}

const fullBuild = {
  threaded: keepOnce((tell) => fetchBuild(FULL.threaded, tell)),
  single: keepOnce((tell) => fetchBuild(FULL.single, tell)),
};

/** Start every engine and keep the ones that work. One is enough to carry on. */
export async function startedOnly(engines, options) {
  const results = await Promise.allSettled(engines.map((e) => e.start(options)));
  const working = engines.filter((e, i) => {
    if (results[i].status === 'rejected') e.close();
    return results[i].status === 'fulfilled';
  });
  if (!working.length) throw results[0].reason;
  return working;
}

/** Start a set of engines, by default as many as suit the device. Call `close()` on the result when finished. */
export async function startEngines(kind, { onDownload = () => {}, signal, copies } = {}) {
  let script = here('../vendor/stockfish/stockfish-19-lite-single.js');
  let wasm = here('../vendor/stockfish/stockfish-19-lite-single.wasm');
  let release = () => {};
  const plan = planFor(kind);
  if (kind === 'full') {
    const build = plan.threads > 1 ? 'threaded' : 'single';
    const blob = await fullBuild[build](onDownload, signal);
    script = here(FULL[build].script);
    wasm = URL.createObjectURL(blob);
    release = () => URL.revokeObjectURL(wasm);
  }
  let engines = Array.from({ length: copies ?? plan.copies }, () => new Engine(workerTransport(script, wasm)));
  const close = () => {
    engines.forEach((e) => e.close());
    release();
  };
  signal?.addEventListener('abort', close, { once: true });
  try {
    engines = await startedOnly(engines, { threads: plan.threads });
    signal?.throwIfAborted();
  } catch (err) {
    close();
    throw err;
  }
  return { engines, close };
}
