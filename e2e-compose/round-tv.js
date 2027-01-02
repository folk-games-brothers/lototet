const { expect } = require('@playwright/test');

const rootClip = name => `/voice-data/loto-voice-${name}.mp3`;
const maygira = rootClip('maygira');
const opening = [rootClip('hatnoitiep-0'), rootClip('hatnoitiep-1'), maygira];
const milestones = [rootClip('hatnoitiep-2'), rootClip('hatnoitiep-3')];

async function observeTvMedia(tv) {
  await tv.addInitScript(() => {
    window.composeRound = { media: [], events: [] };
    const originalPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.src) {
        const source = new URL(this.src, location.href);
        if (source.origin === location.origin &&
            (source.pathname.startsWith('/voice-data/') || source.pathname === '/api/tts')) {
          const clip = { path: source.pathname };
          if (clip.path === '/api/tts') clip.url = source.href;
          window.composeRound.media.push(clip);
          this.addEventListener('playing', event => {
            clip.startedAt = performance.now();
            const bubble = document.querySelector('#mascotBubble');
            const caption = document.querySelector('#mascotText').textContent;
            clip.caption = bubble && !bubble.hidden ? caption : '';
            clip.speaksRequest = clip.caption === source.searchParams.get('text');
            clip.lastBall = document.querySelector('#tvLastBall').textContent;
            if (source.pathname.match(/^\/voice-data\/loto-\d+\//i)) {
              const { count, engineTime, hasHiddenLanding } = Physics.snapshot();
              clip.physics = { count, engineTime, hasHiddenLanding };
            }
            clip.duration = this.duration;
            clip.nativePlaying = event.isTrusted;
          }, { once: true });
          this.addEventListener('ended', event => {
            clip.endedAt = performance.now();
            clip.nativeEnded = event.isTrusted;
          }, { once: true });
        }
      }
      return Reflect.apply(originalPlay, this, args);
    };
  });
}

async function observeTvSocket(tv) {
  // Subscribe to the real TV client's Socket.IO traffic without sending anything.
  await tv.exposeFunction('composeLogDrawCount', count => {
    if (Number.isInteger(count) && count >= 1 && count <= 90) {
      console.log(`🎱 [PROGRESS] App: ${count} draws published`);
    }
  });
  await tv.evaluate(() => {
    const incoming = new Set([
      'auto:state', 'auto:stopped', 'botSing:pre-roll', 'draw:rolling', 'draw:error',
      'draw:result', 'game:finished',
    ]);
    const outgoing = new Set([
      'draw:physics-result', 'draw:landed', 'botSing:continuation-start', 'botSing:continuation-done',
    ]);
    function record(name, payload) {
      window.composeRound.events.push({ name, payload, at: performance.now() });
    }
    socket.onAny((name, payload) => {
      if (incoming.has(name)) record(name, payload);
      const count = payload?.drawn?.length;
      if (name === 'draw:result' && (count === 1 || count % 5 === 0)) {
        void window.composeLogDrawCount(count).catch(() => {});
      }
    });
    socket.onAnyOutgoing((name, payload) => {
      if (outgoing.has(name)) record(name, payload);
    });
    socket.on('disconnect', () => record('disconnect'));
  });
}

async function awaitRound(tv, timeout) {
  await tv.waitForFunction(() => window.composeRound.events.some(({ name, payload }) =>
    name === 'draw:rolling' || name === 'draw:error' || name === 'disconnect'),
  undefined, { timeout: 25_000, polling: 100 });
  await tv.waitForFunction(() => {
    const { events, media } = window.composeRound;
    const failed = events.some(({ name, payload }) =>
      name === 'draw:error' || name === 'disconnect' ||
      (name === 'auto:stopped' && (payload.exhausted || payload.cancelled)));
    const finished = events.find(({ name }) => name === 'game:finished');
    const finalRoll = events.findLast(({ name }) => name === 'draw:rolling');
    // Reveal and settlement can occur before the last recording ends.
    return failed || (finished && media.some(clip =>
      clip.path === finalRoll?.payload.botSing?.numberUrl && clip.nativeEnded));
  }, undefined, { timeout, polling: 250 });
  const observed = await tv.evaluate(() => window.composeRound);
  const failure = observed.events.find(({ name, payload }) =>
    name === 'draw:error' || name === 'disconnect' ||
    (name === 'auto:stopped' && (payload.exhausted || payload.cancelled)));
  if (failure) throw new Error(`Automatic TV round failed: ${failure.payload?.message || failure.name}`);
  return observed;
}

function verifyPlayback(clip, caption) {
  expect(clip.nativePlaying && clip.nativeEnded, `native playback of ${clip.path}`).toBe(true);
  expect(clip.duration, `decoded duration of ${clip.path}`).toBeGreaterThan(0);
  expect(clip.endedAt).toBeGreaterThan(clip.startedAt);
  // Allow media event dispatch/startup jitter without accepting instant playback.
  expect(clip.endedAt - clip.startedAt).toBeGreaterThanOrEqual(clip.duration * 500);
  expect(clip.caption).toBe(caption);
}

