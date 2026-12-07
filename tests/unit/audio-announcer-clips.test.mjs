// Recorded announcer lines (a player's request, 2026-12-06): the count "One" … "Ten" and the fixed calls ("Down!",
// "Fight!", "Knockout!", "Round one!", …) play clips made with fal's text-to-speech (public/audio/announcer/*.mp3);
// every other line (names, results) and any clip not loaded yet still goes to speech synthesis, then the beeps.
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, assert } from '../harness.mjs';
import { AudioEngine, ANNOUNCER_CLIPS, announcerClipKey, AUDIO_TUNING, callLine, roundLine } from '../../src/audio/audio.js';
import { FakeContext, FakeBuffer, fakeTimers, fakeSpeech } from './audio-fakes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEYS = [...new Set(Object.values(ANNOUNCER_CLIPS))];

function engine({ loaded = KEYS } = {}) {
  const ctx = new FakeContext();
  const sp = fakeSpeech();
  const e = new AudioEngine({ context: ctx, timers: fakeTimers(), rng: 3, speech: sp.speech, autoWire: false });
  for (const k of loaded) e._clips.set(k, new FakeBuffer(1, 4000, ctx.sampleRate));
  return { e, ctx, sp };
}
const clipSources = (ctx) => ctx.sources.filter((s) => s.buffer instanceof FakeBuffer && s.kind === 'buffer');

test('announcer clips: every count word and fixed call has a clip, and every clip file is in public/', () => {
  for (let n = 1; n <= 10; n++) assert.equal(announcerClipKey(`${['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'][n - 1]}!`), `count-${n}`);
  for (const [line, key] of [[callLine('down'), 'down'], [callLine('fight'), 'fight'], [callLine('ko'), 'knockout'], [callLine('final-round'), 'final-round'],
    [callLine('decision'), 'decision'], [roundLine(1, 3), 'round-1'], [roundLine(2, 3), 'round-2'], [roundLine(3, 3), 'final-round']]) {
    assert.equal(announcerClipKey(line), key, line);
  }
  assert.equal(announcerClipKey('Ann versus Bo!'), null, 'names stay with speech synthesis');
  assert.equal(announcerClipKey('Technical knockout!'), null);
  for (const k of KEYS) {
    const f = join(ROOT, 'public', 'audio', 'announcer', `${k}.mp3`);
    assert(existsSync(f) && statSync(f).size > 1000, `${k}.mp3`);
  }
  assert.equal(AUDIO_TUNING.voice.clips, true);
});

test('announcer clips: a loaded clip plays on the voice bus instead of speech; an interrupting line stops the one before', () => {
  const { e, ctx, sp } = engine();
  assert.equal(e.say('Seven!', { interrupt: true, kind: 'count', n: 7 }), true);
  assert.equal(sp.spoken.length, 0, 'no speech synthesis for a recorded line');
  const [first] = clipSources(ctx);
  assert(first && first.startAt !== undefined, 'the clip started');
  assert(e.log.some((l) => l.kind === 'clip' && l.name === 'count-7'));
  assert.equal(e.say('Eight!', { interrupt: true, kind: 'count', n: 8 }), true);
  assert(first.stopAt !== undefined, 'the next number cuts the previous one off');
  assert.equal(clipSources(ctx).length, 2);
  // lines without a clip still speak
  assert.equal(e.say('Ann versus Bo!'), true);
  assert(sp.spoken.some((u) => u.text === 'Ann versus Bo!'));
});

test('announcer clips: not loaded (yet, or the files failed) → speech synthesis as before', () => {
  const { e, ctx, sp } = engine({ loaded: [] });
  assert.equal(e.say('Down!', { interrupt: true }), true);
  assert.equal(clipSources(ctx).length, 0);
  assert(sp.spoken.some((u) => u.text === 'Down!'));
});

test('announcer clips: in a page, every clip is fetched once from the game\'s own site and decoded', async () => {
  const had = { fetch: globalThis.fetch, document: Object.getOwnPropertyDescriptor(globalThis, 'document') };
  const urls = [];
  globalThis.fetch = async (u) => { urls.push(u); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; };
  globalThis.document = { baseURI: 'https://example.test/game/' };
  try {
    const ctx = new FakeContext();
    ctx.decodeAudioData = (data, ok) => { const b = new FakeBuffer(1, 100, ctx.sampleRate); ok(b); return Promise.resolve(b); };
    const e = new AudioEngine({ context: ctx, timers: fakeTimers(), rng: 3, speech: null, autoWire: false });
    void e;
    // (an OfflineAudioContext-like FakeContext has no startRendering, so it counts as a live page context)
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(urls.length, KEYS.length, 'one request per clip');
    assert(urls.every((u) => u.startsWith('https://example.test/game/audio/announcer/') && u.endsWith('.mp3')), urls[0]);
    assert.equal(e._clips.size, KEYS.length, 'all decoded');
  } finally {
    globalThis.fetch = had.fetch;
    if (had.document) Object.defineProperty(globalThis, 'document', had.document); else delete globalThis.document;
  }
});
