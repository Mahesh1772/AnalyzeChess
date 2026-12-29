// Gets the engines ready: how many copies to run, and the big download for Maximum.
import { Engine, workerTransport } from './engine.js';

const here = (path) => new URL(path, import.meta.url).href;
const FULL = {
  url: 'https://unpkg.com/stockfish@19.0.2/bin/stockfish-19-single.wasm',
  size: 99_169_054,
  sha256: '991bede2f253ebb08ff01fcc48270f4b9c8e66b12d5bd5f8d6f52eb3e3b3a740',
  cache: 'stockfish-19',
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * How many engines to run. Leaves at least half the processor free, and keeps
 * memory in check: a compact copy takes about 150 MB, a full-strength one about
 * 510 MB, and a tab that runs out of memory crashes and loses the review.
 */
export function copiesFor(engine, cores = navigator.hardwareConcurrency ?? 2, memory = navigator.deviceMemory ?? 8) {
  if (engine === 'full') return clamp(Math.floor(cores / 3), 1, memory < 8 ? 1 : 2);
  return clamp(Math.floor(cores / 2), 1, memory < 4 ? 2 : memory < 8 ? 4 : 6);
}

async function verified(blob) {
  if (blob.size !== FULL.size) return false;
  if (!globalThis.crypto?.subtle) return true;
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') === FULL.sha256;
}

/** The full-strength engine file, downloaded once and then kept by the browser. */
async function fullEngine(onDownload, signal) {
  const cache = await globalThis.caches?.open(FULL.cache).catch(() => null);
  const saved = await cache?.match(FULL.url);
  if (saved) {
    const blob = await saved.blob();
    if (await verified(blob)) return blob;
    await cache.delete(FULL.url);
  }
  let response;
  try {
    response = await fetch(FULL.url, { signal });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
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
    onDownload(Math.min(1, loaded / FULL.size));
  }
  const blob = new Blob(parts, { type: 'application/wasm' });
  if (!(await verified(blob))) throw new Error('The engine download was damaged. Try again, or use Thorough.');
  await cache
    ?.put(FULL.url, new Response(blob, { headers: { 'Content-Type': 'application/wasm' } }))
    .catch(() => {}); // Out of space: it still works, it just downloads again next time.
  return blob;
}

/** Start every engine and keep the ones that work. One is enough to carry on. */
export async function startedOnly(engines) {
  const results = await Promise.allSettled(engines.map((e) => e.start()));
  const working = engines.filter((e, i) => {
    if (results[i].status === 'rejected') e.close();
    return results[i].status === 'fulfilled';
  });
  if (!working.length) throw results[0].reason;
  return working;
}

/** Start a set of engines. Call `close()` on the result when finished. */
export async function startEngines(kind, { onDownload = () => {}, signal } = {}) {
  let script = here('../vendor/stockfish/stockfish-19-lite-single.js');
  let wasm = here('../vendor/stockfish/stockfish-19-lite-single.wasm');
  let release = () => {};
  if (kind === 'full') {
    const blob = await fullEngine(onDownload, signal);
    script = here('../vendor/stockfish/stockfish-19-single.js');
    wasm = URL.createObjectURL(blob);
    release = () => URL.revokeObjectURL(wasm);
  }
  let engines = Array.from({ length: copiesFor(kind) }, () => new Engine(workerTransport(script, wasm)));
  const close = () => {
    engines.forEach((e) => e.close());
    release();
  };
  signal?.addEventListener('abort', close, { once: true });
  try {
    engines = await startedOnly(engines);
    signal?.throwIfAborted();
  } catch (err) {
    close();
    throw err;
  }
  return { engines, close };
}