function verifyTvRound({ events, media }, voicePool, gameId, rollMs) {
  const named = name => events.filter(event => event.name === name);
  const rolls = named('draw:rolling');
  const results = named('draw:result');
  const physics = named('draw:physics-result');
  const lands = named('draw:landed');
  const preRolls = named('botSing:pre-roll');
  const starts = named('botSing:continuation-start');
  const completions = named('botSing:continuation-done');
  const clips = media.filter(clip => clip.path.startsWith('/voice-data/'));
  expect(rolls.length).toBeGreaterThanOrEqual(5);
  [results, physics, lands].forEach(sequence => expect(sequence).toHaveLength(rolls.length));
  [preRolls, starts, completions].forEach(sequence => expect(sequence).toHaveLength(rolls.length - 1));
  expect(named('auto:state').map(event => event.payload.running)).toEqual([true, false]);
  expect(named('auto:stopped')).toHaveLength(1);
  expect(named('auto:stopped')[0].payload.maxWinnersReached).toBe(true);
  expect(named('game:finished')).toHaveLength(1);
  const finished = named('game:finished')[0].payload;
  const drawn = [];
  const expectedClips = [];
  let lastEngineTime = 0;

  function appendClips(paths, caption) {
    for (const path of paths) {
      const clip = clips[expectedClips.length];
      expect(clip?.path, `TV voice clip ${expectedClips.length + 1}`).toBe(path);
      verifyPlayback(clip, caption);
      if (expectedClips.length) expect(clip.startedAt).toBeGreaterThanOrEqual(expectedClips.at(-1).endedAt);
      expectedClips.push(clip);
    }
  }

  for (const [index, roll] of rolls.entries()) {
    const { botSing, drawn: priorDraws, mode, duration, min, max } = roll.payload;
    expect({ mode, duration, min, max, gameId: roll.payload.gameId }).toEqual({
      mode: 'physics', duration: rollMs, min: 1, max: 90, gameId,
    });
    expect(priorDraws).toEqual(drawn);
    const plan = botSing;
    expect(plan).toMatchObject({ enabled: true, autoHandoff: true, revealBeforeEndSec: 3 });
    const number = plan.number;
    expect(drawn).not.toContain(number);
    expect(voicePool.byNumber[number]).toContain(plan.numberUrl);
    expect(plan.openingPlaylist).toEqual(index === 0 ? opening : []);
    appendClips(plan.openingPlaylist, '🎶 Lô tô... lô tô...');
    appendClips([plan.numberUrl], '🎶 Đang hát số...');
    const numberClip = expectedClips.at(-1);
    // The tray's masked ball is already present when its recording starts.
    expect(numberClip.lastBall).toBe('?');
    expect(numberClip.physics).toMatchObject({ count: 90 - index - 1, hasHiddenLanding: true });
    expect(numberClip.physics.engineTime).toBeGreaterThan(lastEngineTime);
    lastEngineTime = numberClip.physics.engineTime;
    expect(numberClip.startedAt).toBeGreaterThanOrEqual(roll.at);
    expect(physics[index].payload).toEqual({ gameId, number });
    expect(lands[index].payload).toEqual({ gameId, number });
    expect(physics[index].at).toBeGreaterThan(numberClip.startedAt);
    expect(physics[index].at).toBeLessThan(numberClip.endedAt);
    expect(lands[index].at).toBeGreaterThanOrEqual(physics[index].at);
    expect(results[index].at).toBeGreaterThanOrEqual(lands[index].at);
    drawn.push(number);
    expect(results[index].payload).toEqual({ number, drawn: drawn.slice() });

    if (index === rolls.length - 1) continue;
    const playlist = plan.continuationPlaylist;
    if ((index + 1) % 4 === 0) {
      expect(playlist).toHaveLength(1);
      expect(milestones).toContain(playlist[0]);
    } else {
      expect(playlist.length).toBeGreaterThanOrEqual(1);
      expect(playlist.length).toBeLessThanOrEqual(3);
      expect(playlist.every(path => path === maygira)).toBe(true);
    }
    const firstContinuationClip = expectedClips.length;
    appendClips(playlist, '🎶 Hát nối tiếp...');
    expect(starts[index].payload).toEqual({ gameId, number });
    expect(completions[index].payload).toEqual({ gameId, number });
    expect(starts[index].at).toBeGreaterThanOrEqual(numberClip.endedAt);
    expect(preRolls[index].payload).toEqual({
      gameId, min, max, number: rolls[index + 1].payload.botSing.number,
    });
    expect(preRolls[index].at).toBeGreaterThanOrEqual(starts[index].at);
    expect(preRolls[index].at).toBeGreaterThanOrEqual(clips[firstContinuationClip].startedAt - 100);
    expect(preRolls[index].at).toBeLessThan(expectedClips.at(-1).endedAt);
    expect(rolls[index + 1].at).toBeGreaterThanOrEqual(completions[index].at);
  }

  expect(clips).toHaveLength(expectedClips.length);
  expect(finished.drawn).toEqual(drawn);
  return { drawn, finished, openingClipsPlayed: opening.length, numberedClipsPlayed: rolls.length,
    continuationClipsPlayed: clips.length - opening.length - rolls.length };
}

module.exports = { awaitRound, milestones, observeTvMedia, observeTvSocket, opening, verifyTvRound };
