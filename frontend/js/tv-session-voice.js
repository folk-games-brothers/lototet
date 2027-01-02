/* Grouped lobby greetings for simulated arrivals; draws use the shared BotSing sequence. */
function createGreetingQueue(play, waitMs = 1000) {
  const seen = new Set();
  const pending = [];
  let arrivals = [];
  let timer;
  let current;
  let paused = true;
  let closed = false;

  function drain() {
    if (closed || paused || current || !pending.length) return;
    const job = { batch: pending.shift() };
    current = job;
    Promise.resolve().then(() => {
      if (current === job) return play(job.batch);
    }).catch(() => {}).finally(() => {
      if (current !== job) return;
      current = null;
      drain();
    });
  }

  function pause() {
    paused = true;
    if (current) {
      pending.unshift(current.batch);
      current = null;
    }
  }

  return {
    enqueue(player, name) {
      if (closed || !Number.isInteger(player) || player < 1 || player > 50 || seen.has(player)) return;
      seen.add(player);
      arrivals.push({ player, name });
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        pending.push(arrivals);
        arrivals = [];
        drain();
      }, waitMs);
    },
    pause,
    resume() {
      paused = false;
      drain();
    },
    close() {
      closed = true;
      pause();
      clearTimeout(timer);
      timer = undefined;
      pending.length = 0;
      arrivals = [];
    },
  };
}

if (typeof module === 'object') module.exports = { createGreetingQueue };

function startTvSessionVoice({ run, socket, playAudioUrl, stopBotAudio }) {
  window.LotoMascot?.setExternalVoiceMode?.();
  const audio = new Audio();
  const channel = {};
  let armed = false;
  let finished = false;
  let playStarted = false;
  function stopPlaying() { stopBotAudio('interrupted', channel); }

  const greetings = createGreetingQueue(async batch => {
    const players = batch.map(p => p.player);
    const params = new URLSearchParams({ run, players: players.join(',') });
    const caption = batch.length <= 3 ? `Chào ${batch.map(p => p.name).join(', ')}!` : `Chào ${batch.length} bạn!`;
    let started = false;
    const result = await playAudioUrl(`/api/session-voice/greeting?${params}`, {
      audio, channel,
      volume: 0.85,
      caption, timeoutMs: 18000,
      onPlaying() {
        if (!started) socket.emit('sandbox:greeting', { phase: 'playing', players });
        started = true;
      },
    });
    if (result === 'ended' && started) socket.emit('sandbox:greeting', { phase: 'ended', players });
    if (result === 'blocked') {
      armed = false;
      greetings.pause();
    }
  });

  function openAudio() {
    if (armed || finished || playStarted) return;
    armed = true;
    window.LotoAudio?.unlock?.();
    greetings.resume();
  }
  document.addEventListener('click', openAudio, { capture: true });

  const feed = new EventSource('/api/events');
  let thisSession = false;
  feed.onmessage = ({ data }) => {
    const event = JSON.parse(data);
    if (event.stage === 'starting') thisSession = event.id === run;
    if (!thisSession) { feed.close(); return; }
    if (event.stage === 'joined' && !playStarted) greetings.enqueue(event.player, event.name);
    if (event.stage === 'done') {
      finished = true;
      feed.close();
      greetings.close();
      stopPlaying();
      document.removeEventListener('click', openAudio, true);
    }
  };
  for (const event of ['draw:rolling', 'draw:cancel', 'game:reset', 'disconnect']) {
    socket.on(event, () => {
      playStarted = true;
      greetings.close();
      stopPlaying();
    });
  }
}
