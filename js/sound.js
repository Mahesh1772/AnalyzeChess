// The sound of each move. Every sound is worked out here from sine waves and a
// little noise, so there are no audio files to download or to license.

const SOUND_KEY = 'sound';
const VOLUME = 0.6; // Low enough that a new sound over the fading old one stays under full scale.
const CUT = 0.008; // Seconds for the old sound to fade when the next one starts.
const TOO_SOON = 0.015; // Seconds. Calls closer than this are one move told twice.
const STALE = 400; // A sound this late (ms) no longer belongs to the move on the board.

/** Which sound a move makes. The SAN alone is enough. */
export function soundFor(move) {
  const san = String(move?.san ?? '');
  if (san.includes('#')) return 'end';
  if (san.includes('+')) return 'check';
  if (move?.promotion || san.includes('=')) return 'promote';
  if (san.startsWith('O-O')) return 'castle';
  if (move?.captured || san.includes('x')) return 'capture';
  return 'move';
}

// A struck piece of wood rings at a few unrelated pitches that die away at once.
// Each ring is [pitch in Hz, strength, seconds to fall to about a third].
// `tap` is the contact itself: a burst of noise around one pitch.
const wood = (at, gain, pitch = 1) => ({
  at,
  gain,
  rings: [[215 * pitch, 1, 0.02], [472 * pitch, 0.75, 0.013], [935 * pitch, 0.5, 0.008], [1710 * pitch, 0.28, 0.004]],
  tap: [2100 * pitch, 1.1, 0.0016],
});
// A capture goes "ka-chak": a solid tick, then a short bright splash of noise so
// close behind it that the two are heard as one.
const KACHAK = [
  {
    at: 0,
    gain: 1,
    rings: [[185, 1, 0.022], [410, 0.9, 0.015], [880, 0.7, 0.009], [1900, 0.45, 0.005]],
    tap: [3200, 2.4, 0.0022],
  },
  { at: 0.016, gain: 1, rings: [], tap: [2600, 2.6, 0.009], rise: 0.002 },
  { at: 0.016, gain: 1, rings: [], tap: [5200, 3, 0.011], rise: 0.002 },
];
// A soft mallet note: a pure pitch with a short bright start.
const note = (at, gain, pitch, fall) => ({
  at,
  gain,
  rings: [[pitch, 1, fall], [pitch * 2, 0.18, fall * 0.5], [pitch * 3.98, 0.12, fall * 0.2]],
  rise: 0.003,
});

// `peak` differs so that all of them sound about equally loud: the ear hears high
// and long sounds as louder than a low, short knock.
const SOUNDS = {
  move: { seconds: 0.13, peak: 0.78, parts: [wood(0, 1)] },
  capture: { seconds: 0.15, peak: 0.7, parts: KACHAK },
  castle: { seconds: 0.23, peak: 0.78, parts: [wood(0, 0.85, 1.08), wood(0.1, 1)] },
  check: { seconds: 0.36, peak: 0.7, parts: [wood(0, 1), note(0.025, 0.5, 1318.5, 0.06)] },
  promote: {
    seconds: 0.55,
    peak: 0.65,
    parts: [wood(0, 0.9), note(0.06, 0.5, 523.3, 0.07), note(0.14, 0.5, 659.3, 0.07), note(0.22, 0.55, 784, 0.085)],
  },
  end: {
    seconds: 1,
    peak: 0.6,
    parts: [wood(0, 0.9), note(0.09, 0.55, 587.3, 0.12), note(0.24, 0.55, 493.9, 0.12), note(0.39, 0.6, 392, 0.16)],
  },
};

/** The samples of one sound, always the same for the same input. Null for an unknown kind. */
export function render(kind, sampleRate = 48_000) {
  if (!Object.hasOwn(SOUNDS, kind ?? '')) return null;
  const { seconds, peak, parts } = SOUNDS[kind];
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (const part of parts) strike(out, sampleRate, part);
  finish(out, sampleRate, peak);
  return out;
}

