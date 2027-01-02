// Injected into Chromium by Playwright; no test-only hooks in the deployed TV.
function installComposeMediaObserver() {
  window.__sandboxVoice = [];
  window.__sandboxMedia = [];
  let clipId = 0;
  const originalPlay = HTMLMediaElement.prototype.play;
  const speech = () => ({
    caption: document.querySelector('#mascotText')?.textContent,
    bubbleHidden: document.querySelector('#mascotBubble')?.hidden,
    mouthSpeaking: document.querySelector('#tvMascot')?.classList.contains('is-speaking'),
  });

  HTMLMediaElement.prototype.play = function (...args) {
    if (!(this instanceof HTMLAudioElement) || !this.src ||
        typeof this.onplaying !== 'function' || typeof this.onended !== 'function') {
      return Reflect.apply(originalPlay, this, args);
    }
    const url = new URL(this.src);
    if (url.origin !== location.origin ||
        !(url.pathname.startsWith('/voice-data/') || ['/api/session-voice/greeting', '/api/tts'].includes(url.pathname))) {
      return Reflect.apply(originalPlay, this, args);
    }
    const source = {
      clipId: ++clipId, path: url.pathname, run: url.searchParams.get('run'), players: url.searchParams.get('players'),
      drawNumber: typeof BotSing !== 'undefined' ? BotSing.planned?.number : undefined,
    };
    const stamp = () => ({ at: Date.now(), ms: performance.now() });
    window.__sandboxMedia.push({ stage: 'play', ...source, ...speech(), ...stamp() });

    // Capture the native event inside the app's callback, before a promise
    // continuation can start the next clip or reuse the same Audio instance.
    const onPlaying = this.onplaying;
    const onEnded = this.onended;
    const onError = this.onerror;
    let recordedPlaying = false;
    this.onplaying = function (event) {
      const time = stamp();
      try {
        return onPlaying.call(this, event);
      } finally {
        if (event.isTrusted && !recordedPlaying) {
          recordedPlaying = true;
          window.__sandboxVoice.push({
            ...source, ...speech(), ...time,
            lastBall: document.querySelector('#tvLastBall')?.textContent,
            hiddenLanding: typeof Physics !== 'undefined' && Physics.snapshot().hasHiddenLanding,
          });
        }
      }
    };
    this.onended = function (event) {
      const time = stamp();
      try {
        return onEnded.call(this, event);
      } finally {
        if (event.isTrusted) window.__sandboxMedia.push({ stage: 'ended', ...source, ...speech(), ...time });
      }
    };
    if (typeof onError === 'function') {
      this.onerror = function (event) {
        const time = stamp();
        const code = this.error?.code;
        try {
          return onError.call(this, event);
        } finally {
          if (event.isTrusted) window.__sandboxMedia.push({ stage: 'error', ...source, code, ...time });
        }
      };
    }
    return Reflect.apply(originalPlay, this, args);
  };
}

module.exports = { installComposeMediaObserver };
