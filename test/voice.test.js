import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from '../vendor/chess.js/chess.js';
import { VOICES, bestVoice, createVoice, naturalVoice, sentences, speakable, systemVoice, voice } from '../js/voice.js';

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

test('reads moves as words', () => {
  const cases = {
    'Nxb5': 'knight takes b5',
    'Nf3': 'knight to f3',
    'Qb8+': 'queen to b8, check',
    'Rd8#': 'rook to d8, checkmate',
    'O-O': 'castles kingside',
    'O-O-O': 'castles queenside',
    'O-O-O+': 'castles queenside, check',
    '0-0': 'castles kingside',
    'e8=Q': 'pawn to e8, promoting to a queen',
    'e8=N+': 'pawn to e8, promoting to a knight, check',
    'dxe8=Q#': 'pawn takes e8, promoting to a queen, checkmate',
    'exd5': 'pawn takes d5',
    'exd6 e.p.': 'pawn takes d6 en passant',
    'g4+': 'pawn to g4, check',
    'Nbd7': 'knight b to d7',
    'Rad1': 'rook a to d1',
    'R1e2': 'rook 1 to e2',
    'R1xe2': 'rook 1 takes e2',
    'Qh4xe1': 'queen h4 takes e1',
    'Qh4xe1+': 'queen h4 takes e1, check',
    'Ng1-f3': 'knight g1 to f3',
    'Nf3!?': 'knight to f3',
    'Bb5': 'bishop to b5',
    'Bxb5': 'bishop takes b5',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(speakable(from), to, from);
});

test('has words for every legal move', () => {
  const chess = new Chess();
  const seen = new Set();
  for (const fen of [
    'r3k2r/pPppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPpP/R3K2R w KQkq - 0 1',
    'r3k2r/pPppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPpP/R3K2R b KQkq - 0 1',
    '4k3/8/8/2N3N1/8/2N3N1/8/R3K2R w KQ - 0 1',
  ]) {
    chess.load(fen);
    chess.moves().forEach((san) => seen.add(san));
  }
  assert.ok(seen.size > 100);
  for (const san of seen) {
    const words = speakable(`${san} was better.`);
    assert.match(words, /^([a-h][1-8]|[a-z][a-z1-8 ,]+) was better\.$/, san);
  }
});

test('drops move numbers, but not the end of a sentence', () => {
  const cases = {
    '10. Nxb5': 'knight takes b5',
    '10.Nxb5': 'knight takes b5',
    '10... Qb4+': 'queen to b4, check',
    '10…Qb4+': 'queen to b4, check',
    '1. e4 e5 2. Nf3': 'e4 e5 knight to f3',
    '7. O-O': 'castles kingside',
    'After 12. exd5 White is fine.': 'After pawn takes d5 White is fine.',
    'Black can force checkmate in 5. Nf3 was better.': 'Black can force checkmate in 5. knight to f3 was better.',
    'It falls to +4.2. Nf3 was better.': 'It falls to plus 4.2. knight to f3 was better.',
    'White was rated 1500. Nf3 was better.': 'White was rated 1500. knight to f3 was better.',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(speakable(from), to, from);
});

test('reads scores as words', () => {
  const cases = {
    '(+4.2)': 'plus 4.2',
    '-0.4': 'minus 0.4',
    '−0.4': 'minus 0.4',
    '0.0': '0.0',
    'M5': 'mate in 5',
    '-M2': 'mate in 2 for Black',
    '1-0': 'White wins',
    '0-1': 'Black wins',
    '1/2-1/2': 'a draw',
    'The position is winning for White (+4.2).': 'The position is winning for White, plus 4.2.',
    'It is a forced mate for Black (-M2).': 'It is a forced mate in 2 for Black.',
    'It goes to checkmate (1-0).': 'It goes to checkmate, White wins.',
    'The position goes from about equal (0.0) to winning for Black (-4.2).':
      'The position goes from about equal, 0.0, to winning for Black, minus 4.2.',
    "White's advantage grows from +0.9 to +1.6.": "White's advantage grows from plus 0.9 to plus 1.6.",
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(speakable(from), to, from);
});

test('reads whole explanations', () => {
  const cases = {
    'White ends up losing a knight for a pawn after Qb8+.': 'White ends up losing a knight for a pawn after queen to b8, check.',
    'Qb8+ was better.': 'queen to b8, check, was better.',
    'It misses Rd8#, which wins a rook.': 'It misses rook to d8, checkmate, which wins a rook.',
    "Practically as good as the engine's first choice, O-O.": "Practically as good as the engine's first choice, castles kingside.",
    'offers the knight: Bxh7+ is met by Kxh7': 'offers the knight: bishop takes h7, check, is met by king takes h7',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(speakable(from), to, from);
});

test('leaves ordinary words, squares and names alone', () => {
  for (const text of [
    'It attacks the pawn on e5 and the rook on a5.',
    'Be careful: a good knight beats a bad bishop.',
    'Nf3rider beat Max_e4 and Jean-Be5.',
    'Black (1512) lost to Bob-1990 on 2024-01-05.',
    'BMW2 and Re4lly_Good drew.',
    'A well-known 20-30 minute game, 3-4 ideas.',
    'The second choice (still fine) also wins.',
    'Nakamura vs. Carlsen, E. Can Göçmen.',
  ]) assert.equal(speakable(text), text);
  assert.equal(speakable('  two   spaces\n'), 'two spaces');
  assert.equal(speakable(undefined), '');
  assert.equal(speakable(null), '');
});

test('splits into sentences', () => {
  assert.deepEqual(sentences('The only good move. knight to f3 is plus 4.2. Why? a5!'),
    ['The only good move.', 'knight to f3 is plus 4.2.', 'Why?', 'a5!']);
  assert.deepEqual(sentences('J. Smith vs. Dr. Jones is on.'), ['J. Smith vs. Dr. Jones is on.']);
  assert.deepEqual(sentences(' ... '), []);
  assert.deepEqual(sentences(''), []);
  const long = `${'one two three four, '.repeat(20)}five.`;
  const parts = sentences(long);
  assert.ok(parts.every((p) => p.length <= 160));
  assert.equal(parts.join(' '), long);
  assert.equal(sentences('x'.repeat(400)).join(''), 'x'.repeat(400));
});

test('does nothing where there is no browser', async () => {
  assert.deepEqual(VOICES.map((v) => v.id), ['off', 'system', 'natural']);
  assert.equal(voice.kind, 'off');
  assert.equal(voice.speaking, false);
  assert.equal(await voice.speak('Hello.'), false);
  voice.stop();
});

test('only uses voices that stay on the device', () => {
  const v = (name, lang, localService, isDefault = false) => ({ name, lang, localService, default: isDefault });
  const online = v('Google US English', 'en-US', false, true);
  assert.equal(bestVoice([online]), null);
  assert.equal(bestVoice([online, v('Hedda', 'de-DE', true)]), null);
  assert.equal(bestVoice([online, v('Microsoft David', 'en-US', true), v('Microsoft Ava (Natural)', 'en-US', true)]).name,
    'Microsoft Ava (Natural)');
  assert.equal(bestVoice([v('A', 'en-US', true), v('B', 'en-GB', true)], 'en-GB').name, 'B');
  assert.equal(bestVoice([v('Android', 'en_GB', true)]).name, 'Android');
});

/** A pretend browser voice. `behave` decides what each utterance does. */
function fakeBrowser(behave, voices = [{ name: 'Zira', lang: 'en-US', localService: true }]) {
  const said = [];
  const synth = {
    speaking: false,
    pending: false,
    cancels: 0,
    getVoices: () => voices,
    resume() {},
    cancel() {
      synth.cancels++;
      synth.speaking = false;
    },
    speak(u) {
      said.push(u.text);
      synth.speaking = true;
      behave(u, synth);
    },
  };
  class SpeechSynthesisUtterance {
    constructor(text) {
      this.text = text;
    }
  }
  return { said, synth, get: () => ({ speechSynthesis: synth, SpeechSynthesisUtterance, navigator: { language: 'en-US' } }) };
}
const ends = (u, synth) => setTimeout(() => {
  synth.speaking = false;
  u.onend?.();
}, 5);
const quick = { patience: 20, tick: 5 };

test('the device voice says one sentence after another', async () => {
  const { said, get } = fakeBrowser(ends);
  const v = createVoice({ storage: null, system: systemVoice(get, quick) });
  assert.equal(await v.choose('system'), true);
  assert.equal(await v.speak('Ra5 is good. Rad1 was better.'), true);
  assert.deepEqual(said, ['rook to A5 is good.', 'rook A to D1 was better.']);
  assert.equal(v.speaking, false);
});

test('new speech and stop() cut off the old', async () => {
  const { said, synth, get } = fakeBrowser((u, s) => u.text.startsWith('Short') && ends(u, s));
  const v = createVoice({ storage: null, system: systemVoice(get, quick) });
  await v.choose('system');
  const first = v.speak('Long one. Never reached.');
  await pause(5);
  assert.equal(v.speaking, true);
  const second = v.speak('Short.');
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.deepEqual(said, ['Long one.', 'Short.']);
  const third = v.speak('Long.');
  await pause(5);
  v.stop();
  assert.equal(v.speaking, false);
  assert.equal(await third, false);
  assert.equal(synth.cancels, 2);
});

test('a missing end event does not hang the device voice', async () => {
  const { get } = fakeBrowser((u, synth) => setTimeout(() => (synth.speaking = false), 30));
  const v = createVoice({ storage: null, system: systemVoice(get, quick) });
  await v.choose('system');
  assert.equal(await v.speak('Hello.'), true);
});

test('says so when the device has no usable voice', async () => {
  const { get } = fakeBrowser(ends, [{ name: 'Google US English', lang: 'en-US', localService: false }]);
  const v = createVoice({ storage: null, system: systemVoice(get, quick) });
  const seen = [];
  v.onState((s) => seen.push(s.status));
  assert.equal(await v.choose('system'), false);
  assert.deepEqual(seen, ['unavailable']);
  assert.equal(await v.speak('Hello.'), false);
});

/** Stands in for voice-worker.js. */
function fakeWorker({ fails = false, silent = false } = {}) {
  const w = { asked: [], dropped: 0, ended: false, post: (data) => w.onmessage({ data }) };
  w.postMessage = (data) => {
    if (data.load && !silent) {
      setTimeout(() => {
        w.post({ part: 0.5 });
        w.post(fails ? { failed: 'The natural voice could not be downloaded.' } : { ready: true });
      }, 5);
    }
    if (data.drop) w.dropped++;
    if (data.say) {
      w.asked.push(data.say);
      if (!data.say.startsWith('Slow')) setTimeout(() => w.post({ text: data.say, samples: new Float32Array(24), rate: 24_000 }), 5);
    }
  };
  w.terminate = () => (w.ended = true);
  return w;
}

class FakeAudio {
  static played = 0;
  static cut = 0;
  state = 'running';
  currentTime = 0;
  createBuffer = () => ({ copyToChannel() {} });
  createBufferSource() {
    const source = {
      connect() {},
      disconnect() {},
      stop: () => FakeAudio.cut++,
      start: () => {
        FakeAudio.played++;
        setTimeout(() => source.onended?.(), 20);
      },
    };
    return source;
  }
}

function setUp(worker = {}, options = {}) {
  FakeAudio.played = 0;
  FakeAudio.cut = 0;
  const workers = [];
  const browser = fakeBrowser(ends);
  const natural = naturalVoice({
    start: () => (workers.push(fakeWorker(worker)), workers.at(-1)), Audio: () => FakeAudio, ...options,
  });
  const store = new Map(Object.entries(options.saved ?? {}));
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const v = createVoice({ storage, natural, system: systemVoice(browser.get, quick) });
  const seen = [];
  v.onState(({ status, part }) => seen.push(part === null ? status : `${status} ${part}`));
  return { v, workers, seen, store, said: browser.said };
}

test('the natural voice loads when chosen, then speaks and remembers', async () => {
  const { v, workers, seen, store, said } = setUp();
  assert.equal(workers.length, 0);
  assert.equal(await v.choose('natural'), true);
  assert.deepEqual(seen, ['loading', 'loading 0.5', 'ready']);
  assert.equal(store.get('voice'), 'natural');
  assert.equal(await v.speak('One. Two.'), true);
  assert.equal(await v.speak('Two. One.'), true);
  assert.deepEqual(workers[0].asked, ['One.', 'Two.']);
  assert.equal(FakeAudio.played, 4);
  assert.deepEqual(said, []);
});

test('stop() cuts the natural voice and drops what was waiting', async () => {
  const { v, workers, said } = setUp();
  await v.choose('natural');
  const talk = v.speak('One. Slow two.');
  await pause(12);
  assert.equal(FakeAudio.played, 1);
  v.stop();
  assert.equal(FakeAudio.cut, 1);
  assert.equal(await talk, false);
  assert.equal(workers[0].dropped, 1);
  assert.deepEqual(said, []);
});

test('a remembered natural voice waits for the first speech, and the device voice fills in', async () => {
  const { v, workers, said } = setUp({}, { saved: { voice: 'natural' } });
  assert.equal(v.kind, 'natural');
  await pause(10);
  assert.equal(workers.length, 0);
  assert.equal(await v.speak('One.'), true);
  assert.deepEqual(said, ['One.']);
  assert.equal(workers.length, 1);
  await pause(10);
  assert.equal(await v.speak('Two.'), true);
  assert.deepEqual(said, ['One.']);
  assert.equal(workers.length, 1);
});

test('falls back when the natural voice cannot be downloaded, and can try again', async () => {
  const { v, workers, seen, said } = setUp({ fails: true });
  assert.equal(await v.choose('natural'), false);
  assert.equal(seen.at(-1), 'failed');
  assert.match(v.state.message, /could not be downloaded. Using the device voice/);
  assert.equal(await v.speak('One.'), true);
  assert.equal(await v.speak('Two.'), true);
  assert.deepEqual(said, ['One.', 'Two.']);
  assert.equal(workers.length, 1);
  await v.choose('natural');
  assert.equal(workers.length, 2);
});

test('gives up on a worker that says nothing', async () => {
  const { v, workers } = setUp({ silent: true }, { silence: 20 });
  assert.equal(await v.choose('natural'), false);
  assert.equal(workers[0].ended, true);
});

test('a stuck sentence is handed to the device voice', async () => {
  const { v, workers, said } = setUp({}, { slow: 20 });
  await v.choose('natural');
  assert.equal(await v.speak('Slow.'), true);
  assert.deepEqual(said, ['Slow.']);
  assert.equal(workers[0].ended, true);
});

test('changing your mind while it loads leaves no trace', async () => {
  const { v, workers, seen } = setUp();
  const loading = v.choose('natural');
  assert.equal(await v.choose('off'), true);
  assert.equal(await loading, false);
  await pause(10);
  assert.equal(workers[0].ended, true);
  assert.deepEqual(seen, ['loading', 'ready']);
  assert.equal(v.kind, 'off');
});

test('works when nothing can be remembered', async () => {
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  const { get } = fakeBrowser(ends);
  const v = createVoice({ storage: blocked, system: systemVoice(get, quick) });
  assert.equal(v.kind, 'off');
  assert.equal(await v.choose('system'), true);
  assert.equal(await v.choose('nonsense'), true);
  assert.equal(v.kind, 'off');
});