function strike(out, rate, { at, gain, rings, tap, rise = 0.0004 }) {
  const start = Math.round(at * rate);
  const swell = (t) => (t < rise ? 0.5 - 0.5 * Math.cos((Math.PI * t) / rise) : 1); // No click at the start.
  for (const [pitch, strength, fall] of rings) {
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / rate;
      out[i] += gain * strength * swell(t) * Math.exp(-t / fall) * Math.sin(2 * Math.PI * pitch * t);
    }
  }
  if (!tap) return;
  const [pitch, strength, fall] = tap;
  const random = noise();
  const band = bandPass(pitch / rate);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / rate;
    if (t > fall * 12) break;
    out[i] += gain * strength * band(random() * swell(t) * Math.exp(-t / fall));
  }
}

/** Takes out any constant offset, fades the very end to nothing and sets the level. */
function finish(out, rate, peak) {
  const keep = Math.exp((-2 * Math.PI * 40) / rate); // Nothing useful lies below 40 Hz.
  let before = 0;
  let held = 0;
  let top = 0;
  const fade = Math.round(0.02 * rate);
  for (let i = 0; i < out.length; i++) {
    held = keep * (held + out[i] - before);
    before = out[i];
    out[i] = held * Math.min(1, (out.length - 1 - i) / fade);
    top = Math.max(top, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] *= peak / top;
}

/** Noise from a fixed seed, so a sound is the same every time. */
function noise() {
  let seed = 1;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 31 - 1;
  };
}

/** Lets through about an octave around one pitch, given as a share of the sample rate. */
function bandPass(pitch) {
  const w = 2 * Math.PI * Math.min(pitch, 0.45);
  const width = Math.sin(w) / 2.8;
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return (x) => {
    const y = (width * (x - x2) + 2 * Math.cos(w) * y1 - (1 - width) * y2) / (1 + width);
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  };
}

let on = remembered();
let context = null;
let master = null;
let playing = null; // The sound that started last: { gain, at }.
let asked = 0;
const buffers = new Map();

export const sounds = {
  get on() {
    return on;
  },
  set on(value) {
    on = Boolean(value);
    if (!on) hush();
    try {
      localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    } catch {
      // Storage is blocked: the choice lasts for this visit.
    }
  },
  /** Plays one sound now or not at all. Never throws: a review works without sound. */
  play(kind) {
    if (!on || !Object.hasOwn(SOUNDS, kind ?? '')) return;
    try {
      if (!open()) return;
      const mine = ++asked;
      if (context.state === 'running') {
        start(kind);
        return;
      }
      // The browser may hold this back until the first click, perhaps minutes away.
      // By then only a fresh request, and only the last one, may still sound.
      const since = performance.now();
      context.resume().then(() => {
        if (on && mine === asked && performance.now() - since < STALE) start(kind);
      }).catch(() => {});
    } catch {
      // No sound this time.
    }
  },
};

function remembered() {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

function open() {
  if (context) return true;
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context) return false;
  context = new Context();
  master = context.createGain();
  master.gain.value = VOLUME;
  master.connect(context.destination);
  return true;
}

function start(kind) {
  const now = context.currentTime;
  if (playing && now - playing.at < TOO_SOON) return;
  hush(); // One sound at a time, so holding an arrow key cannot pile them up.
  const source = context.createBufferSource();
  source.buffer = bufferFor(kind);
  const gain = context.createGain();
  source.connect(gain).connect(master);
  source.start();
  playing = { gain: gain.gain, at: now };
}

function hush() {
  if (!playing) return;
  const now = context.currentTime;
  playing.gain.setValueAtTime(1, now);
  playing.gain.linearRampToValueAtTime(0, now + CUT);
  playing = null;
}

function bufferFor(kind) {
  if (!buffers.has(kind)) {
    const samples = render(kind, context.sampleRate);
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    buffers.set(kind, buffer);
  }
  return buffers.get(kind);
}
