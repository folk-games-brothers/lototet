// Optional real-browser integration check: node backend/test/sandbox-browser.js
const { chromium } = require('playwright');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createConsole } = require('./ui-server');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { verifyComposeGreetings, verifyComposeRound, writeComposeSummary } = require('./compose-console-assertions');

const compose = process.env.LOTO_COMPOSE_E2E === '1';
const verifyCluster = process.argv.includes('--verify-cluster');
const composeToken = compose ? process.env.LOTO_E2E_CONSOLE_TOKEN : undefined;

async function logComposeProgress(report, signal) {
  let cursor = 0;
  let draws = 0;
  const progress = event => {
    if (event.stage === 'tv-ready') return '✅ [PASS] Console: session TV registered';
    if (event.stage === 'greeting-overlap-start') return '▶️ [RUN] Console: real VieNeu greetings for arrivals 2 → 3';
    if (event.stage === 'greeting-overlap-verified') return '✅ [PASS] Console: both arrival groups played in order without overlap';
    if (event.stage === 'verified') return `✅ [PASS] Console: SQLite confirms ${event.tickets} locked tickets`;
    if (event.stage === 'landed' && (++draws === 1 || draws % 5 === 0)) {
      return `🎱 [PROGRESS] Console: ${draws} physical landings`;
    }
    if (event.stage === 'settled') return `✅ [PASS] Console: SQLite settlement and payout verified (${event.draws} draws)`;
    return null;
  };
  while (!signal.aborted) {
    const events = await report().catch(() => null);
    if (Array.isArray(events)) {
      for (; cursor < events.length; cursor++) {
        const line = progress(events[cursor]);
        if (line) console.log(line);
      }
      if (events.at(-1)?.stage === 'done') return;
    }
    await delay(3000, undefined, { signal }).catch(() => {});
  }
}

