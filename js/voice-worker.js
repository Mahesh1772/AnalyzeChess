// Turns sentences into sound, away from the page so the board stays smooth.
// The model is Kitten TTS 2 Nano, run by ONNX Runtime. eSpeak NG spells each
// sentence in the phonetic letters the model was trained on.
import * as ort from '../vendor/onnxruntime-web/ort.wasm.bundle.min.mjs';
import { phonemize } from '../vendor/phonemizer/phonemizer.js';

const FILES = {
  model: {
    url: 'https://huggingface.co/KittenML/kitten-tts-2-nano/resolve/0843ae614780b04e4260c91b601e374c4b81250d/kitten_tts_2_nano_en.onnx',
    size: 17_364_795,
    sha256: '3a63a18b3f5cb1dbd99d7f53cb60fdb995e23a21e98d21f9f32d378668dab98e',
  },
  // Has to match the version in vendor/onnxruntime-web. About 3 MB once compressed for the trip.
  runtime: {
    url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm',
    size: 14_848_852,
    sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  },
};
const CACHE = 'natural-voice-1';
const RATE = 24_000;
const STYLE = 256; // Numbers per row of the voice file, which has one row per sentence length.
const END = 10; // The token this model expects after the last sound.

const local = async (path) => {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`${path} is missing.`);
  return response;
};

async function verified(bytes, file) {
  if (bytes.byteLength !== file.size) return false;
  if (!globalThis.crypto?.subtle) return true;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') === file.sha256;
}

/** Get a file from the browser's store, or download it and keep it there. */
async function fetchKept(file, onBytes) {
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const saved = await cache?.match(file.url).catch(() => null);
  if (saved) {
    const bytes = await saved.arrayBuffer();
    if (await verified(bytes, file)) return bytes;
    await cache.delete(file.url);
  }
  let bytes = new Uint8Array(file.size);
  let loaded = 0;
  try {
    const response = await fetch(file.url);
    if (!response.ok) throw new Error(String(response.status));
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, loaded); // Throws if there is more than there should be.
      loaded += value.length;
      onBytes(value.length);
    }
  } catch {
    throw new Error('The natural voice could not be downloaded.');
  }
  bytes = bytes.buffer;
  if (loaded !== file.size || !(await verified(bytes, file))) throw new Error('The voice download was damaged.');
  await cache?.put(file.url, new Response(bytes)).catch(() => {}); // Out of space: it downloads again next visit.
  return bytes;
}

let session;
let letters;
let voice;

async function load() {
  const total = FILES.model.size + FILES.runtime.size;
  let loaded = 0;
  let told = 0;
  const onBytes = (count) => {
    loaded += count;
    if (loaded / total - told < 0.01 && loaded < total) return;
    told = loaded / total;
    postMessage({ part: told });
  };
  const [model, runtime, vocab, style] = await Promise.all([
    fetchKept(FILES.model, onBytes),
    fetchKept(FILES.runtime, onBytes),
    local('../vendor/kitten-tts/vocab.json').then((r) => r.json()),
    local('../vendor/kitten-tts/max.bin').then((r) => r.arrayBuffer()),
  ]);
  letters = vocab;
  voice = new Float32Array(style);
  ort.env.wasm.wasmBinary = runtime;
  // Two threads at most: the chess engine needs the rest.
  ort.env.wasm.numThreads = globalThis.crossOriginIsolated && navigator.hardwareConcurrency >= 4 ? 2 : 1;
  session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
  await synthesise('Ready.'); // The first run is by far the slowest. Get it over with.
}

// eSpeak writes some sounds in two letters where the model knows one.
const SOUNDS = [
  [/aɪ/g, 'I'], [/aʊ/g, 'W'], [/eɪ/g, 'A'], [/oʊ/g, 'O'], [/ɔɪ/g, 'Y'], [/dʒ/g, 'ʤ'], [/tʃ/g, 'ʧ'],
  [/əl/g, 'ᵊl'], [/ʔn/g, 'tᵊn'], [/ɚ/g, 'əɹ'], [/ɜː/g, 'ɜɹ'], [/ɪə/g, 'iə'], [/[ː\u0329]/g, ''], [/ɐ/g, 'ə'],
  [/r/g, 'ɹ'], [/ɹ+/g, 'ɹ'], [/ɾ/g, 'T'], [/ʔ/g, 't'], [/o/g, 'ɔ'], [/g/g, 'ɡ'],
];

async function spell(text) {
  // Punctuation carries the pauses, but eSpeak drops it, so it is put back in between.
  const pieces = text
    .replace(/\b(king|queen|rook|bishop|knight) a (?=to |takes )/g, '$1 eh ') // the letter, not "a rook"
    .split(/([,.;:!?…—]+(?=\s|$))/);
  let out = '';
  for (const [i, piece] of pieces.entries()) {
    if (i % 2) out += `${piece[0]} `;
    else if (piece.trim()) out += (await phonemize(piece.trim(), 'en-us')).join(' ');
  }
  for (const [from, to] of SOUNDS) out = out.replace(from, to);
  out = out.trim();
  return /[.!?…]$/.test(out) ? out : `${out}.`;
}

async function synthesise(text) {
  const sounds = [...(await spell(text))].map((c) => letters[c]).filter((id) => id !== undefined);
  const tokens = [0, ...sounds.slice(0, 500), END, 0];
  const row = (tokens.length - 1) * STYLE;
  const { waveform, durations } = await session.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
    style: new ort.Tensor('float32', voice.slice(row, row + STYLE), [1, STYLE]),
    speed: new ort.Tensor('float32', [1], [1]),
  });
  // The end token leaves a tail of noise. Cut it, then fade so the cut doesn't click.
  const frames = [...durations.data].map(Number);
  const frame = waveform.data.length / Math.max(1, frames.reduce((a, b) => a + b, 0));
  const samples = waveform.data.slice(0, Math.round(waveform.data.length - Math.max(0, frames.at(-1) - 1) * frame));
  const fade = Math.min(120, samples.length >> 3);
  for (let i = 0; i < fade; i++) {
    samples[i] *= i / fade;
    samples[samples.length - 1 - i] *= i / fade;
  }
  return samples;
}

let queue = [];
let busy = false;

async function work() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const text = queue.shift();
    try {
      const samples = await synthesise(text);
      postMessage({ text, samples, rate: RATE }, [samples.buffer]);
    } catch (err) {
      postMessage({ text, error: err.message });
    }
    // Let a waiting 'drop' in before starting on something nobody wants any more.
    await new Promise((resolve) => setTimeout(resolve));
  }
  busy = false;
}

self.onmessage = ({ data }) => {
  if (data.load) {
    load().then(() => postMessage({ ready: true }), (err) => postMessage({ failed: err.message }));
  } else if (data.drop) {
    queue = [];
  } else {
    queue.push(data.say);
    work();
  }
};
