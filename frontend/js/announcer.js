/* Local, copyright-free Vietnamese callouts for browser speech synthesis. */
(function exposeAnnouncer(root) {
  const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
  const callouts = [
    (number) => `Bà con ơi, con số ${number}!`,
    (number) => `Lộc xuân lên tiếng, số ${number}!`,
    (number) => `Ai có số này giơ tay nào: ${number}!`,
    (number) => `Số ${number} vừa ghé sân khấu!`,
  ];
  const styles = [
    { id: 'random', label: 'Ngẫu nhiên', rate: 0.95, pitch: 1.05, callout: null },
    { id: 'pop', label: 'Pop vui', rate: 1.08, pitch: 1.22, callout: (n) => `Pop lên nào, số ${n}!` },
    { id: 'rap', label: 'Rap nhịp', rate: 1.18, pitch: 0.88, callout: (n) => `Bắt nhịp theo tôi — số ${n}, lên!` },
    { id: 'bolero', label: 'Bolero', rate: 0.82, pitch: 0.96, callout: (n) => `Êm đềm ngày xuân, con số ${n} đây rồi.` },
    { id: 'stage', label: 'MC sân khấu', rate: 0.95, pitch: 1.05, callout: (n) => `Xin mời sân khấu gọi tên: số ${n}!` },
  ];

  function numberToVietnamese(value) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > 90) {
      throw new RangeError('Số lô tô phải nằm trong khoảng 0 đến 90.');
    }
    if (number < 10) return digits[number];

    const tens = Math.floor(number / 10);
    const ones = number % 10;
    const tensText = tens === 1 ? 'mười' : `${digits[tens]} mươi`;
    if (ones === 0) return tensText;
    const onesText = ones === 1 && tens > 1 ? 'mốt' : ones === 5 ? 'lăm' : digits[ones];
    return `${tensText} ${onesText}`;
  }

  function numberCallout(value, styleIndex = Math.floor(Math.random() * callouts.length)) {
    const requestedStyle = Number.isFinite(Number(styleIndex)) ? Math.trunc(Number(styleIndex)) : 0;
    const index = ((requestedStyle % callouts.length) + callouts.length) % callouts.length;
    return callouts[index](numberToVietnamese(value));
  }

  function announcement(value, styleIndex = 0) {
    const number = numberToVietnamese(value);
    const index = ((Math.trunc(Number(styleIndex) || 0) % styles.length) + styles.length) % styles.length;
    const style = styles[index];
    return {
      text: style.callout ? style.callout(number) : numberCallout(value),
      rate: style.rate,
      pitch: style.pitch,
      style: style.id,
    };
  }


  /* ---------- Nhạc Tết chờ lượt + auto-ducking ---------- */
  const drum = {
    audio: null,
    gameAudio: null,
    activeTrack: null,
    playing: false,
    volume: 0.35,
    ducked: false,
    init() {
      if (this.audio) return this.audio;
      if (!root.Audio) return null;
      this.audio = new root.Audio('/audio/bgm/beatloto_background.mp3?v=1');
      this.audio.loop = true;
      this.audio.volume = this.volume;
      return this.audio;
    },
    initGameAudio() {
      if (this.gameAudio) return this.gameAudio;
      if (!root.Audio) return null;
      this.gameAudio = new root.Audio('/audio/bgm/beatloto_playing.mp3?v=1');
      this.gameAudio.loop = true;
      this.gameAudio.volume = this.volume;
      return this.gameAudio;
    },
    playTrack(a, trackName) {
      if (!a) return;
      const other = trackName === 'game' ? this.audio : this.gameAudio;
      if (other) other.pause();
      if (this.activeTrack !== trackName && Number.isFinite(a.duration)) a.currentTime = 0;
      this.activeTrack = trackName;
      this.applyVolume();
      const p = a.play();
      if (p && typeof p.then === 'function') {
        p.then(() => { this.playing = true; }).catch(() => { this.playing = false; });
      } else {
        this.playing = true;
      }
    },
    play() { this.playWaiting(); },
    playWaiting() { this.playTrack(this.init(), 'waiting'); },
    playGame() { this.playTrack(this.initGameAudio(), 'game'); },
    pause() {
      if (this.audio) this.audio.pause();
      if (this.gameAudio) this.gameAudio.pause();
      this.playing = false;
      this.activeTrack = null;
    },
    applyVolume() {
      const active = this.activeTrack === 'game' ? this.gameAudio : this.audio;
      if (!active) return;
      active.volume = this.ducked
        ? (this.activeTrack === 'game' ? 0.25 : 0.12)
        : this.volume;
    },
    duck() { this.ducked = true; this.applyVolume(); },
    unduck() { this.ducked = false; this.applyVolume(); },
  };

  function testNumber04() {
    drum.duck();
    const text = 'Chốt số bốn!';
    if (root.fetch && root.LotoAudio && typeof root.LotoAudio.ensureContext === 'function') {
      const ctx = root.LotoAudio.ensureContext();
      if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') { try { ctx.resume(); } catch (e) {} }
      root.fetch('/api/tts?text=' + encodeURIComponent(text))
        .then((res) => { if (!res.ok) throw new Error('tts'); return res.arrayBuffer(); })
        .then((buf) => (ctx ? ctx.decodeAudioData(buf) : Promise.reject(new Error('no ctx'))))
        .then((audioBuffer) => {
          if (!audioBuffer) return;
          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          const gain = ctx.createGain();
          gain.gain.value = 1.8;
          source.connect(gain);
          const dest = (root.LotoAudio && root.LotoAudio.master) ? root.LotoAudio.master : ctx.destination;
          gain.connect(dest);
          source.onended = () => drum.unduck();
          source.start(0);
        })
        .catch(() => {
          if ('speechSynthesis' in root) {
            const u = new root.SpeechSynthesisUtterance(text);
            u.lang = 'vi-VN';
            u.onend = () => drum.unduck();
            u.onerror = () => drum.unduck();
            root.speechSynthesis.speak(u);
          } else {
            setTimeout(() => drum.unduck(), 1500);
          }
        });
    } else if ('speechSynthesis' in root) {
      const u = new root.SpeechSynthesisUtterance(text);
      u.lang = 'vi-VN';
      u.onend = () => drum.unduck();
      u.onerror = () => drum.unduck();
      root.speechSynthesis.speak(u);
    } else {
      setTimeout(() => drum.unduck(), 1500);
    }
  }

  const api = { numberToVietnamese, numberCallout, styles: styles.map(({ id, label, rate, pitch }) => ({ id, label, rate, pitch })), announcement, drum, testNumber04 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LotoAnnouncer = api;
})(typeof window !== 'undefined' ? window : globalThis);
