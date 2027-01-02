const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setImmediate: nextTurn } = require('node:timers/promises');

const source = fs.readFileSync(path.join(__dirname, '../../frontend/js/mascot.js'), 'utf8');

function fixture(fetchAudio = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) })) {
  function element() {
    const classes = new Set();
    return {
      hidden: false,
      textContent: '',
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name),
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
      },
    };
  }
  const elements = { tvMascot: element(), mascotBubble: element(), mascotText: element() };
  const audio = [];
  const context = {
    state: 'running',
    destination: {},
    decodeAudioData: async () => ({}),
    createGain: () => ({ gain: {}, connect() {} }),
    createBufferSource() {
      const speech = { connect() {}, start() {}, stop() {} };
      audio.push(speech);
      return speech;
    },
  };
  const window = {
    AbortController,
    document: { readyState: 'complete', getElementById: name => elements[name] },
    LotoAudio: { ensureContext: () => context },
    fetch: fetchAudio,
  };
  vm.runInNewContext(source, { window, setTimeout, clearTimeout, setInterval, clearInterval });
  return { mascot: window.LotoMascot, audio, ...elements };
}

test('ending a TV speech hides and empties the bubble even for old callers', () => {
  const { mascot, mascotBubble, mascotText, tvMascot } = fixture();
  mascot.showSpeech('Con số 25!');
  assert.equal(mascotBubble.hidden, false);
  mascot.endSpeech(false);
  assert.equal(mascotBubble.hidden, true);
  assert.equal(mascotBubble.classList.contains('show'), false);
  assert.equal(mascotText.textContent, '');
  assert.equal(tvMascot.classList.contains('is-speaking'), false);
});

test('native VieNeu clears the current bubble, not a newer prompt', async () => {
  const { mascot, mascotBubble, mascotText, audio } = fixture();
  mascot.enqueue('Chào An!', 2);
  await nextTurn();
  const staleFinish = audio[0].onended;
  mascot.onNumberRevealed(25);
  await nextTurn();
  staleFinish();
  assert.equal(mascotBubble.hidden, false);
  assert.match(mascotText.textContent, /25/);
  audio[1].onended();
  assert.equal(mascotBubble.hidden, true);
  assert.equal(mascotText.textContent, '');
});

test('native mascot stays silent visually while waiting for VieNeu', async () => {
  const wav = Promise.withResolvers();
  const { mascot, mascotBubble, tvMascot, audio } = fixture(() => wav.promise);
  mascot.enqueue('Chào An!', 2);
  await nextTurn();
  assert.equal(mascotBubble.hidden, true);
  assert.equal(tvMascot.classList.contains('is-speaking'), false);
  wav.resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) });
  await nextTurn();
  assert.equal(mascotBubble.hidden, false);
  audio[0].onended();
  assert.equal(mascotBubble.hidden, true);
});
