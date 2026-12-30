import test from 'node:test';
import assert from 'node:assert/strict';
import { render, soundFor, sounds } from '../js/sound.js';

const KINDS = ['move', 'capture', 'castle', 'check', 'promote', 'end'];
const RATE = 48_000;
const rms = (a) => Math.sqrt(a.reduce((sum, x) => sum + x * x, 0) / a.length);
const top = (a) => a.reduce((most, x) => Math.max(most, Math.abs(x)), 0);

test('picks the sound from the move', () => {
  const cases = {
    e4: 'move', Nf3: 'move', exd5: 'capture', Qxf7: 'capture', 'O-O': 'castle', 'O-O-O': 'castle',
    'e8=Q': 'promote', 'dxe8=N': 'promote', 'Bb5+': 'check', 'Bxf7+': 'check', 'O-O+': 'check', 'e8=Q+': 'check',
    'Qxf7#': 'end', 'O-O-O#': 'end', 'dxe8=Q#': 'end',
  };
  for (const [san, kind] of Object.entries(cases)) assert.equal(soundFor({ san }), kind, san);
  assert.equal(soundFor({ san: 'exd6', captured: 'p' }), 'capture');
  assert.equal(soundFor({ san: 'dxe8=Q', captured: 'r', promotion: 'q' }), 'promote');
  for (const nothing of [null, undefined, {}]) assert.equal(soundFor(nothing), 'move');
});

test('every sound is clean at common sample rates', () => {
  for (const rate of [22_050, 44_100, RATE, 96_000]) {
    for (const kind of KINDS) {
      const s = render(kind, rate);
      const name = `${kind} at ${rate}`;
      assert.ok(s instanceof Float32Array && s.every(Number.isFinite), name);
      assert.ok(top(s) >= 0.5 && top(s) <= 0.8, `${name} peaks at ${top(s)}`);
      assert.ok(Math.abs(s[0]) < 0.01, `${name} starts at ${s[0]}`);
      assert.ok(top(s.slice(-Math.round(rate * 0.002))) < 0.002, `${name} ends in silence`);
      assert.ok(Math.abs(s.reduce((sum, x) => sum + x, 0) / s.length) < 0.001, `${name} has no offset`);
    }
  }
});

test('a move is short, and only the end of the game takes its time', () => {
  const seconds = (kind) => render(kind, RATE).length / RATE;
  assert.ok(seconds('move') <= 0.15);
  assert.ok(seconds('capture') <= 0.15);
  assert.ok(seconds('castle') <= 0.3);
  assert.ok(seconds('check') <= 0.4);
  assert.ok(seconds('promote') <= 0.6);
  assert.ok(seconds('end') <= 1.2);
});

test('sounds are about equally loud', () => {
  // The loudest 50 ms of each.
  const loudest = KINDS.map((kind) => {
    const s = render(kind, RATE);
    let most = 0;
    for (let i = 0; i + 2400 <= s.length; i += 240) most = Math.max(most, rms(s.subarray(i, i + 2400)));
    return most;
  });
  assert.ok(Math.max(...loudest) / Math.min(...loudest) < 2, loudest.join(' '));
});

test('the same kind is always the same, and no two kinds are alike', () => {
  const made = KINDS.map((kind) => render(kind, RATE));
  KINDS.forEach((kind, i) => assert.deepEqual(render(kind, RATE), made[i]));
  for (let a = 0; a < made.length; a++) {
    for (let b = a + 1; b < made.length; b++) {
      const n = Math.min(made[a].length, made[b].length);
      const gap = rms(made[a].slice(0, n).map((x, i) => x - made[b][i]));
      assert.ok(gap > 0.02, `${KINDS[a]} and ${KINDS[b]} differ by ${gap}`);
    }
  }
  assert.equal(render('toString', RATE), null);
  assert.equal(render(undefined, RATE), null);
});

test('does nothing, quietly, where there is no audio', () => {
  assert.equal(sounds.on, true);
  for (const kind of [...KINDS, 'nonsense', null, undefined]) sounds.play(kind);
  sounds.on = false;
  assert.equal(sounds.on, false);
  sounds.play('move');
  sounds.on = true;
  assert.equal(sounds.on, true);
});
