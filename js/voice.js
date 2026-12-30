// Reads the explanations aloud, with the device's own voice or a natural one that
// is downloaded once (see voice-worker.js). Both work on the device: nothing about
// a game is sent anywhere.

export const VOICES = [
  { id: 'off', name: 'Off', note: 'Nothing is read aloud.' },
  { id: 'system', name: 'Device voice', note: 'Ready at once. How it sounds depends on your device.' },
  {
    id: 'natural',
    name: 'Natural voice',
    note: 'Smoother and more lifelike. One download of 21 MB, then kept in this browser.',
    megabytes: 21,
  },
];

// ---------- What to say ----------

const PIECE = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };
const SIGN = { '+': 'plus', '-': 'minus', '−': 'minus' };
const RESULT = { '1-0': 'White wins', '0-1': 'Black wins', '1/2-1/2': 'a draw', '½-½': 'a draw' };
// A move has to stand alone: "Nf3" in "Nf3rider" or "x-Nf3" is part of a name.
const START = '(?<![\\w/-])';
const STOP = '(?![\\w=])';
const CHECK = '([+#]?)';
const MARKS = '[!?]{0,2}';
const ANY_MOVE = '(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8](?!\\w)|[O0]-[O0])';
const pattern = (body) => new RegExp(START + body, 'g');

const NUMBERS = new RegExp(`(?<![\\w.+−-])(?<!\\bin )\\d{1,3}(?:\\.{1,3}|…)\\s*(?=${ANY_MOVE})`, 'g');
const CASTLES = pattern(`(O-O-O|0-0-0|O-O|0-0)${CHECK}${MARKS}(?![\\w-])`);
const PIECE_MOVE = pattern(`([KQRBN])([a-h]?[1-8]?)([x-]?)([a-h][1-8])${CHECK}${MARKS}${STOP}`);
const PAWN_TAKES = pattern(`[a-h]x([a-h][1-8])(?:=?([QRBN]))?${CHECK}${MARKS}(\\s+e\\.p\\.)?${STOP}`);
const PROMOTES = pattern(`([a-h][18])=([QRBN])${CHECK}${MARKS}${STOP}`);
const PAWN_CHECKS = pattern(`([a-h][1-8])([+#])${MARKS}${STOP}`);

