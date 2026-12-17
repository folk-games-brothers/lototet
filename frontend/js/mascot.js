/* ============================================================
   LÔ TÔ TẾT - Bot Con Dê Lửa "Đinh Mùi 2027"
   Nhân vật MC linh vật trên màn hình TV: biết cử động, hát hò vè và
   đọc thoại qua dịch vụ VieNeu với voice đã cấu hình.
   ============================================================ */
(function exposeMascot(root) {
  'use strict';

  const EMPTY_LINES = [
    'Buồn quá đi, chưa có người tham gia hết trơn...',
    'Dê lửa chờ nãy giờ mà chưa thấy ai vô chơi lô tô hết...',
    'Phòng còn trống trơn, ai vô chơi cùng dê lửa với!',
  ];
  const FEW_LINES = [
    'Ít người chơi quá, chán quá đi...',
    'Có mấy người à, rủ thêm bạn vô cho xôm tụ nào!',
    'Dê lửa hát mà phòng vắng hoe, buồn muốn khóc luôn.',
  ];
  const SING_LINES = [
    'Lô tô quay đều, con gì ra đây...',
    'Lắc đều lắc đều, chuẩn bị dò vé nào...',
    'Đinh Mùi rực lửa, con số may mắn sắp ra...',
    'Bà con ơi dò kỹ vé, Kinh lớn đang chờ...',
  ];
  const WELCOME = (name) => `Chào mừng ${name} vừa tham gia phòng nha!`;
  const NEAR = (name) => `Hồi hộp quá, ${name} đang đợi gần Kinh rồi kìa!`;
  const KINH = (name, code) => `Chúc mừng ${name} đã Kinh vé ${code}! Năm mới phát tài quá xuất sắc!`;
  const NUMBER = (n, styleVè) => styleVè
    ? `Chốt số ${n}! Lộc xuân phát tài, số đẹp quá chừng!`
    : `Chốt số ${n}!`;

  const PRIORITY = { HIGH: 1, MID: 2, LOW: 3 };

  const mascot = {
    root: null,
    bubble: null,
    textEl: null,
    img: null,
    state: 'normal',
    speechMood: 'normal',
    queue: [],
    current: null,
    currentAudio: null,
    currentAbort: null,
    isSpeaking: false,
    botEnabled: true,
    botSingMode: false,
    announcerStyle: 0,
    playerCount: 0,
    knownPlayers: new Set(),
    nearNotified: new Set(),
    kinhNotified: new Set(),
    emptyTimer: null,
    fewTimer: null,
    fallbackTimers: [],
  };

  const GOAT_IMAGES = {
    normal: '/assets/mascot/delua-1.gif',
    speaking: '/assets/mascot/delua-speaking.gif',
    sad: '/assets/mascot/delua-crying.gif',
  };
  function updateMascotImage() {
    if (!mascot.img) return;
    let src = GOAT_IMAGES.normal;
    if (mascot.isSpeaking) {
      src = (mascot.speechMood === 'sad') ? GOAT_IMAGES.sad : GOAT_IMAGES.speaking;
    }
    if (mascot.img.getAttribute('src') !== src) mascot.img.setAttribute('src', src);
  }

  function $(id) { return (root.document || document).getElementById(id); }

  function setState(state) {
    mascot.state = state;
    const rootEl = mascot.root;
    if (!rootEl) return;
    rootEl.classList.remove('state-sad', 'state-normal', 'state-singing', 'state-excited');
    rootEl.classList.add('state-' + state);
    updateMascotImage();
  }

  function setBubble(text) {
    if (mascot.textEl) mascot.textEl.textContent = text;
    if (mascot.bubble) mascot.bubble.classList.add('show');
  }

  function clearBubble() {
    if (mascot.bubble) mascot.bubble.classList.remove('show');
  }

  function lipSync(on) {
    mascot.isSpeaking = !!on;
    if (mascot.root) mascot.root.classList.toggle('is-speaking', !!on);
    updateMascotImage();
  }

  function speakNow(text, priority, onEnd, audioUrl) {
    mascot.isSpeaking = true;
    setBubble(text);
    lipSync(true);
    if (root.LotoAnnouncer && root.LotoAnnouncer.drum) root.LotoAnnouncer.drum.duck();
    const finish = () => {
      lipSync(false);
      mascot.isSpeaking = false;
      mascot.current = null;
      mascot.currentAudio = null;
      if (root.LotoAudio && typeof root.LotoAudio.setDuck === 'function') root.LotoAudio.setDuck(false);
      if (root.LotoAnnouncer && root.LotoAnnouncer.drum) root.LotoAnnouncer.drum.unduck();
      if (typeof onEnd === 'function') onEnd();
      processQueue();
    };
    // Tổng hợp động qua VieNeu service (ưu tiên), phát bằng Web Audio để tránh autoplay block.
    if (mascot.botEnabled && root.LotoAudio && typeof root.LotoAudio.ensureContext === 'function') {
      const ctx = root.LotoAudio.ensureContext();
      if (!ctx) {
        // fallback TTS
      } else {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') { try { ctx.resume(); } catch (e) {} }
        const controller = new root.AbortController();
        mascot.currentAbort = controller;
        if (root.LotoAudio && typeof root.LotoAudio.setDuck === 'function') root.LotoAudio.setDuck(true);
        if (root.LotoAnnouncer && root.LotoAnnouncer.drum) root.LotoAnnouncer.drum.duck();
        root.fetch('/api/tts?text=' + encodeURIComponent(text), { signal: controller.signal })
          .then((res) => {
            if (!res.ok) throw new Error('tts http ' + res.status);
            return res.arrayBuffer();
          })
          .then((buf) => {
            if (controller.signal.aborted) return;
            return ctx.decodeAudioData(buf);
          })
          .then((audioBuffer) => {
            if (!audioBuffer || controller.signal.aborted) return;
            const source = ctx.createBufferSource();
            source.buffer = audioBuffer;
            const gain = ctx.createGain();
            gain.gain.value = 1.8;
            source.connect(gain);
            const dest = (root.LotoAudio && root.LotoAudio.master) ? root.LotoAudio.master : ctx.destination;
            gain.connect(dest);
            mascot.currentAudio = source;
            source.onended = () => {
              mascot.currentAudio = null;
              mascot.currentAbort = null;
              if (root.LotoAudio && typeof root.LotoAudio.setDuck === 'function') root.LotoAudio.setDuck(false);
              finish();
            };
            source.start(0);
          })
          .catch((err) => {
            if (controller.signal.aborted) return;
            mascot.currentAbort = null;
            if (root.LotoAudio && typeof root.LotoAudio.setDuck === 'function') root.LotoAudio.setDuck(false);
            console.error('[VieNeu] Không phát được giọng đã cấu hình:', err);
            finish();
          });
        return;
      }
    }
    if (mascot.botEnabled) {
      console.error('[VieNeu] Không có audio context; bỏ qua đọc bằng giọng trình duyệt.');
      finish();
    } else {
      // Bot tắt: vẫn hiện chữ, thời lượng theo số ký tự.
      clearFallbacks();
      const ms = Math.max(900, text.length * 58);
      mascot.fallbackTimers.push(setTimeout(finish, ms));
    }
  }

  function processQueue() {
    if (mascot.isSpeaking || !mascot.queue.length) return;
    const item = mascot.queue.shift();
    speakNow(item.text, item.priority, item.onEnd, item.audioUrl);
  }

  function enqueue(text, priority, onEnd, audioUrl) {
    if (priority === PRIORITY.HIGH) {
      // Mức 1: ngắt ngay câu đang nói dở.
      if (mascot.currentAudio) {
        try { mascot.currentAudio.pause(); } catch (e) {}
        mascot.currentAudio = null;
      }
      if (mascot.currentAbort) {
        try { mascot.currentAbort.abort(); } catch (e) {}
        mascot.currentAbort = null;
      }
      mascot.queue = mascot.queue.filter((q) => q.priority !== PRIORITY.HIGH);
      speakNow(text, priority, onEnd, audioUrl);
      return;
    }
    mascot.queue.push({ text, priority, onEnd, audioUrl });
    mascot.queue.sort((a, b) => a.priority - b.priority);
    processQueue();
  }

  function idleSadLoop() {
    if (mascot.emptyTimer) clearInterval(mascot.emptyTimer);
    if (mascot.fewTimer) clearInterval(mascot.fewTimer);
    if (mascot.botSingMode) return; // bot hát lô tô mode tự quản lý lời thoại
    const lines = mascot.playerCount === 0 ? EMPTY_LINES : FEW_LINES;
    const isSadRange = mascot.playerCount === 0 || (mascot.playerCount >= 1 && mascot.playerCount <= 3);
    if (!isSadRange) return;
    setState('sad');
    const timer = setInterval(() => {
      if (mascot.botSingMode) return;
      if (mascot.isSpeaking || mascot.queue.length) return;
      if (mascot.playerCount === 0 || (mascot.playerCount >= 1 && mascot.playerCount <= 3)) {
        enqueue(lines[Math.floor(Math.random() * lines.length)], PRIORITY.LOW, null);
      }
    }, 25000);
    if (mascot.playerCount === 0) mascot.emptyTimer = timer;
    else mascot.fewTimer = timer;
  }

  function updatePlayerCount(count) {
    const prev = mascot.playerCount;
    mascot.playerCount = count;
    if (count === 0 || (count >= 1 && count <= 3)) {
      setState('sad');
      idleSadLoop();
    } else {
      if (mascot.emptyTimer) { clearInterval(mascot.emptyTimer); mascot.emptyTimer = null; }
      if (mascot.fewTimer) { clearInterval(mascot.fewTimer); mascot.fewTimer = null; }
      if (mascot.state === 'sad') setState('normal');
    }
  }

  function detectNewPlayers(participants) {
    const names = (participants || []).map((p) => p.name).filter(Boolean);
    const newNames = names.filter((n) => !mascot.knownPlayers.has(n));
    newNames.forEach((n) => mascot.knownPlayers.add(n));
    if (newNames.length) {
      setState('normal');
      if (mascot.botSingMode) return; // bot mode tự quản lý lời thoại
      const joined = newNames.slice(0, 3).join(', ');
      const suffix = newNames.length > 3 ? ` và ${newNames.length - 3} bạn khác` : '';
      enqueue(WELCOME(joined + suffix), PRIORITY.MID, null);
    }
  }

  function onDrawStart(durationMs, openGate) {
    clearFallbacks();
    setState('singing');
    if (mascot.botSingMode) { if (typeof openGate === 'function') openGate(); return; }
    if (root.LotoAudio && typeof root.LotoAudio.setDuck === 'function') root.LotoAudio.setDuck(true);
    const vè = SING_LINES[Math.floor(Math.random() * SING_LINES.length)];
    setBubble(vè);
    let opened = false;
    const open = () => {
      if (opened) return;
      opened = true;
      if (root.LotoAudio && typeof root.LotoAudio.setDuck === 'function') root.LotoAudio.setDuck(false);
      if (typeof openGate === 'function') openGate();
    };
    const ms = Math.max(600, (durationMs || 3000) + 1500);
    const fallback = setTimeout(() => {
      if (!mascot.isSpeaking) return;
      open();
    }, ms);
    mascot.fallbackTimers.push(fallback);
    enqueue(vè, PRIORITY.HIGH, () => { clearTimeout(fallback); open(); });
  }

  function onNumberRevealed(number) {
    setState('excited');
    if (mascot.botSingMode) { setState('normal'); return; }
    const text = NUMBER(number, mascot.announcerStyle > 0);
    enqueue(text, PRIORITY.HIGH, () => { setState('normal'); });
  }

  function onNearKinh(players) {
    (players || []).forEach((p) => {
      if (!p || !p.name) return;
      const key = `${p.name}:${p.ticketCode || p.code || ''}`;
      if (mascot.nearNotified.has(key)) return;
      mascot.nearNotified.add(key);
      setState('excited');
      if (mascot.botSingMode) { if (mascot.state === 'excited') setState('normal'); return; }
      enqueue(NEAR(p.name), PRIORITY.MID, () => { if (mascot.state === 'excited') setState('normal'); });
    });
  }

  function onKinh(winners) {
    (winners || []).forEach((w) => {
      const key = `${w.name}:${w.code}`;
      if (mascot.kinhNotified.has(key)) return;
      mascot.kinhNotified.add(key);
      setState('excited');
      if (mascot.botSingMode) return;
      enqueue(KINH(w.name, w.code), PRIORITY.HIGH, null);
    });
  }

  function onGameReset() {
    mascot.nearNotified.clear();
    mascot.kinhNotified.clear();
    mascot.knownPlayers.clear();
    mascot.queue = [];
    if ('speechSynthesis' in root) { try { root.speechSynthesis.cancel(); } catch (e) {} }
    clearFallbacks();
    if (mascot.emptyTimer) { clearInterval(mascot.emptyTimer); mascot.emptyTimer = null; }
    if (mascot.fewTimer) { clearInterval(mascot.fewTimer); mascot.fewTimer = null; }
    mascot.isSpeaking = false;
    lipSync(false);
    clearBubble();
    setState('normal');
    updatePlayerCount(mascot.playerCount);
  }

  function clearFallbacks() {
    mascot.fallbackTimers.forEach((t) => clearTimeout(t));
    mascot.fallbackTimers = [];
  }

  function init() {
    mascot.root = $('tvMascot');
    mascot.bubble = $('mascotBubble');
    mascot.textEl = $('mascotText');
    mascot.img = $('mascotImg');
    if (!mascot.root) return;
    setState('normal');
    // Đồng bộ trạng thái Bot đọc số từ server.
    // (được cập nhật qua applyState trong tv.js)
  }

  function stopCurrentSpeech() {
    if (mascot.currentAudio) {
      try { if (typeof mascot.currentAudio.stop === 'function') mascot.currentAudio.stop(0); else mascot.currentAudio.pause(); } catch (e) {}
      mascot.currentAudio = null;
    }
    if (mascot.currentAbort) { try { mascot.currentAbort.abort(); } catch (e) {} mascot.currentAbort = null; }
    mascot.queue = [];
    mascot.isSpeaking = false;
    lipSync(false);
  }
  function setBotSingMode(enabled) {
    const next = !!enabled;
    if (mascot.botSingMode === next) return;
    mascot.botSingMode = next;
    if (next) {
      if (mascot.emptyTimer) { clearInterval(mascot.emptyTimer); mascot.emptyTimer = null; }
      if (mascot.fewTimer) { clearInterval(mascot.fewTimer); mascot.fewTimer = null; }
      stopCurrentSpeech();
      clearFallbacks();
      if (mascot.state === 'sad') setState('normal');
    } else {
      updatePlayerCount(mascot.playerCount);
    }
  }

  function applyState(s) {
    if (!s) return;
    // Bot voice is a fixed game behavior, not an admin-controlled setting.
    mascot.botEnabled = true;
    if (typeof s.botSingLoto === 'boolean') setBotSingMode(s.botSingLoto);
    mascot.announcerStyle = Number(s.announcerStyle) || 0;
    const participants = s.participants || s.players || [];
    detectNewPlayers(participants);
    updatePlayerCount(participants.length);
  }

  function showSpeech(text, mood) {
    mascot.speechMood = mood || 'normal';
    if (text) setBubble(text);
    lipSync(true);
  }
  function endSpeech(clear) {
    lipSync(false);
    mascot.speechMood = 'normal';
    if (clear) clearBubble();
  }

  root.LotoMascot = {
    init, applyState, setState, enqueue,
    onDrawStart, onNumberRevealed, onNearKinh, onKinh, onGameReset,
    setBotEnabled: () => { mascot.botEnabled = true; },
    setBotSingMode,
    showSpeech,
    endSpeech,
  };

  // Tự khởi tạo khi DOM sẵn sàng.
  function ready() { init(); }
  if (root.document && root.document.readyState === 'loading') {
    root.document.addEventListener('DOMContentLoaded', ready);
  } else if (root.document) {
    ready();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = root.LotoMascot;
})(typeof window !== 'undefined' ? window : globalThis);