async function check(summary) {
  let password, server, origin;
  if (compose) {
    if (verifyCluster || process.env.FULL_ROUND || ['BATCH_CHECK', 'VOICE_CHECK_FALLBACK',
      'VOICE_CHECK_MILESTONE'].some(name => process.env[name] === '1')) {
      throw new Error('Use Compose E2E without legacy browser check flags');
    }
    if (!composeToken?.trim()) throw new Error('LOTO_E2E_CONSOLE_TOKEN is required for Compose E2E');
    password = composeToken;
    origin = 'http://test-console:3002';
  } else if (verifyCluster) {
    const binding = execFileSync('docker', ['port', 'k3d-loto-verify-serverlb', '31002/tcp']).toString().trim();
    const node = execFileSync('kubectl', ['--context', 'k3d-loto-verify', 'get', 'nodes', '-o', 'name']).toString().trim();
    if (binding !== '127.0.0.1:3002' || node !== 'node/k3d-loto-verify-server-0') throw new Error('Not the isolated Console');
    origin = `http://${binding}`;
    const encoded = execFileSync('kubectl', ['--context', 'k3d-loto-verify', '-n', 'loto',
      'get', 'secret', 'console-auth', '-o', 'jsonpath={.data.token}']);
    password = Buffer.from(encoded.toString(), 'base64').toString();
  } else {
    password = randomBytes(32).toString('hex');
    server = createConsole(password);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  let browser;
  try {
    const checkBatches = process.env.BATCH_CHECK === '1';
    const checkVoice = compose || process.env.VOICE_CHECK === '1';
    const breakNumberMedia = process.env.VOICE_CHECK_FALLBACK === '1';
    const checkMilestone = process.env.VOICE_CHECK_MILESTONE === '1';
    if (checkVoice && (checkBatches || process.env.FULL_ROUND)) throw new Error('Use one browser check at a time');
    if (breakNumberMedia && (!checkVoice || !server)) throw new Error('The fallback fixture requires a local Voice run');
    if (checkMilestone && (!checkVoice || !server || breakNumberMedia)) throw new Error('The milestone fixture requires a local Voice run');
    browser = await chromium.launch(compose ? {} : { channel: process.env.CHROME_CHANNEL || 'chrome' });
    const context = await browser.newContext({ httpCredentials: { username: 'console', password, origin } });
    if (checkVoice) {
      await context.addInitScript(compose => {
        window.__sandboxVoice = [];
        window.__sandboxMedia = [];
        const original = HTMLMediaElement.prototype.play;
        const sources = new WeakMap();
        const speech = () => ({
          caption: document.querySelector('#mascotText')?.textContent,
          bubbleHidden: document.querySelector('#mascotBubble')?.hidden,
          mouthSpeaking: document.querySelector('#tvMascot')?.classList.contains('is-speaking'),
        });
        const observeEnd = ({ target }) => {
          const source = sources.get(target);
          if (source) window.__sandboxMedia.push({ stage: 'ended', ...source, ...speech(), at: Date.now() });
        };
        const observe = event => {
          if (!event.target.currentSrc) return;
          const url = new URL(event.target.currentSrc);
          if (!url.pathname.startsWith('/voice-data/') && !url.pathname.startsWith('/api/')) return;
          window.__sandboxVoice.push({
            ...sources.get(event.target), path: url.pathname, text: url.searchParams.get('text'), ...speech(), at: Date.now(),
            lastBall: document.querySelector('#tvLastBall')?.textContent,
            hiddenLanding: typeof Physics !== 'undefined' && Physics.snapshot().hasHiddenLanding,
          });
        };
        HTMLMediaElement.prototype.play = function (...args) {
          if (this instanceof HTMLAudioElement && this.src) {
            const url = new URL(this.src);
            const source = {
              path: url.pathname, text: url.searchParams.get('text'),
              run: url.searchParams.get('run'), players: url.searchParams.get('players'),
              drawNumber: compose && typeof BotSing !== 'undefined' ? BotSing.planned?.number : undefined,
            };
            sources.set(this, source);
            window.__sandboxMedia.push({ stage: 'play', ...source, ...speech(), at: Date.now() });
            if (compose && source.path === '/api/session-voice/greeting') {
              // The app reuses one Audio element. Observe native events in the same
              // callback as the app, before finishing this clip can queue a new play.
              this.removeEventListener('playing', observe);
              this.removeEventListener('ended', observeEnd);
              const onPlaying = this.onplaying;
              const onEnded = this.onended;
              let observedPlaying = false;
              this.onplaying = function (event) {
                try {
                  return onPlaying?.call(this, event);
                } finally {
                  if (event.isTrusted && !observedPlaying) {
                    observedPlaying = true;
                    window.__sandboxVoice.push({ ...source, ...speech(), at: Date.now() });
                  }
                }
              };
              this.onended = function (event) {
                try {
                  return onEnded?.call(this, event);
                } finally {
                  if (event.isTrusted) {
                    window.__sandboxMedia.push({ stage: 'ended', ...source, ...speech(), at: Date.now() });
                  }
                }
              };
              return original.apply(this, args);
            }
            // The greeting Audio element is reused. Keep observations after the
            // app's handlers, which set and clear the mascot for each greeting.
            this.removeEventListener('playing', observe);
            this.removeEventListener('ended', observeEnd);
            this.addEventListener('playing', observe);
            this.addEventListener('ended', observeEnd);
          }
          return original.apply(this, args);
        };
      }, compose);
    }
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    if (breakNumberMedia) {
      await context.route(/\/voice-data\/loto-\d{1,2}\//, route => {
        if (!route.request().url().startsWith(origin + '/')) return route.abort();
        return route.fulfill({ status: 404 });
      });
    }
    let greetingRequested, releaseGreeting;
    if (checkVoice && !compose) {
      const requested = Promise.withResolvers();
      const release = Promise.withResolvers();
      greetingRequested = requested.promise;
      releaseGreeting = release.resolve;
      let firstGreeting = true;
      await context.route('**/api/session-voice/greeting?*', async route => {
        if (firstGreeting) {
          firstGreeting = false;
          requested.resolve();
          await release.promise;
        }
        await route.continue();
      });
    }
    const page = await context.newPage();
    const apiOptions = compose ? { maxRedirects: 0, timeout: 10000 } : {};
    if (compose) {
      const status = await context.request.get(`${origin}/api/status`, apiOptions);
      assert.equal(status.status(), 200, 'Compose Console status must be accessible with the supplied token');
      const { active, voiceAvailable } = await status.json();
      assert.equal(active, false, 'Compose Console must be idle');
      assert.equal(voiceAvailable, true, 'Compose Console must have Voice configured');
    }
    await page.goto(origin + '/test-console.html');
    const started = await context.request.post(`${origin}/api/run`, {
      ...apiOptions,
      data: {
        mode: checkVoice ? 'realtime-voice' : 'realtime',
        players: compose || process.env.FULL_ROUND || checkBatches ? 20 : (checkVoice ? 5 : 4),
      },
      timeout: 10000,
    });
    if (started.status() !== 202) throw new Error('Console did not accept a new run');
    const { id } = await started.json();
    if (compose) {
      assert.ok(typeof id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id),
        'Compose Console must return a run UUID');
      summary.runId = id;
    }
    async function report() {
      const response = await context.request.get(`${origin}/api/report?run=${id}`, apiOptions);
      try {
        assert.equal(response.status(), 200, 'the report must belong to the launched run');
        return await response.json();
      } finally {
        await response.dispose();
      }
    }
    async function waitOwnRun(target, timeout) {
      await page.waitForFunction(({ id, target }) => {
        const status = document.querySelector('#status');
        if (status.dataset.run !== id) {
          // The latest replay can still be on the previous run while our POST is completing.
          if (target === 'waiting-tv') return false;
          throw new Error('Console switched to a different run');
        }
        const stage = status.dataset.stage;
        if (target === 'greeting-overlap-verified' &&
            document.querySelector('#log').textContent.includes('"stage":"greeting-overlap-verified"')) return true;
        if (stage === 'done') {
          if (target === 'done') return true;
          throw new Error(`Console run ${id} ended before ${target}: ${status.textContent}`);
        }
        if (/^draw-\d+$/.test(target)) return document.querySelector('#log').textContent.includes(`"draw":${target.slice(5)},`);
        if (target === 'two-landings') return document.querySelector('#log').textContent.split('\n')
          .filter(line => line.includes('  landed  ')).length >= 2;
        return stage === target;
      }, { id, target }, { timeout });
    }
    async function stopOwnRun() {
      const response = await context.request.post(`${origin}/api/stop`, { data: { run: id } });
      assert.equal(response.status(), 204, 'stop must target only the launched run');
      await waitOwnRun('done', 10000);
      assert.equal(await page.locator('#status').textContent(), 'cancelled');
    }
    await waitOwnRun('waiting-tv', 15000);
    const tvHtml = (verifyCluster || compose) && context.waitForEvent('response', {
      predicate: response => response.url() === `${origin}/tv.html?run=${id}` && response.ok(),
      timeout: 15000,
    });
    const opened = context.waitForEvent('page');
    await page.locator(`#tv[href="/tv.html?run=${id}"]`).click();
    const tv = await opened;
    tv.on('pageerror', error => console.error(error.name));
    if (verifyCluster || compose) {
      if (verifyCluster) {
        assert.equal(execFileSync('docker', ['port', 'k3d-loto-verify-serverlb', '31000/tcp']).toString().trim(),
          '127.0.0.1:3000');
      }
      const mainOrigin = compose ? 'http://frontend:3000' : 'http://127.0.0.1:3000';
      for (const path of ['/tv.html', '/js/tv.js', '/js/mascot.js', '/js/tv-session-voice.js', '/css/tv.css']) {
        const sandbox = path === '/tv.html' ? await tvHtml : await context.request.get(origin + path, apiOptions);
        const main = await fetch(mainOrigin + path, {
          signal: AbortSignal.timeout(5000), redirect: compose ? 'error' : 'follow',
        });
        assert.ok(sandbox.ok() && main.ok, `TV asset unavailable: ${path}`);
        assert.ok((await sandbox.body()).equals(Buffer.from(await main.arrayBuffer())), `TV assets differ: ${path}`);
      }
    }
    if (checkVoice) {
      const greetingResponses = [];
      let greetingRequestFailures = 0;
      const isGreeting = url => url.origin === origin && url.pathname === '/api/session-voice/greeting';
      if (compose) tv.on('response', response => {
        const url = new URL(response.url());
        if (!isGreeting(url)) return;
        greetingResponses.push({
          run: url.searchParams.get('run'), players: url.searchParams.get('players'),
          status: response.status(), type: response.headers()['content-type'],
        });
      });
      if (compose) tv.on('requestfailed', request => {
        if (isGreeting(new URL(request.url()))) greetingRequestFailures++;
      });
      await tv.waitForFunction(() => typeof startTvSessionVoice === 'function' && typeof playAudioUrl === 'function');
      await tv.evaluate(compose => {
        window.__sandboxReveals = [];
        window.__sandboxRolls = [];
        window.__sandboxPreRolls = [];
        const display = document.querySelector('#tvLastBall');
        socket.on('botSing:pre-roll', ({ number }) => window.__sandboxPreRolls.push({
          at: Date.now(), number, spinning: Physics.snapshot().isSpinning, digits: [display.textContent],
        }));
        new MutationObserver(() => {
          if (BotSing.preRoll && lastDrawScramble !== null) window.__sandboxPreRolls.at(-1)?.digits.push(display.textContent);
        }).observe(display, { childList: true, characterData: true, subtree: true });
        socket.on('draw:rolling', ({ botSing }) => window.__sandboxRolls.push({
          at: Date.now(), number: botSing?.number, track: window.LotoAnnouncer.drum.activeTrack,
        }));
        socket.on('draw:result', ({ number }) => window.__sandboxReveals.push({
          number, lastBall: document.querySelector('#tvLastBall')?.textContent,
          hiddenLanding: Physics.snapshot().hasHiddenLanding,
        }));
        if (compose) socket.on('game:limit-reached', ({ winnerCount, prizePerWinner }) => {
          window.__sandboxFinish = { winnerCount, prizePerWinner, lastBall: display.textContent };
        });
      }, compose);
      await tv.locator('.tv-top h1').click();
      assert.equal(await tv.evaluate(() => window.LotoAnnouncer.drum.activeTrack), 'waiting');
      if (compose) {
        const progressController = new AbortController();
        const progress = logComposeProgress(report, progressController.signal);
        try {
          console.log('▶️ [RUN] Console: verify browser WAV playback and mascot cleanup');
          await waitOwnRun('greeting-overlap-verified', 120000);
          const greetingEvidence = await tv.evaluate(() => ({
            playback: window.__sandboxVoice,
            mediaEvents: window.__sandboxMedia,
          }));
          verifyComposeGreetings({ id, greetingResponses, ...greetingEvidence });
          console.log('✅ [PASS] Console: real WAV playback and mascot cleanup confirmed');
          await waitOwnRun('done', 3600000);
          assert.equal(await page.locator('#status').textContent(), 'passed', 'Compose round must finish passed');
        } catch (error) {
          // Keep only the identifiers and status fields needed to debug the owned run.
          // Do not publish raw Console logs, text, URLs, credentials, or media.
          const history = await report().catch(() => []);
          const diagnostics = {
            reportAvailable: history.length > 0,
            stages: history.slice(-25).map(event => ({
              stage: event.stage,
              ...(Number.isInteger(event.draw) ? { draw: event.draw } : {}),
              ...(typeof event.reason === 'string' &&
                /^(?:Timeout )?[a-zA-Z][\w:-]{0,80}$/.test(event.reason) ? { reason: event.reason } : {}),
              ...(event.stage === 'voice-failed' ? {
                kind: event.kind, status: event.status, upstreamStatus: event.upstreamStatus, elapsedMs: event.elapsedMs,
              } : {}),
              ...(event.stage === 'done' ? { outcome: event.outcome } : {}),
            })),
            greetingHttp: greetingResponses.map(response => ({ status: response.status, wav: /^audio\/wav\b/i.test(response.type) })),
            greetingRequestFailures,
          };
          summary.diagnostics = diagnostics;
          console.error('❌ [FAIL] Console: greeting or full-round verification failed');
          console.error(`Compose Console run ${id} failed (report ${diagnostics.reportAvailable ? 'available' : 'unavailable'}):`);
          for (const { stage, ...detail } of diagnostics.stages) console.error(`  ${stage} ${JSON.stringify(detail)}`);
          console.error(`  Greeting HTTP: ${JSON.stringify(diagnostics.greetingHttp)}; network failures: ${greetingRequestFailures}`);
          throw error;
        } finally {
          progressController.abort();
          await progress;
        }
      } else {
        try {
          await Promise.race([greetingRequested, tv.waitForFunction(() => false, null, { timeout: 30000 })]);
          assert.equal(await tv.locator('#mascotBubble.show').count(), 0, 'no bubble before VieNeu audio');
          assert.equal(await tv.locator('#tvMascot.is-speaking').count(), 0, 'mouth stays idle before VieNeu audio');
        } finally {
          releaseGreeting();
        }
        await tv.waitForFunction(() => window.__sandboxVoice.some(e => e.path === '/api/session-voice/greeting'),
          null, { timeout: 45000 });
        await tv.locator('#mascotBubble.show').waitFor({ state: 'visible', timeout: 5000 });
        await tv.locator('#mascotBubble[hidden]').waitFor({ state: 'attached', timeout: 15000 });
        assert.equal(await tv.locator('#mascotText').textContent(), '');
        assert.equal(await tv.locator('#tvMascot.is-speaking').count(), 0, 'mouth stops when greeting ends');
        await waitOwnRun(checkMilestone ? 'draw-5' : 'draw-2', 300000);
      }
      const { playback, mediaEvents, rolls, reveals, preRolls, finish } = await tv.evaluate(() => ({
        playback: window.__sandboxVoice,
        mediaEvents: window.__sandboxMedia,
        rolls: window.__sandboxRolls,
        reveals: window.__sandboxReveals,
        preRolls: window.__sandboxPreRolls,
        finish: window.__sandboxFinish,
      }));
      assert.ok(rolls.every(roll => roll.track === null));
      assert.ok(!mediaEvents.some(e => e.path.includes('beatloto_playing')));
      const events = await report();
      const verified = events.find(e => e.stage === 'verified');
      assert.equal(verified?.tickets, compose ? 50 : 11);
      assert.deepEqual(verified.playersByTicketCount, compose ? { 1: 5, 2: 5, 3: 5, 4: 5 } : { 1: 2, 2: 1, 3: 1, 4: 1 });
      const overlap = events.find(e => e.stage === 'greeting-overlap-verified');
      assert.deepEqual(overlap?.first, [1, 2]);
      assert.deepEqual(overlap?.second, [3, 4, 5]);
      const greetingEvents = events.filter(e => e.stage === 'greeting-playing' || e.stage === 'greeting-ended');
      const greetings = compose ? greetingEvents.slice(0, 4) : greetingEvents;
      assert.deepEqual(greetings.map(e => [e.stage, [...e.players].sort()]), [
        ['greeting-playing', [1, 2]], ['greeting-ended', [1, 2]],
        ['greeting-playing', [3, 4, 5]], ['greeting-ended', [3, 4, 5]],
      ]);
      for (const player of overlap.second) {
        const joinedAt = events.findIndex(e => e.stage === 'joined' && e.player === player);
        assert.ok(events.indexOf(greetings[0]) < joinedAt && joinedAt < events.indexOf(greetings[1]),
          `Load${player} must really join during the first greeting`);
      }
      if (compose) {
        console.log('▶️ [RUN] Console: verify opening playlist, hidden ball and first continuation');
      }
      const first = events.find(e => e.stage === 'rolling');
      const landed = events.find(e => e.stage === 'landed');
      assert.equal(landed.number, first.plannedNumber);
      const result = events.find(e => e.stage === 'result');
      assert.equal(result.number, first.plannedNumber);
      const intro = playback.filter(e => e.caption?.includes('Lô tô...'));
      const opening = intro.map(e => e.path);
      const maygira = '/voice-data/loto-voice-maygira.mp3';
      assert.deepEqual(opening, [
        '/voice-data/loto-voice-hatnoitiep-0.mp3', '/voice-data/loto-voice-hatnoitiep-1.mp3', maygira,
      ]);
      const numberClip = playback.find(e => Number(e.path.match(/^\/voice-data\/loto-(\d+)\//)?.[1]) === first.plannedNumber);
      const numberAudio = breakNumberMedia ? playback.find(e => e.path === '/api/tts') : numberClip;
      assert.ok(numberAudio && intro.at(-1).at <= numberAudio.at && numberAudio.at < result.at,
        'intro and planned number audio must play before the result');
      assert.equal(numberAudio.lastBall, '?', 'the LED must still hide the number when the number audio starts');
      assert.equal(numberAudio.hiddenLanding, true, 'the hidden ball must already be in the tray');
      assert.deepEqual(reveals[0], {
        number: first.plannedNumber, lastBall: String(first.plannedNumber).padStart(2, '0'), hiddenLanding: false,
      });
      if (breakNumberMedia) {
        assert.equal(numberClip, undefined, 'broken media must use VieNeu fallback');
        assert.ok(playback.some(e => e.path === '/api/tts' && e.text !== 'Con số.'), 'VieNeu must speak the number');
      }
      assert.ok(playback.filter(e => e.path === '/api/session-voice/greeting').every(e => e.at <= intro[0].at));
      const continuation = playback.find(e => e.caption?.includes('Hát nối tiếp'));
      assert.equal(continuation?.path, maygira);
      const numberEnd = mediaEvents.find(e => e.stage === 'ended' && (breakNumberMedia
        ? e.path === '/api/tts' && e.text !== 'Con số.' : e.path === numberClip.path));
      const handoff = mediaEvents.find(e => e.stage === 'play' && e.path === continuation.path && e.at >= numberEnd?.at);
      assert.ok(numberEnd && handoff && handoff.at - numberEnd.at < 500, 'continuation requested immediately after the number audio');
      const next = events.find(e => e.stage === 'rolling' && e.draw === 2);
      const handoffPlays = playback.filter(e => e.caption?.includes('Hát nối tiếp') && e.at >= continuation.at && e.at < next.at);
      assert.ok(handoffPlays.length >= 1 && handoffPlays.length <= 3 && handoffPlays.every(e => e.path === maygira));
      const continuationEnd = mediaEvents.findLast(e => e.stage === 'ended' && e.path === maygira &&
        e.at > continuation.at && e.at <= next.at + 100);
      const preRoll = preRolls[0];
      assert.ok(preRoll?.spinning && preRoll.at >= continuation.at && preRoll.at < continuationEnd?.at,
        'the cage must already spin before the continuation ends');
      assert.equal(preRoll.number, next.plannedNumber, 'pre-roll must reserve the same ball that BotSing will sing');
      assert.ok(new Set(preRoll.digits.filter(digit => /^\d{2}$/.test(digit))).size >= 2,
        'the last-number display must keep changing during the continuation');
      const interval = next.at - continuationEnd?.at;
      assert.ok(interval >= -150 && interval < 3000, 'next number starts after the continuation with no nine-second delay');
      if (compose) console.log('✅ [PASS] Console: opening playlist, hidden ball and first continuation');
      if (checkMilestone) {
        const fourth = events.filter(e => e.stage === 'result')[3];
        const fifth = events.find(e => e.stage === 'rolling' && e.draw === 5);
        const clips = playback.filter(e => e.caption?.includes('Hát nối tiếp') && fourth.at < e.at && e.at < fifth.at);
        assert.equal(clips.length, 1);
        assert.match(clips[0].path, /^\/voice-data\/loto-voice-hatnoitiep-[23]\.mp3$/);
        console.log(`Fourth draw used only ${clips[0].path}.`);
      }
      if (compose) {
        console.log('▶️ [RUN] Console: verify all landings, continuation rules and ledger reconciliation');
        Object.assign(summary, verifyComposeRound({ id, events, playback, mediaEvents, rolls, reveals, preRolls, finish, maygira }));
        console.log(`✅ [PASS] Console: ${summary.players} players, ${summary.tickets} tickets, ` +
          `${summary.draws} draws, ${summary.paid} paid. Milestones: ${JSON.stringify(summary.milestones)}.`);
      } else {
        await stopOwnRun();
        const media = breakNumberMedia ? 'VieNeu fallback for' : 'the recording for';
        console.log(`BotSing verified overlapping 2→3 arrivals and ${media} loto-${first.plannedNumber}; the cage spun during the continuation and the next number started ${interval}ms after it ended.`);
      }
    } else if (process.env.FULL_ROUND) {
      await tv.mouse.click(10, 10);
      await waitOwnRun('done', 3600000);
      const events = await report();
      console.log('Console report:', events.filter(e => ['verified', 'settled', 'done', 'failed'].includes(e.stage)));
      if (await page.textContent('#status') !== 'passed' || !events.some(e => e.stage === 'settled' && e.tickets === 50)) throw new Error('Round failed');
    } else if (checkBatches) {
      await tv.mouse.click(10, 10);
      await waitOwnRun('two-landings', 300000);
      const events = await report();
      const batches = events.filter(e => e.stage === 'batch-ready');
      assert.deepEqual(batches.map(e => e.size), [1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
      assert.equal(batches.at(-1).ready, 20);
      const verified = events.find(e => e.stage === 'verified');
      assert.equal(verified.tickets, 50);
      assert.deepEqual(verified.playersByTicketCount, { 1: 5, 2: 5, 3: 5, 4: 5 });
      const started = events.filter(e => e.stage === 'batch-start');
      for (const [index, batch] of started.entries()) {
        const actions = events.slice(events.indexOf(batch) + 1, events.indexOf(batches[index]));
        assert.equal(actions.filter(e => e.stage === 'locked').length, batch.size);
        if (batch.size > 1) {
          assert.equal(actions.slice(0, actions.findIndex(e => e.stage === 'locked'))
            .filter(e => e.stage === 'joined').length, batch.size);
        }
      }
      const wait = events.find(e => e.draw === 2).sinceLandingMs;
      assert.ok(wait >= events.find(e => e.stage === 'waiting-tv').autoRollSeconds * 1000 - 100);
      await stopOwnRun();
      console.log('Verified 11 batches, 20 players, 50 locked tickets across counts 1–4, and two real TV physics draws.');
    } else {
      await tv.mouse.click(10, 10);
      await waitOwnRun('draw-2', 100000);
      const events = await report();
      const actions = events.filter(e => e.player).map(e => `${e.player}:${e.stage}`);
      const expected = [1, 2, 3, 4].flatMap(i => ['joined', 'funded', 'assigned', 'selected', 'locked'].map(stage => `${i}:${stage}`));
      if (actions.join() !== expected.join()) throw new Error('Player actions interleaved');
      for (const stage of ['assigned', 'selected', 'locked']) {
        assert.deepEqual(events.filter(e => e.stage === stage).map(e => e.ticketCount), [1, 2, 3, 4]);
      }
      const verified = events.find(e => e.stage === 'verified');
      assert.equal(verified.tickets, 10);
      assert.deepEqual(verified.playersByTicketCount, { 1: 1, 2: 1, 3: 1, 4: 1 });
      const interval = events.find(e => e.draw === 2).sinceLandingMs;
      if (interval < events.find(e => e.stage === 'waiting-tv').autoRollSeconds * 1000 - 100) {
        throw new Error('Auto restarted before the configured interval');
      }
      await tv.close();
      await waitOwnRun('done', 55000);
      assert.equal(await page.locator('#status').textContent(), 'failed');
      if (!(await page.textContent('#log')).includes('sandbox:lost')) throw new Error('Missing TV disconnect');
    }
  } finally {
    await server?.shutdown();
    await browser?.close();
  }
}

const summary = { outcome: 'failed' };
check(summary).catch(error => {
  summary.outcome = 'failed';
  let message = error.message;
  if (composeToken) {
    for (const secret of [composeToken, Buffer.from(`console:${composeToken}`).toString('base64')]) {
      message = message.replaceAll(secret, '[redacted]');
    }
  }
  console.error(compose ? `❌ [FAIL] Console: ${message}` : message);
  process.exitCode = 1;
}).finally(() => compose && writeComposeSummary(summary));