/** Turn an explanation into something that reads well aloud. Plain square names stay as they are. */
export function speakable(text) {
  // "check" in the middle of a sentence needs a comma on both sides.
  const checks = (sign, at, all) => {
    if (!sign) return '';
    return `, ${sign === '#' ? 'checkmate' : 'check'}${/^\s+[\w(]/.test(all.slice(at)) ? ',' : ''}`;
  };
  const promoting = (piece) => (piece ? `, promoting to a ${PIECE[piece]}` : '');
  return String(text ?? '')
    .replace(NUMBERS, '')
    .replace(CASTLES, (m, how, sign, at, all) =>
      `castles ${how.length > 3 ? 'queenside' : 'kingside'}${checks(sign, at + m.length, all)}`)
    .replace(PIECE_MOVE, (m, piece, from, takes, to, sign, at, all) =>
      `${PIECE[piece]}${from ? ` ${from}` : ''} ${takes === 'x' ? 'takes' : 'to'} ${to}${checks(sign, at + m.length, all)}`)
    .replace(PAWN_TAKES, (m, to, piece, sign, passing, at, all) =>
      `pawn takes ${to}${passing ? ' en passant' : ''}${promoting(piece)}${checks(sign, at + m.length, all)}`)
    .replace(PROMOTES, (m, to, piece, sign, at, all) =>
      `pawn to ${to}${promoting(piece)}${checks(sign, at + m.length, all)}`)
    .replace(PAWN_CHECKS, (m, to, sign, at, all) => `pawn to ${to}${checks(sign, at + m.length, all)}`)
    .replace(/a forced mate for (White|Black) \(-?M(\d+)\)/g, 'a forced mate in $2 for $1')
    .replace(/(?<![\w#.-])([+−-]?)M(\d+)(?!\w)/g, (m, sign, count) =>
      `mate in ${count}${sign && sign !== '+' ? ' for Black' : ''}`)
    .replace(/(?<![\w./-])(1-0|0-1|1\/2-1\/2|½-½)(?![\w/-])/g, (m) => RESULT[m])
    .replace(/(?<![\w.])([+−-])(\d+(?:\.\d+)?)(?![\w-])/g, (m, sign, size) => `${SIGN[sign]} ${size}`)
    // "winning for White (plus 4.2) after" -> "winning for White, plus 4.2, after"
    .replace(/\s*\(((?:plus |minus |mate in )[^()]*|0\.0|White wins|Black wins|a draw)\)(?=(\s+\w)?)/g,
      (m, inner, more, at) => `${at ? ', ' : ''}${inner}${more ? ',' : ''}`)
    .replace(/\s+/g, ' ')
    .trim();
}

const LONGEST = 160;

/** One sentence at a time: the first is ready sooner, and Chrome can go silent on long speeches. */
export function sentences(text) {
  // Not after an initial or a short form, as in "J. Smith" or "Dr. Smith".
  const parts = text.split(/(?<=[.!?…]["'”’)]?)(?<!\b(?:[A-Z]|Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|No|e\.g|i\.e)\.)\s+/);
  return parts.flatMap(shorten).filter((part) => /[\p{L}\p{N}]/u.test(part));
}

function shorten(part) {
  if (part.length <= LONGEST) return [part];
  const comma = Math.max(...[', ', '; ', ': '].map((mark) => part.lastIndexOf(mark, LONGEST - 1)));
  const cut = comma > 40 ? comma + 1 : part.lastIndexOf(' ', LONGEST);
  if (cut <= 0) return [part.slice(0, LONGEST), ...shorten(part.slice(LONGEST))];
  return [part.slice(0, cut), ...shorten(part.slice(cut + 1))];
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- The device's voice ----------

/**
 * The best English voice that works on the device, or null. Browsers also list
 * voices that send the text to a server (`localService` false, such as "Google US
 * English" in Chrome and the "Online" ones in Edge). Those are never used, because
 * the site promises that games stay on the device.
 */
export function bestVoice(voices, language = 'en-US') {
  const score = (v) =>
    (/natural|neural|premium|enhanced|siri/i.test(v.name) ? 8 : 0) +
    (/samantha|daniel|karen|aria|jenny|zira/i.test(v.name) ? 3 : 0) +
    (v.lang.replace('_', '-').toLowerCase() === language.toLowerCase() ? 2 : 0) +
    (/en[-_](us|gb)/i.test(v.lang) ? 1 : 0) +
    (v.default ? 1 : 0) -
    (/espeak|compact/i.test(v.name) ? 4 : 0);
  const usable = [...voices].filter((v) => v.localService && /^en\b|^en_/i.test(v.lang));
  return usable.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** @param get  finds the browser's speech objects when they are needed, so importing this does nothing */
export function systemVoice(get = () => globalThis, { patience = 1500, tick = 100 } = {}) {
  const talking = new Set(); // Chrome can forget an utterance nobody refers to, and its end event with it.

  async function find() {
    const synth = get().speechSynthesis;
    if (!synth) return null;
    // Chrome gives an empty list at first and fills it in a moment later.
    for (let waited = 0; ; waited += tick) {
      const voices = synth.getVoices();
      if (voices.length || waited >= patience) return bestVoice(voices, get().navigator?.language);
      await wait(tick);
    }
  }

  return {
    find,
    /** Say one sentence. Resolves true once said, false when cut off or impossible. */
    async say(text, signal) {
      const voice = await find();
      if (!voice || signal.aborted) return false;
      const { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance } = get();
      return new Promise((resolve) => {
        // Capitals make sure a square is spelled out: "a5" is not "a 5".
        const utterance = new Utterance(
          text.replace(/\b[a-h][1-8]\b/g, (sq) => sq.toUpperCase())
            .replace(/\b(king|queen|rook|bishop|knight) a (?=to |takes )/g, '$1 A '),
        );
        utterance.voice = voice;
        utterance.lang = voice.lang;
        talking.add(utterance);
        let started = false;
        let quiet = 0;
        let waited = 0;
        const finish = (said) => {
          clearInterval(timer);
          signal.removeEventListener('abort', cut);
          talking.delete(utterance);
          resolve(said);
        };
        const cut = () => {
          synth.cancel();
          finish(false);
        };
        // The end event sometimes never comes, so also watch whether it is still talking.
        const timer = setInterval(() => {
          waited += tick;
          started ||= synth.speaking && !synth.pending;
          quiet = synth.speaking || synth.pending ? 0 : quiet + tick;
          if (started && quiet >= 500) finish(true);
          else if (waited >= (started ? 5000 + text.length * 200 : 4000)) {
            cut();
          }
        }, tick);
        signal.addEventListener('abort', cut, { once: true });
        utterance.onstart = () => (started = true);
        utterance.onend = () => finish(true);
        utterance.onerror = () => finish(false);
        synth.resume(); // It stays paused for good if something paused it earlier.
        synth.speak(utterance);
      });
    },
  };
}

// ---------- The natural voice ----------

const KEEP = 30; // sentences, about 15 MB of sound at most
const startWorker = () => new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' });

export function naturalVoice({
  start = startWorker, Audio = () => globalThis.AudioContext, silence = 60_000, slow = 20_000,
} = {}) {
  let worker = null;
  let loading = null;
  let ready = false;
  let context = null;
  let giveUp = () => {};
  let progress = () => {};
  const made = new Map(); // sentence -> sound, the most recently used last
  const awaited = new Map(); // sentence -> { promise, resolve }

  function close(err) {
    worker?.terminate();
    worker = null;
    loading = null;
    ready = false;
    giveUp(err ?? new Error('The natural voice was switched off.'));
    forget();
  }

  function forget() {
    for (const { resolve } of awaited.values()) resolve(null);
    awaited.clear();
  }

  function load(onProgress) {
    progress = onProgress;
    loading ??= new Promise((resolve, reject) => {
      let timer;
      // Covers a download that stalls as well as a worker that dies without a word.
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => close(new Error('The natural voice took too long to load.')), silence);
      };
      giveUp = (err) => {
        clearTimeout(timer);
        reject(err);
      };
      alive();
      worker = start();
      worker.onerror = () => close(new Error('The natural voice could not start.'));
      worker.onmessage = ({ data }) => {
        if (data.part !== undefined) {
          alive();
          progress(data.part);
        } else if (data.failed) {
          close(new Error(data.failed));
        } else if (data.ready) {
          clearTimeout(timer);
          ready = true;
          resolve();
        } else {
          if (data.samples) remember(data.text, data);
          awaited.get(data.text)?.resolve(data.samples ? data : null);
          awaited.delete(data.text);
        }
      };
      worker.postMessage({ load: true });
    });
    return loading;
  }

  function remember(text, sound) {
    made.delete(text);
    made.set(text, sound);
    if (made.size > KEEP) made.delete(made.keys().next().value);
  }

  function make(text) {
    const sound = made.get(text);
    if (sound) {
      remember(text, sound);
      return sound;
    }
    if (!awaited.has(text)) {
      let resolve;
      const promise = new Promise((r) => (resolve = r));
      awaited.set(text, { promise, resolve });
      worker.postMessage({ say: text });
    }
    return awaited.get(text).promise;
  }

  /** Browsers only allow sound after a click or key press. Called from one, this keeps it allowed. */
  async function unlock() {
    const Context = Audio();
    if (!Context) return false;
    context ??= new Context();
    if (context.state !== 'running') await Promise.race([context.resume().catch(() => {}), wait(1000)]);
    return context.state === 'running';
  }

  function play({ samples, rate }, signal, pause) {
    return new Promise((resolve) => {
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const finish = (said) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cut);
        source.onended = null;
        source.disconnect();
        resolve(said);
      };
      const cut = () => {
        source.stop();
        finish(false);
      };
      // If the sound device goes away, the end never comes.
      const timer = setTimeout(() => finish(false), (pause + samples.length / rate) * 1000 + 3000);
      signal.addEventListener('abort', cut, { once: true });
      source.onended = () => finish(true);
      source.start(context.currentTime + pause);
    });
  }

  return {
    get ready() {
      return ready;
    },
    load,
    close,
    unlock,
    /** Say one sentence, and get the next one ready meanwhile. */
    async say(text, signal, { next, first = true } = {}) {
      if (!ready || !(await unlock()) || signal.aborted || !ready) return false;
      const making = make(text);
      if (next) make(next);
      const timer = setTimeout(close, slow); // Stuck. The next speech starts it afresh.
      const sound = await making;
      clearTimeout(timer);
      if (!sound || signal.aborted) return false;
      return play(sound, signal, first ? 0 : 0.15);
    },
    /** Forget the sentences that are waiting to be made. */
    drop() {
      if (!awaited.size) return;
      worker?.postMessage({ drop: true });
      forget();
    },
  };
}

// ---------- Choosing and speaking ----------

const SAVED = 'voice';

function defaultStorage() {
  try {
    return globalThis.window ? globalThis.localStorage : null;
  } catch {
    return null; // Blocked by the browser's privacy settings.
  }
}

export function createVoice({ storage = defaultStorage(), system = systemVoice(), natural = naturalVoice() } = {}) {
  let kind = 'off';
  try {
    const saved = storage?.getItem(SAVED);
    if (VOICES.some((v) => v.id === saved)) kind = saved;
  } catch {
    // Not remembered, that's all.
  }
  const watchers = new Set();
  let state = { kind, status: 'ready', part: null, message: null };
  let turn = null; // an AbortController while something is being said
  let choice = 0;

  const tell = (status, { part = null, message = null } = {}) => {
    state = { kind, status, part, message };
    for (const fn of [...watchers]) {
      try {
        fn(state);
      } catch (err) {
        console.error(err); // A broken listener must not silence the voice.
      }
    }
  };

  /** Resolves true when the natural voice can be used. Tells the watchers how it is going. */
  async function prepare() {
    const mine = choice;
    if (natural.ready) {
      tell('ready');
      return true;
    }
    const getting = { message: 'Getting the natural voice ready.' };
    tell('loading', getting);
    try {
      await natural.load((part) => mine === choice && tell('loading', part < 1 ? { part } : { part, ...getting }));
    } catch (err) {
      if (mine !== choice) return false;
      const spare = await system.find().catch(() => null);
      if (mine === choice) {
        tell('failed', { message: `${err.message} ${spare ? 'Using the device voice for now.' : 'Try again later.'}` });
      }
      return false;
    }
    if (mine !== choice) return false;
    tell('ready');
    return true;
  }

  function stop() {
    turn?.abort(); // Cuts the sound at once.
    turn = null;
    natural.drop();
  }

  async function sayAll(parts, signal) {
    let useNatural = kind === 'natural' && natural.ready;
    for (const [i, part] of parts.entries()) {
      if (useNatural && (await natural.say(part, signal, { next: parts[i + 1], first: i === 0 }))) continue;
      if (signal.aborted) return false;
      useNatural = false; // Carry on from here with the device's voice.
      if (!(await system.say(part, signal))) return false;
    }
    return true;
  }

  return {
    get kind() {
      return kind;
    },
    get state() {
      return state;
    },
    get speaking() {
      return turn !== null;
    },

    /** Switch voices. Resolves true once the voice can be used, false if it can't. */
    async choose(id) {
      const mine = ++choice;
      stop();
      kind = VOICES.some((v) => v.id === id) ? id : 'off';
      try {
        storage?.setItem(SAVED, kind);
      } catch {
        // It just won't be remembered.
      }
      if (kind === 'natural') {
        natural.unlock().catch(() => {});
        return prepare();
      }
      natural.close(); // Frees about 250 MB of memory, or stops the download.
      if (kind === 'off') {
        tell('ready');
        return true;
      }
      const found = await system.find().catch(() => null);
      if (mine !== choice) return false;
      if (found) tell('ready');
      else tell('unavailable', { message: 'This browser has no English voice of its own. Try the natural voice.' });
      return Boolean(found);
    },

    /** Say something instead of whatever is being said. Resolves true when it was said to the end. */
    async speak(text) {
      stop();
      if (kind === 'off') return false;
      const parts = sentences(speakable(text));
      if (!parts.length) return false;
      const mine = new AbortController();
      turn = mine;
      // Chosen on an earlier visit: load it now, and use the device's voice meanwhile.
      if (kind === 'natural' && !natural.ready && state.status === 'ready') prepare();
      try {
        return await sayAll(parts, mine.signal);
      } catch (err) {
        console.warn('Could not read this aloud:', err);
        return false;
      } finally {
        if (turn === mine) turn = null;
      }
    },

    stop,

    /** Call `fn` on every change. Returns a function that stops that. */
    onState(fn) {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
  };
}

export const voice = createVoice();
