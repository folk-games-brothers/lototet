/* ============================================================
   MÀN HÌNH TV - lồng cầu vật lý thật (Matter.js) + kết quả realtime
   ============================================================ */
const socket = io();
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n || 0).toLocaleString('vi-VN') + 'đ';
const pad = (n) => String(n).padStart(2, '0');
// Bộ hiệu ứng âm thanh tổng hợp bằng Web Audio API (xem js/audio.js).
const LotoAudio = window.LotoAudio || {
  startFan() {}, stopFan() {}, startClacks() {}, stopClacks() {}, stopTumble() {},
  startPipeRoll() {}, stopPipeRoll() {}, trayDrop() {}, revealTing() {},
  stopAll() {}, unlock() {}, setEnabled() { return false; }, isEnabled() { return false; }, setDuck() {},
};

let stateLoaded = false;
let lastConfig = null;
// Tránh re-render khi state không đổi (TV nhận tv:state khá thường xuyên).
const tvRenderCache = Object.create(null);

const BotSing = {
  enabled: true,
  speaking: false,
  planned: null,
  audio: null,
  queue: [],
  startedForGame: false,
  lastWaitingSig: '',
  lastWinSig: '',
  rambleTimer: null,
  unlocked: false,
  autoRunning: false,
};

const Bgm = {
  lobby: null, playing: null,
  lobbyEnabled: false, playingEnabled: false,
  ensure() {
    if (!this.lobby) { this.lobby = new Audio('/audio/bgm/beatloto_background.mp3'); this.lobby.loop = true; this.lobby.preload='auto'; this.lobby.volume = 0.35; }
    if (!this.playing) { this.playing = new Audio('/audio/bgm/beatloto_playing.mp3'); this.playing.loop = true; this.playing.preload='auto'; this.playing.volume = 0.35; }
  },
  apply() {
    this.ensure();
    try { if (this.lobbyEnabled) { const p=this.lobby.play(); if(p&&p.catch) p.catch(()=>{}); } else { this.lobby.pause(); this.lobby.currentTime=0; } } catch(e) {}
    try { if (this.playingEnabled) { const p=this.playing.play(); if(p&&p.catch) p.catch(()=>{}); } else { this.playing.pause(); this.playing.currentTime=0; } } catch(e) {}
  },
  setLobby(on){ this.lobbyEnabled = !!on; this.apply(); },
  setPlaying(on){ this.playingEnabled = !!on; this.apply(); },
};

/* ============================================================
   MÔ PHỎNG VẬT LÝ LỒNG CẦU (RIGID-BODY PHYSICS)
   ============================================================ */
const Physics = (() => {
  const { Engine, Bodies, Body, Composite, Events, Sleeping } = window.Matter || {};
  const canvas = $('tvPhysics');
  const ctx = canvas ? canvas.getContext('2d') : null;

  const WORLD_W = 1100;
  const WORLD_H = 560;
  const BALL_R = 14;

  // Sprite đệm: tạo 1 lần rỗi mỗi lần vẽ gradient cho 90 bóng.
  const SPRITE_SCALE = 2;
  const SPRITE_SIZE = (BALL_R + 2) * 2;
  let ballBodySprite = null;
  const ballNumberSprites = new Map();
  function makeSprite() {
    if (!document || !document.createElement) return null;
    const c = document.createElement('canvas');
    c.width = SPRITE_SIZE * SPRITE_SCALE;
    c.height = SPRITE_SIZE * SPRITE_SCALE;
    const cx = c.getContext('2d');
    cx.scale(SPRITE_SCALE, SPRITE_SCALE);
    return { canvas: c, ctx: cx };
  }
  function ensureBallSprites() {
    if (ballBodySprite) return ballBodySprite;
    const body = makeSprite();
    if (!body) return null;
    const c = SPRITE_SIZE / 2;
    const g = body.ctx.createRadialGradient(c - 3, c - 4, 1, c, c, BALL_R);
    g.addColorStop(0, '#fffde8');
    g.addColorStop(0.62, '#ffe08b');
    g.addColorStop(1, '#c98122');
    body.ctx.beginPath();
    body.ctx.arc(c, c, BALL_R, 0, Math.PI * 2);
    body.ctx.fillStyle = g;
    body.ctx.fill();
    body.ctx.lineWidth = 1;
    body.ctx.strokeStyle = 'rgba(255,255,255,.9)';
    body.ctx.stroke();
    ballBodySprite = body.canvas;
    return ballBodySprite;
  }
  function ensureNumberSprite(number) {
    if (ballNumberSprites.has(number)) return ballNumberSprites.get(number);
    const sprite = makeSprite();
    if (!sprite) return null;
    const c = SPRITE_SIZE / 2;
    sprite.ctx.fillStyle = '#8a1518';
    sprite.ctx.font = `800 ${Math.round(BALL_R * 1.05)}px "Baloo 2", sans-serif`;
    sprite.ctx.textAlign = 'center';
    sprite.ctx.textBaseline = 'middle';
    sprite.ctx.fillText(pad(Number(number)), c, c + 0.5);
    // Dấu chấm dưới số: mốc phân biệt chiều đọc khi bóng nằm nghiêng/ngược
    // (06 vs 90, 09 vs 60...).
    sprite.ctx.beginPath();
    sprite.ctx.arc(c, c + BALL_R * 0.62, 1.8, 0, Math.PI * 2);
    sprite.ctx.fill();
    ballNumberSprites.set(number, sprite.canvas);
    return sprite.canvas;
  }

  // Bệ đỡ dùng chung: mặt trên của bệ là đường nền cho cả lồng lẫn 5 cột.
  const BASE_TOP = 470;
  const BASE_BOTTOM = 540;
  const CAGE = { x: 205, y: BASE_TOP - 195 - 14, r: 195 };   // nhấc cầu lên 14px để ngồi trên đế cong
  const CAGE_GAP = BALL_R * 2.6;                        // khe đỉnh lồng = lòng ống (nối liền)
  const TUBE_GAP = BALL_R * 2.6;                        // lòng ống = 1.3 * đường kính bi (28px)
  const WALL_T = 9;
  const GATE_CLOSED = { x: CAGE.x, y: CAGE.y - CAGE.r + 1 };
  const GATE_OPEN = { x: CAGE.x, y: -200 };
  const SENSOR_AT = { x: CAGE.x, y: CAGE.y - CAGE.r - 12 };
  // Đỉnh lồng (cổ ống) vẫn dừng trong khung vẽ: dù offset thành ống ~18px cũng không bị cụt.
  const TUBE_TOP = 36;

  // 5 cột kết quả (mặc định), mỗi cột 9 bi; tự mở thêm tới 10.
  const SLOTS = { minCount: 5, maxCount: 10, perSlot: 12, x: 430, y: 58, w: 52, cell: 29, gap: 6 };
  // Ray khớp KHÍT: trái = mép trái cột 01, phải = mép phải cột cuối.
  const RAIL_Y = 28;  // ray ngang trên cao kiểu v2 (cho bóng rơi từ từ xuống khay)
  const RAIL_HALF = TUBE_GAP / 2 + WALL_T / 2;
  const RAIL_LEFT = SLOTS.x;
  const RAIL_RIGHT = (count) => SLOTS.x + count * (SLOTS.w + SLOTS.gap) - SLOTS.gap;

  // ỐNG LÊN ĐỈNH + ĐƯỜNG RAY NGANG: ray chạy qua tâm từng cột, có cửa thả.
  // Điểm đầu = đúng miệng khe trên đỉnh lồng; đoạn cuối nằm ngang để nối liền ray.
  // Đường cong mượt, đều bước -> không bị overshoot/gãy khúc (Catmull-Rom có chìa).
  function smoothTube(control) {
    const at = (i) => control[Math.max(0, Math.min(control.length - 1, i))];
    const out = [];
    for (let i = 0; i < control.length - 1; i++) {
      const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      const m1 = [(p2[0] - p0[0]) / 2, (p2[1] - p0[1]) / 2];
      const m2 = [(p3[0] - p1[0]) / 2, (p3[1] - p1[1]) / 2];
      // Giới hạn độ dài tiếp tuyến theo đoạn kề: tránh overshoot làm ống tự cắt nhau ở cổ.
      const seg = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      for (const m of [m1, m2]) {
        const len = Math.hypot(m[0], m[1]);
        const cap = seg * 1.2;
        if (len > cap) { m[0] *= cap / len; m[1] *= cap / len; }
      }
      for (let k = 0; k < 8; k++) {
        const t = k / 8, t2 = t * t, t3 = t2 * t;
        const h00 = 2*t3 - 3*t2 + 1, h10 = t3 - 2*t2 + t;
        const h01 = -2*t3 + 3*t2, h11 = t3 - t2;
        out.push([
          h00*p1[0] + h10*m1[0] + h01*p2[0] + h11*m2[0],
          h00*p1[1] + h10*m1[1] + h01*p2[1] + h11*m2[1],
        ]);
      }
    }
    out.push(control[control.length - 1]);
    return out;
  }
  // Ống kiểu v2: đứng lên từ cổ cầu -> bo cong 90° bán kính lớn -> ngang trên cao -> ray.
  const BEND_R = 38;
  const BEND_CX = CAGE.x + BEND_R;
  const BEND_CY = RAIL_Y + BEND_R; // = 66, khớp đỉnh cầu
  const NECK = [];
  for (let deg = 180; deg <= 270; deg += 6) {
    const a = deg * Math.PI / 180;
    NECK.push([BEND_CX + BEND_R * Math.cos(a), BEND_CY + BEND_R * Math.sin(a)]);
  }
  const TUBE = smoothTube([
    [CAGE.x, CAGE.y - CAGE.r + 10], // miệng lồng (khớp khe), nối liền cổ cầu
    [CAGE.x, BEND_CY],              // đi thẳng lên từ cổ cầu
    ...NECK,                        // bo cong 90° mượt (bán kính lớn)
    [BEND_CX + 40, RAIL_Y],         // bắt đầu chạy ngang trên cao
    [RAIL_LEFT, RAIL_Y],            // nối liền ray ngang
  ]);
  const CHUTE_END = { x: TUBE[TUBE.length - 1][0], y: TUBE[TUBE.length - 1][1] };
  const SLOT_BODY_TOP = SLOTS.y + 27;
  const SLOT_BODY_H = SLOTS.perSlot * SLOTS.cell + 22;   // 220 -> đáy = BASE_TOP
  const SLOT_LABEL_H = 24;
  // Tâm viên bi dưới cùng: nằm sát đáy ống, ngay trên bảng nhãn.
  const SLOT_BALL_BOTTOM = BASE_TOP - 20 - BALL_R - 2;
  // j = 0 là viên dưới cùng, xếp dần lên trên.
  function slotBallY(j) { return SLOT_BALL_BOTTOM - j * SLOTS.cell; }

  // Quạt nằm GỌN TRONG BỆ, thổi thẳng lên qua cổ dẫn + lưới ở đáy lồng.
  const FAN = { x: CAGE.x, y: (BASE_TOP + BASE_BOTTOM) / 2 + 6, w: 58, h: 30 };
  // Thời lượng chuyển động bám theo "Thời gian quay" gửi từ server.
  let ROLL_MS = 2600; // đủ chậm để thấy bi lăn qua ống, ray rồi rơi vào cột

  let engine = null;
  let timer = null;
  let gate = null;
  let walls = [];
  let rangeKey = '';
  let balls = new Map();
  let slotBalls = Array.from({ length: SLOTS.minCount }, () => []);
  let slotCount = SLOTS.minCount;
  let rollingBall = null;         // { ball, number, slot, t }
  let hiddenDrawNumber = null;    // bot-sing: che số trong khay/ống bằng '?'
  let pendingHiddenLanding = null; // { number, gameId } khi banh đã vào khay nhưng chưa lật số
  let settleUntil = 0;            // chạy thêm vài trăm ms để bi dừng hẳn rồi mới tạm dừng
  let fanAngle = 0;
  let airUntil = 0;
  let gateOpenAt = 0;
  let rolling = false;
  // Trạng thái quay: chỉ bật gió/đảo bi khi isSpinning === true.
  let isSpinning = false;
  let spinEndTime = 0;          // Date.now() + spinDuration, auto-stop trong beforeUpdate
  let spinDuration = 10000;     // tối thiểu 10 giây / lượt
  let spinDecelUntil = 0;       // giảm tốc vòng quay về 0 trong 1 giây
  let brakeUntil = 0;           // tăng frictionAir trong 1.5 giây rồi trả lại
  let spinTimer = null;
  let brakeTimer = null;
  let gateFallbackTimer = null;
  let resultSent = false;
  let currentGameId = '';
  let dpr = 1, scale = 1, offX = 0, offY = 0;

  function positionBet() {
    const bet = document.getElementById('tvBet');
    const box = bet ? (bet.closest('.tv-bet') || bet) : null;
    if (!box || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const leftBase = CAGE.x - CAGE.r - 16;
    const rightBase = SLOTS.x + slotCount * (SLOTS.w + SLOTS.gap) + 14;
    const total = rightBase - leftBase;
    const insetX = leftBase + total * 0.52;
    const insetW = total * 0.40;
    const centerX = insetX + insetW / 2;
    const centerY = BASE_TOP + 14 + (BASE_BOTTOM - BASE_TOP - 30) / 2;
    // Canvas được vẽ kèm machineShiftX() (căn giữa cả cụm máy) -> phải cộng cùng độ dịch.
    const px = offX + (centerX + machineShiftX()) * scale;
    const py = offY + centerY * scale;
    box.style.left = (px / rect.width * 100) + '%';
    box.style.top = (py / rect.height * 100) + '%';
  }

  function resize() {
    if (!canvas || !ctx) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    const nextW = Math.round(rect.width * Math.min(2, window.devicePixelRatio || 1));
    const nextH = Math.round(rect.height * Math.min(2, window.devicePixelRatio || 1));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    // Chỉ set width/height khi thật sự đổi: gán canvas.width/height sẽ xóa canvas.
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    scale = Math.min(rect.width / WORLD_W, rect.height / WORLD_H);
    offX = (rect.width - WORLD_W * scale) / 2;
    offY = (rect.height - WORLD_H * scale) / 2;
    positionBet();
    return true;
  }

  /* ---------------- Sinh 90 số + xáo trộn Fisher-Yates ---------------- */
  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  // Sinh dữ liệu BẰNG CODE: mảng DUY NHẤT "01".."90", rồi mới shuffle Fisher-Yates.
  // Không dùng Math.random() riêng cho từng viên (tránh trùng số như 09/15 do
  // text bị xoay ngẫu nhiên).
  function generateNumbers(min, max, drawn) {
    const nums = [];
    for (let n = min; n <= max; n++) nums.push(pad(n));   // "01".."90"
    const unique = [...new Set(nums)];                    // dedupe by code
    return shuffled(unique)                               // Fisher-Yates
      .map(Number)
      .filter((n) => !(drawn || []).includes(n));
  }

  function makeBall(number, x, y) {
    return Bodies.circle(x, y, BALL_R, {
      label: 'ball', restitution: 0.65, friction: 0.05,
      frictionStatic: 0.05, frictionAir: 0.015, density: 0.001,
      plugin: { number, catchable: false },
    });
  }

  function addBalls(min, max, drawn) {
    const numbers = generateNumbers(min, max, drawn);
    // Vị trí vòng xoắn, rồi XÁO TRỘN vị trí để bi không xếp hàng tuần tự.
    const positions = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    numbers.forEach((n, i) => {
      const t = i / Math.max(1, numbers.length - 1);
      const yv = 1 - t * 2;
      const rad = Math.sqrt(Math.max(0, 1 - yv * yv));
      const theta = golden * i;
      positions.push({
        x: CAGE.x + Math.cos(theta) * rad * (CAGE.r - BALL_R - 16),
        y: CAGE.y + yv * (CAGE.r - BALL_R - 16),
      });
    });
    const spots = shuffled(positions);
    // Góc xoay 0..360 lấy từ MỘT pool đã shuffle (Fisher-Yates), không phải
    // Math.random() gọi riêng cho từng viên — tránh lặp số do text bị xoay.
    const angles = shuffled(numbers.map((_, i) => (i * 360 / Math.max(1, numbers.length))));
    numbers.forEach((n, i) => {
      const ball = makeBall(n, spots[i].x, spots[i].y);
      Body.setAngle(ball, angles[i] * Math.PI / 180);
      balls.set(n, ball);
      Composite.add(engine.world, ball);
    });
  }

  function clearBalls() {
    balls.forEach((body) => Composite.remove(engine.world, body));
    balls.clear();
  }

  /* ---------------- Tường vật lý ---------------- */
  function makeCageWalls() {
    const list = [];
    const halfGapAngle = Math.asin((CAGE_GAP / 2) / CAGE.r);
    const segments = 28; // đủ khít, giảm hơn 4 lần số body so với 120 đoạn
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      let diff = Math.abs(mid - Math.PI * 1.5);
      diff = Math.min(diff, Math.PI * 2 - diff);
      if (diff < halfGapAngle) continue;
      const p0 = { x: CAGE.x + Math.cos(a0) * CAGE.r, y: CAGE.y + Math.sin(a0) * CAGE.r };
      const p1 = { x: CAGE.x + Math.cos(a1) * CAGE.r, y: CAGE.y + Math.sin(a1) * CAGE.r };
      list.push(Bodies.rectangle((p0.x + p1.x) / 2, (p0.y + p1.y) / 2,
        Math.hypot(p1.x - p0.x, p1.y - p0.y) + 3, WALL_T, {
          isStatic: true, angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
          friction: 0.02, restitution: 0.85, label: 'cage-wall',
        }));
    }
    // Lưới chắn đáy lồng: bi không rơi xuống buồng quạt (khe < đường kính bi).
    list.push(Bodies.rectangle(CAGE.x, CAGE.y + CAGE.r - 2, CAGE.r * 1.6, 6, {
      isStatic: true, friction: 0.02, restitution: 0.3, label: 'bottom-grille',
    }));
    return list;
  }

  function makeTubeWalls() {
    const list = [];
    const offset = TUBE_GAP / 2 + WALL_T / 2;
    for (let i = 0; i < TUBE.length - 1; i++) {
      const [x0, y0] = TUBE[i];
      const [x1, y1] = TUBE[i + 1];
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const nx = -dy / len, ny = dx / len;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      for (const sign of [-1, 1]) {
        list.push(Bodies.rectangle(cx + nx * offset * sign, cy + ny * offset * sign,
          len + 3, WALL_T, {
            isStatic: true, angle: Math.atan2(dy, dx),
            friction: 0.01, restitution: 0.7, label: 'tube-wall',
          }));
      }
    }
    // Đường ray ngang phủ qua cả 10 cột (dùng maxCount để khỏi tạo lại).
    const railLeft = RAIL_LEFT;
    const railRight = RAIL_RIGHT(SLOTS.maxCount);
    for (const sign of [-1, 1]) {
      list.push(Bodies.rectangle((railLeft + railRight) / 2, RAIL_Y + RAIL_HALF * sign,
        railRight - railLeft, WALL_T, {
          isStatic: true, friction: 0.01, restitution: 0.5, label: 'rail-wall',
        }));
    }
    return list;
  }

  /* ---------------- Ngăn kết quả ---------------- */
  function countFor(n) {
    return Math.max(SLOTS.minCount, Math.min(SLOTS.maxCount, Math.ceil(Number(n || 0) / SLOTS.perSlot)));
  }
  function emptySlots(count) { return Array.from({ length: count }, () => []); }
  function slotsFromDrawn(drawn) {
    const list = Array.isArray(drawn) ? drawn : [];
    const nextCount = countFor(list.length);
    const changed = nextCount !== slotCount;
    slotCount = nextCount;
    const slots = emptySlots(slotCount);
    list.slice(0, slotCount * SLOTS.perSlot).forEach((n, i) => {
      slots[Math.floor(i / SLOTS.perSlot)].push(Number(n));
    });
    if (changed) positionBet();
    return slots;
  }
  function syncSlots(drawn) {
    if (rollingBall) return; // đang thả bi, đợi xong rồi đồng bộ
    const want = slotsFromDrawn(drawn);
    if (want.length !== slotBalls.length || want.some((s, i) => s.join() !== (slotBalls[i] || []).join())) {
      slotBalls = want;
    }
  }
  function openSlotIndex() {
    for (let i = 0; i < slotCount; i++) if ((slotBalls[i] || []).length < SLOTS.perSlot) return i;
    if (slotCount < SLOTS.maxCount) { slotCount += 1; if (!slotBalls[slotCount - 1]) slotBalls[slotCount - 1] = []; positionBet(); return slotCount - 1; }
    return SLOTS.maxCount - 1;
  }
  function slotCenterX(index) { return SLOTS.x + index * (SLOTS.w + SLOTS.gap) + SLOTS.w / 2; }
  function slotDropPoint(index) {
    const filled = (slotBalls[index] || []).length;
    return { x: slotCenterX(index), y: slotBallY(filled) };
  }

  // Chỉ chạy vật lý khi đang quay, bi đang đi trong ống, hoặc vừa xong để bi kịp ổn định.
  function physicsActive() {
    const now = performance.now();
    return rolling || !!rollingBall || isSpinning
      || settleUntil > now || spinDecelUntil > now || brakeUntil > now;
  }
  function ensureEngine() {
    if (engine) return;
    engine = Engine.create({ positionIterations: 4, velocityIterations: 3, constraintIterations: 2, enableSleeping: true });
    engine.gravity.x = 0;
    engine.gravity.y = 1.2;   // trọng lực kéo bi xuống nửa dưới đáy lồng khi đứng yên
    engine.gravity.scale = 0.001;

    walls = makeCageWalls().concat(makeTubeWalls());
    Composite.add(engine.world, walls);
    gate = Bodies.rectangle(GATE_CLOSED.x, GATE_CLOSED.y, CAGE_GAP + 16, WALL_T + 6, {
      isStatic: true, friction: 0.02, restitution: 0.6, label: 'gate',
    });
    Composite.add(engine.world, [gate]);

    Events.on(engine, 'beforeUpdate', applyForces);
    const step = 1000 / 60;
    // Tạm dừng vòng lặp khi lồng cầu đứng yên (Runner.stop tương đương với setInterval).
    let idleFrames = 0;
    timer = setInterval(() => {
      if (!physicsActive()) {
        // Khi đứng yên vẫn vẽ lại thưa để phục hồi nếu canvas bị browser xóa (tab ẩn/compositor).
        idleFrames += 1;
        if (idleFrames % 60 === 0) draw();
        return;
      }
      idleFrames = 0;
      Engine.update(engine, step);
      updateAnimations(step);
      draw();
    }, step);
    resize();
    draw();
    window.addEventListener('resize', () => { resize(); draw(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && engine) { resize(); draw(); }
    });
    window.addEventListener('pageshow', () => { if (engine) { resize(); draw(); } });
  }

  /* ---------------- Điều khiển quay / gió / hãm ---------------- */
  function clearSpinTimers() {
    clearTimeout(spinTimer); spinTimer = null;
    clearTimeout(brakeTimer); brakeTimer = null;
    clearTimeout(gateFallbackTimer); gateFallbackTimer = null;
    isSpinning = false;
    spinEndTime = 0;
    spinDecelUntil = 0;
    brakeUntil = 0;
    airUntil = 0;
  }
  // Dừng quay: ngắt gió NGAY, giảm tốc lồng cầu về 0 trong 1s,
  // tăng frictionAir lên 0.06 trong 1.5s để bi lắng xuống rồi trả về 0.015.
  function stopSpin(reason) {
    if (!isSpinning && !spinEndTime) return;
    try { console.warn('[LOTO-DEBUG] stopSpin', reason || '', {t:Date.now(), isSpinning, rolling, resultSent, spinEndTime}); } catch(e) {}
    const now = performance.now();
    isSpinning = false;
    spinEndTime = 0;
    airUntil = 0;
    spinDecelUntil = now + 1000;
    brakeUntil = now + 1500;
    balls.forEach((ball) => {
      ball.frictionAir = 0.06;
      if (Sleeping && Sleeping.set) Sleeping.set(ball, false);
    });
    clearTimeout(spinTimer); spinTimer = null;
    clearTimeout(brakeTimer);
    brakeTimer = setTimeout(() => {
      brakeTimer = null;
      balls.forEach((ball) => { ball.frictionAir = 0.015; });
    }, 1500);
  }
  function applyForces() {
    if (!physicsActive()) return;
    const now = performance.now();
    // Tự ngắt theo thời gian ngay trong vòng lặp beforeUpdate.
    if (isSpinning && spinEndTime && Date.now() >= spinEndTime) stopSpin('auto-spinEndTime');

    if (gateOpenAt && rolling && !resultSent && !isSpinning && engine.timing.timestamp >= gateOpenAt) {
      gateOpenAt = 0;
      if (!(BotSing && BotSing.enabled && BotSing.planned)) captureBall();
    }

    // Idle / đang hãm: KHÔNG có gió hay lực đẩy lên. Trọng lực (y = 1.2) tự kéo
    // 90 bi xuống đáy lồng; frictionAir 0.06 hãm đà rồi trả về 0.015.
    // Ngoại lệ: airUntil còn hiệu lực (dùng cho bot mode dừng lồng nhưng giữ bóng lơ lửng).
    const airActive = airUntil && Date.now() < airUntil;
    if (!isSpinning && !airActive) return;

    for (const ball of balls.values()) {
      if (rollingBall && ball === rollingBall.ball) continue; // bi đang được đưa ra ống
      const dx = ball.position.x - CAGE.x;
      const dy = ball.position.y - CAGE.y;
      const dist = Math.hypot(dx, dy) || 1;
      // 1 ở đáy, 0 ở nóc: vòi khí thổi mạnh từ đáy lên, yếu dần khi tới nóc
      // (vẫn đủ để bóng bốc lên chạm nóc rồi rơi tự do xuống lại).
      const fromBottom = Math.max(0, Math.min(1, (CAGE.y + CAGE.r - ball.position.y) / (2 * CAGE.r)));
      // Vòi phun nằm ở đáy giữa: gần trục giữa thì luồng khí mạnh hơn.
      const centerFactor = Math.max(0.3, 1 - Math.abs(dx) / (CAGE.r * 1.15));
      const lift = ball.mass * (0.0009 + 0.0071 * Math.pow(fromBottom, 0.8)) * centerFactor;
      // Xoáy liên tục: hướng tiếp tuyến đổi chiều chậm + nhiễu ngẫu nhiên.
      const swirlDir = Math.sin(now / 1300) >= 0 ? 1 : -1;
      const swirl = ball.mass * 0.0011 * swirlDir;
      const turb = ball.mass * (0.0009 * Math.sin(now / 110 + ball.position.y / 31 + ball.id * 1.7)
        + (Math.random() - 0.5) * 0.0014);
      // Gần thành thì hút nhẹ vào trong để bi quay lại luồng khí.
      const inward = dist > CAGE.r * 0.86 ? ball.mass * 0.0005 * fromBottom : 0;
      Body.applyForce(ball, ball.position, {
        x: turb + swirl * (-dy / dist) - inward * dx / dist,
        y: -lift + swirl * (dx / dist) - inward * dy / dist,
      });
      const cap = isSpinning ? 4.2 : 2.4;
      const speed = Math.hypot(ball.velocity.x, ball.velocity.y);
      if (speed > cap) Body.setVelocity(ball, { x: ball.velocity.x * cap / speed, y: ball.velocity.y * cap / speed });
    }
  }

  // Khoang hứng ở đáy lồng nhận 1 bi NGẪU NHIÊN rồi đẩy bi đó lên ống dẫn.
  function captureBall() {
    if (resultSent) return;
    const list = [...balls.values()];
    if (!list.length) return;
    resultSent = true;
    rolling = false;
    airUntil = 0;
    let ball = list[Math.floor(Math.random() * list.length)];
    if (BotSing && BotSing.enabled && BotSing.planned && BotSing.planned.number != null) {
      const wanted = Number(BotSing.planned.number);
      const found = list.find((b) => Number(b.plugin.number) === wanted);
      if (found) ball = found;
    }
    const number = Number(ball.plugin.number);
    const slot = openSlotIndex();
    if (!slotBalls[slot]) slotBalls[slot] = [];
    // Khóa ngay tọa độ đích: cx tính ĐỘNG theo vị trí cột hiện tại, và vị trí
    // xếp chồng tính theo số bi ĐANG CÓ trong cột (không hardcode, không đổi giữa chừng).
    const targetX = slotCenterX(slot);
    const dropPoint = slotDropPoint(slot);
    Body.setVelocity(ball, { x: 0, y: 0 });
    Body.setAngularVelocity(ball, 0);
    ball.isSensor = true; // không va chạm với các bi khác khi đang được đưa lên ống
    rollingBall = {
      ball, number, slot, targetX, dropPoint, t: 0,
      riseMs: Math.max(900, Math.round(ROLL_MS * 0.5)),
      from: { x: ball.position.x, y: ball.position.y },
    };
    settleUntil = performance.now() + 900;
    // Đã tắt toàn bộ âm thanh lồng cầu; chỉ giữ bot đọc số.
  }

  // Cửa thả tại tâm cột: mở khi bi đang đi qua ray tới cột đích.
  function doorState() {
    if (!rollingBall) return null;
    const k = (rollingBall.t - (rollingBall.riseMs || 0)) / ROLL_MS;
    // Cửa chỉ mở khi bi ĐÃ chạm đúng cx (k >= 0.78) và đóng khi bi vào cột.
    if (k < 0.78 || k >= 1) return null;
    return rollingBall.slot;
  }

  function updateAnimations(dt) {
    if (isSpinning) fanAngle += 0.34;
    else if (spinDecelUntil > performance.now()) {
      fanAngle += 0.34 * Math.max(0, (spinDecelUntil - performance.now()) / 1000);
    }
    if (!rollingBall) return;
    rollingBall.t += dt;
    const riseMs = rollingBall.riseMs || 0;
    const targetX = rollingBall.targetX;   // cx đã khóa lúc bắn
    const dropY = rollingBall.dropPoint.y; // vị trí xếp trên cùng đã khóa
    let x, y;

    if (riseMs && rollingBall.t < riseMs) {
      // Chặng 0: bi rơi vào khoang hứng dưới đáy rồi được đẩy thẳng lên miệng ống.
      const f = rollingBall.t / riseMs;
      const pocketY = CAGE.y + CAGE.r - BALL_R - 8;
      const mouthY = TUBE[0][1];
      const smooth = (q) => q * q * (3 - 2 * q);
      if (f < 0.4) {
        const e = smooth(f / 0.4);
        x = rollingBall.from.x + (CAGE.x - rollingBall.from.x) * e;
        y = rollingBall.from.y + (pocketY - rollingBall.from.y) * e;
      } else {
        const q = (f - 0.4) / 0.6;
        const e = smooth(q);
        x = CAGE.x + Math.sin(q * Math.PI * 2) * 1.5;
        y = pocketY + (mouthY - pocketY) * e;
      }
      Body.setPosition(rollingBall.ball, { x, y });
      Body.setVelocity(rollingBall.ball, { x: 0, y: 0 });
      Body.setAngularVelocity(rollingBall.ball, rollingBall.ball.angularVelocity * 0.9);
      return;
    }

    const k = Math.min(1, (rollingBall.t - riseMs) / ROLL_MS);
    if (k < 0.42) {
      // Chặng 1: từ đỉnh lồng theo đường cong vào ĐẦU ray (CHUTE_END).
      const f = (k / 0.42) * (TUBE.length - 1);
      const i = Math.min(TUBE.length - 2, Math.floor(f));
      const t = f - i;
      x = TUBE[i][0] + (TUBE[i + 1][0] - TUBE[i][0]) * t;
      y = TUBE[i][1] + (TUBE[i + 1][1] - TUBE[i][1]) * t;
    } else if (k < 0.78) {
      // Chặng 2: trượt ngang từ từ TRONG lòng ray, dừng ĐÚNG cx (clamp, không vượt).
      const f = (k - 0.42) / 0.36;
      const ease = f * f * (3 - 2 * f);
      x = Math.min(targetX, CHUTE_END.x + (targetX - CHUTE_END.x) * ease);
      y = RAIL_Y;
    } else {
      // Chặng 3: rơi từ từ theo máng cong vào miệng cột (ease-in-out, không tốc biến).
      const f = (k - 0.78) / 0.22;
      const ease = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      y = RAIL_Y + (dropY - RAIL_Y) * ease;
      // Đường cong nhẹ sang phải rồi về tâm cột (đúng máng thuỷ tinh).
      const bend = Math.sin(f * Math.PI) * 6;
      x = targetX + bend;
    }
    Body.setPosition(rollingBall.ball, { x, y });
    Body.setVelocity(rollingBall.ball, { x: 0, y: 0 });
    Body.setAngularVelocity(rollingBall.ball, rollingBall.ball.angularVelocity * 0.9);
    if (k >= 1) {
      // Đã tắt âm thanh cộp/nảy phụ.
      slotBalls[rollingBall.slot].push(rollingBall.number);
      const landedNumber = rollingBall.number;
      const landedGameId = currentGameId;
      Composite.remove(engine.world, rollingBall.ball);
      balls.delete(rollingBall.number);
      rollingBall = null;
      settleUntil = Math.max(settleUntil, performance.now() + 400);
      if (hiddenDrawNumber !== null && Number(hiddenDrawNumber) === Number(landedNumber)) {
        // Bot-sing: giữ dấu '?' trong khay, chưa commit số cho server/player.
        pendingHiddenLanding = { number: landedNumber, gameId: landedGameId };
      } else {
        // Chỉ chốt kết quả sau khi bi đã thực sự nằm trong khay.
        socket.emit('draw:physics-result', { number: landedNumber, gameId: landedGameId });
        socket.emit('draw:landed', { number: landedNumber, gameId: landedGameId });
      }
    }
  }

  /* ---------------- Vẽ ---------------- */
  function roundRectPath(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawBall(number, x, y, angle = 0) {
    const body = ensureBallSprites();
    if (!body) return;
    const half = SPRITE_SIZE / 2;
    const hidden = hiddenDrawNumber !== null && Number(number) === Number(hiddenDrawNumber);
    ctx.save();
    ctx.translate(x, y);
    if (hidden) {
      // Giữ dấu chấm như banh thường, chỉ thay số bằng dấu hỏi nằm gọn ở giữa.
      ctx.drawImage(body, -half, -half, SPRITE_SIZE, SPRITE_SIZE);
      ctx.fillStyle = '#8a1518';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${Math.round(BALL_R * 1.05)}px "Baloo 2", sans-serif`;
      ctx.fillText('?', 0, 0.5);
      ctx.beginPath();
      ctx.arc(0, BALL_R * 0.62, 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const digits = ensureNumberSprite(Number(number));
      if (!digits) { ctx.restore(); return; }
      // Bóng nằm tự nhiên: số xoay cùng thân bóng (có thể nghiêng/ngược),
      // dấu chấm dưới số giúp xác định chiều đọc.
      ctx.rotate(angle);
      ctx.drawImage(body, -half, -half, SPRITE_SIZE, SPRITE_SIZE);
      ctx.drawImage(digits, -half, -half, SPRITE_SIZE, SPRITE_SIZE);
    }
    ctx.restore();
  }

  function drawRect(body, fill, stroke) {
    const v = body.vertices;
    ctx.beginPath();
    ctx.moveTo(v[0].x, v[0].y);
    for (let i = 1; i < v.length; i++) ctx.lineTo(v[i].x, v[i].y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
  }

  // BỆ ĐỠ liên mạch: một tấm đế chung cho cả lồng và các cột.
  // BỆ ĐỠ kiểu bản v2: bục đồng/gỗ có viền vàng, ô lõm trang trí.
  function drawBase() {
    const left = CAGE.x - CAGE.r - 16;
    const right = SLOTS.x + slotCount * (SLOTS.w + SLOTS.gap) + 14;
    const total = right - left;
    // Thân bục
    const grad = ctx.createLinearGradient(0, BASE_TOP, 0, BASE_BOTTOM);
    grad.addColorStop(0, '#6e3c03');
    grad.addColorStop(.18, '#e8c46a');
    grad.addColorStop(.45, '#b07a2a');
    grad.addColorStop(.75, '#7a4a18');
    grad.addColorStop(1, '#3d1f0a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(left + 8, BASE_TOP);
    ctx.lineTo(right - 8, BASE_TOP);
    ctx.lineTo(right, BASE_TOP + 10);
    ctx.lineTo(right - 12, BASE_BOTTOM);
    ctx.lineTo(left + 12, BASE_BOTTOM);
    ctx.lineTo(left, BASE_TOP + 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#fff3b8'; ctx.lineWidth = 2.5; ctx.stroke();
    // Viền vàng trên mặt bục
    ctx.strokeStyle = 'rgba(255,232,150,.75)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(left + 14, BASE_TOP + 6); ctx.lineTo(right - 14, BASE_TOP + 6); ctx.stroke();
    // Ô lõm trái (trang trí / khu điều khiển như bản v2)
    const inset = (x, w, h) => {
      roundRectPath(x, BASE_TOP + 14, w, h, 10);
      const g = ctx.createLinearGradient(0, BASE_TOP + 14, 0, BASE_TOP + 14 + h);
      g.addColorStop(0, 'rgba(24,10,4,.95)'); g.addColorStop(1, 'rgba(58,30,12,.95)');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(255,214,130,.8)'; ctx.lineWidth = 2; ctx.stroke();
    };
    // Ô lõm bên trái canh giữa quả cầu (khu quạt/điều khiển)
    const insetW = total * 0.24;
    inset(CAGE.x - insetW / 2, insetW, BASE_BOTTOM - BASE_TOP - 30);
    // Ô lõm phải khu mức cược
    const rightW = total * 0.40;
    inset(left + total * 0.52, rightW, BASE_BOTTOM - BASE_TOP - 30);
    // Họa tiết chấm vàng
    ctx.fillStyle = 'rgba(255,225,140,.55)';
    for (let x = left + 24; x < right - 24; x += 34) {
      ctx.beginPath(); ctx.arc(x, BASE_TOP + 6, 1.6, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Đế đồng đỡ quả cầu thuỷ tinh (kiểu bản v2) + cổ nối xuống bệ.
  function drawCradle() {
    const sphereBottom = CAGE.y + CAGE.r;
    const cradleTopY = sphereBottom - 18;      // ôm vào phần dưới quả cầu
    const cradleBotY = BASE_TOP + 2;
    const topW = CAGE.r * 0.74;
    const botW = CAGE.r * 1.04;
    // Cổ dẫn xuống bệ (ẩn trong bệ) - giữ duct để hợp fan/bottom-grille
    const ductW = FAN.w + 10;
    ctx.fillStyle = 'rgba(45,24,10,.95)';
    ctx.fillRect(CAGE.x - ductW / 2, sphereBottom - 4, ductW, BASE_TOP - (sphereBottom - 4) + 14);

    const cg = ctx.createLinearGradient(CAGE.x - botW / 2, cradleTopY, CAGE.x + botW / 2, cradleTopY);
    cg.addColorStop(0, '#6e3c03');
    cg.addColorStop(0.25, '#ffdf78');
    cg.addColorStop(0.5, '#d98f16');
    cg.addColorStop(0.78, '#ffe89e');
    cg.addColorStop(1, '#5e3202');
    ctx.beginPath();
    ctx.moveTo(CAGE.x - topW / 2, cradleTopY);
    ctx.lineTo(CAGE.x + topW / 2, cradleTopY);
    ctx.lineTo(CAGE.x + botW / 2, cradleBotY);
    ctx.quadraticCurveTo(CAGE.x, cradleBotY + 14, CAGE.x - botW / 2, cradleBotY);
    ctx.closePath();
    ctx.fillStyle = cg;
    ctx.fill();
    ctx.strokeStyle = '#fff3b8';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Gờ cong (miến cong) ôm đáy cầu - đế ngắn
    ctx.beginPath();
    ctx.arc(CAGE.x, CAGE.y, CAGE.r + 4, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(196,132,42,.95)';
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,236,170,.95)';
    ctx.stroke();
  }

  // CỤM MOTOR + CÁNH QUẬT NẰM NGANG trong bệ (mờ đi cho hợp thiết kế thuỷ tinh).
  function drawFan() {
    const cx = CAGE.x, cy = FAN.y;
    ctx.save();
    ctx.globalAlpha = .35;
    roundRectPath(cx - FAN.w / 2, cy - FAN.h / 2, FAN.w, FAN.h, 4);
    ctx.fillStyle = 'rgba(24,12,6,.9)'; ctx.fill();
    ctx.strokeStyle = '#ffe08a'; ctx.lineWidth = 2; ctx.stroke();
    ctx.translate(cx, cy);
    ctx.scale(1, Math.max(0.15, Math.abs(Math.cos(fanAngle))));
    ctx.beginPath(); ctx.ellipse(0, 0, FAN.w * .22, FAN.h * .34, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,212,94,.8)'; ctx.fill();
    ctx.restore();
  }

  // Viền quả cầu thuỷ tinh kiểu bản v2: viền kính + gờ đồng, chừa khe ở đỉnh cho ống.
  function drawCollar() {
    const collarY = CAGE.y - CAGE.r;
    const collarW = CAGE_GAP + 26;
    const cg = ctx.createLinearGradient(CAGE.x - collarW / 2, collarY - 10, CAGE.x + collarW / 2, collarY - 10);
    cg.addColorStop(0,'#7a4a10'); cg.addColorStop(.35,'#ffe08a'); cg.addColorStop(.6,'#d89a2a'); cg.addColorStop(1,'#6a3a08');
    ctx.fillStyle = cg;
    roundRectPath(CAGE.x - collarW / 2, collarY - 14, collarW, 16, 5);
    ctx.fill();
    ctx.strokeStyle = '#fff3b8'; ctx.lineWidth = 1.2; ctx.stroke();
  }

  function drawCageOutline() {
    const half = Math.asin((CAGE_GAP / 2) / CAGE.r);
    const a0 = -Math.PI / 2 + half + 0.02;
    const a1 = Math.PI * 1.5 - half - 0.02;
    const ring = (r, w, color) => {
      ctx.beginPath(); ctx.arc(CAGE.x, CAGE.y, r, a0, a1);
      ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
    };
    // viền ngoài đồng
    ring(CAGE.r + 5, 10, 'rgba(120,68,20,.9)');
    ring(CAGE.r + 5, 4.5, 'rgba(255,224,140,.95)');
    // viền kính trong
    ring(CAGE.r - 2, 2.5, 'rgba(255,252,235,.7)');
    ring(CAGE.r - 8, 1.5, 'rgba(255,245,210,.35)');
    drawCollar();
  }

  // Ống dẫn + ray ngang kiểu bản v2: ống kính trong, bo cong 90°, hatch cửa thả.
  function strokeGlassPath(drawPath, width) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = width + 4; ctx.strokeStyle = 'rgba(80,28,10,.60)'; drawPath(); ctx.stroke();
    ctx.lineWidth = width * 0.78; ctx.strokeStyle = 'rgba(255,224,145,.30)'; drawPath(); ctx.stroke();
    ctx.lineWidth = width * 0.48; ctx.strokeStyle = 'rgba(255,252,235,.24)'; drawPath(); ctx.stroke();
    ctx.lineWidth = Math.max(1.5, width * 0.18); ctx.strokeStyle = 'rgba(255,255,255,.50)'; drawPath(); ctx.stroke();
    ctx.restore();
  }

  function drawTubeAndRail() {
    const pipeW = TUBE_GAP + 2;
    const right = RAIL_RIGHT(slotCount) + 40;
    const left = RAIL_LEFT;
    const door = doorState();
    const doorX = door != null ? slotCenterX(door) : -1;
    const doorHalf = SLOTS.w * 0.42;

    // 1 đường ống liền: đứng lên -> bo 90° -> ngang sang phải (kiểu v2)
    const mouthY = CAGE.y - CAGE.r + 10; // đi sâu vào lồng cầu một chút
    const drawMainPipe = () => {
      ctx.beginPath();
      ctx.moveTo(CAGE.x, mouthY);
      ctx.lineTo(CAGE.x, BEND_CY);
      // bo cong 90° (arcTo)
      ctx.arcTo(CAGE.x, RAIL_Y, right, RAIL_Y, BEND_R);
      // ngang sang phải tới cuối ống
      ctx.lineTo(right, RAIL_Y);
    };
    strokeGlassPath(drawMainPipe, pipeW);

    // Miệng ống mở loe trong lồng cầu để banh lọt vào
    const flareTop = CAGE.y - CAGE.r - 12;
    const flareBot = mouthY;
    const halfW = pipeW / 2;
    const flare = halfW + 10;
    ctx.save();
    ctx.lineCap = 'round';
    const lip = (x1,x2) => {
      ctx.beginPath(); ctx.moveTo(x1, flareBot); ctx.lineTo(x2, flareTop);
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,224,140,.95)'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x1, flareBot); ctx.lineTo(x2, flareTop);
      ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,252,235,.9)'; ctx.stroke();
    };
    lip(CAGE.x - halfW, CAGE.x - flare);
    lip(CAGE.x + halfW, CAGE.x + flare);
    // viền miệng loe
    ctx.beginPath();
    ctx.ellipse(CAGE.x, flareTop, flare, 4, 0, 0, Math.PI * 2);
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,224,140,.95)'; ctx.stroke();
    ctx.restore();

    // Viền vàng mảnh mép ống ngang (trên). Mép dưới chừa hở tại vị trí phễu/hatch.
    const railTopY = RAIL_Y - (pipeW / 2) - 1;
    const railBotY = RAIL_Y + (pipeW / 2) + 1;
    const seg = (yy, x1, x2) => {
      ctx.beginPath(); ctx.moveTo(x1, yy); ctx.lineTo(x2, yy);
      ctx.lineWidth = 1.8; ctx.strokeStyle = 'rgba(255,220,140,.95)'; ctx.stroke();
    };
    // mép trên liền
    seg(railTopY, left, right);
    // mép dưới: chừa hở tại mỗi cột để không chắn miệng phễu
    let cursor = left;
    for (let i = 0; i < slotCount; i++) {
      const cx = slotCenterX(i);
      const gapL = cx - doorHalf;
      const gapR = cx + doorHalf;
      if (gapL > cursor) seg(railBotY, cursor, gapL);
      // đánh dấu cửa đang mở
      if (door === i) {
        ctx.strokeStyle = '#fff3b0'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(gapL, railBotY - 6); ctx.lineTo(gapL, railBotY + 6);
        ctx.moveTo(gapR, railBotY - 6); ctx.lineTo(gapR, railBotY + 6); ctx.stroke();
      }
      cursor = gapR;
    }
    if (cursor < right) seg(railBotY, cursor, right);

    // Hatches/cửa thả nhỏ tại mỗi cột (kiểu v2)
    for (let i = 0; i < slotCount; i++) {
      const cx = slotCenterX(i);
      const open = door === i;
      const hy = RAIL_Y + pipeW / 2 + 1;
      const hw = SLOTS.w * 0.42;
      ctx.save();
      ctx.translate(cx - hw, hy);
      ctx.rotate(open ? 0.9 : 0);
      const hg = ctx.createLinearGradient(0, -3, 0, 5);
      hg.addColorStop(0, '#fff5bd'); hg.addColorStop(.5, '#e8a828'); hg.addColorStop(1, '#854e04');
      ctx.fillStyle = hg;
      roundRectPath(0, -2.5, hw * 2, 5, 2.5);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,252,220,.9)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      if (open) {
        ctx.fillStyle = 'rgba(18,4,1,.45)';
        roundRectPath(cx - hw, RAIL_Y + 2, hw * 2, pipeW / 2 - 1, 2);
        ctx.fill();
      }
    }

    // Mặt bích đồng nối ống vào hộp LED (đầu phải)
    const capX = right;
    const capH = pipeW + 18;
    const capG = ctx.createLinearGradient(capX, RAIL_Y - capH / 2, capX, RAIL_Y + capH / 2);
    capG.addColorStop(0,'#fff2b2'); capG.addColorStop(.5,'#d48d17'); capG.addColorStop(1,'#6e3f02');
    ctx.fillStyle = capG;
    roundRectPath(capX - 2, RAIL_Y - capH / 2, 14, capH, 4);
    ctx.fill();
    ctx.strokeStyle = '#fff8cf'; ctx.lineWidth = 1; ctx.stroke();
  }

  // Ống dẫn từ khoang hứng đi lên miệng lồng (bóng được đẩy lên trong ống này).
  function drawGuideTube() {
    const x = CAGE.x;
    const topY = TUBE[0][1] + 2;
    const botY = CAGE.y + CAGE.r - 26;   // chạm miệng khoang hứng
    const half = BALL_R + 3;
    ctx.save();
    // Lòng ống mờ
    const inner = ctx.createLinearGradient(x - half, 0, x + half, 0);
    inner.addColorStop(0, 'rgba(255,236,190,.18)');
    inner.addColorStop(.45, 'rgba(255,255,250,.06)');
    inner.addColorStop(1, 'rgba(255,236,190,.18)');
    ctx.fillStyle = inner;
    ctx.fillRect(x - half, topY, half * 2, botY - topY);
    // Hai thành kính
    for (const sx of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + sx * half, topY);
      ctx.lineTo(x + sx * half, botY);
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(120,70,25,.55)'; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + sx * half, topY);
      ctx.lineTo(x + sx * half, botY);
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,236,170,.85)'; ctx.stroke();
    }
    // Khớp nối ống
    for (let yy = botY - 40; yy > topY; yy -= 56) {
      ctx.beginPath();
      ctx.moveTo(x - half, yy);
      ctx.lineTo(x + half, yy);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,240,200,.18)';
      ctx.stroke();
    }
    // Highlight dọc
    ctx.beginPath();
    ctx.moveTo(x - half * 0.5, topY + 4);
    ctx.lineTo(x - half * 0.5, botY - 4);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,.35)';
    ctx.stroke();
    // Cổ đồng nối ống vào khoang hứng
    const ringG = ctx.createLinearGradient(x - half - 4, 0, x + half + 4, 0);
    ringG.addColorStop(0, '#6a3a08'); ringG.addColorStop(.5, '#ffe08a'); ringG.addColorStop(1, '#6a3a08');
    ctx.fillStyle = ringG;
    ctx.fillRect(x - half - 4, botY - 5, (half + 4) * 2, 6);
    ctx.restore();
  }

  // Khoang hứng bóng ở đáy lồng: nhận 1 bi rồi đẩy lên ống dẫn.
  function drawPocket() {
    const cy = CAGE.y + CAGE.r - 12;
    const w = BALL_R * 2.6;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(CAGE.x - w / 2, cy - 14);
    ctx.bezierCurveTo(CAGE.x - w / 2, cy + 12, CAGE.x + w / 2, cy + 12, CAGE.x + w / 2, cy - 14);
    ctx.closePath();
    const inner = ctx.createLinearGradient(0, cy - 14, 0, cy + 10);
    inner.addColorStop(0, 'rgba(20,6,2,.9)');
    inner.addColorStop(1, 'rgba(70,34,10,.95)');
    ctx.fillStyle = inner;
    ctx.fill();
    const rim = ctx.createLinearGradient(CAGE.x - w / 2, 0, CAGE.x + w / 2, 0);
    rim.addColorStop(0, '#6a3a08'); rim.addColorStop(.5, '#ffe08a'); rim.addColorStop(1, '#6a3a08');
    ctx.strokeStyle = rim; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(CAGE.x - w / 2, cy - 14);
    ctx.bezierCurveTo(CAGE.x - w / 2, cy + 12, CAGE.x + w / 2, cy + 12, CAGE.x + w / 2, cy - 14);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(CAGE.x, cy - 14, w / 2, 4, 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,232,150,.9)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }

  // Thân cột/ống đựng kiểu bản v2: ống gỗ hồng mộc, viền đồng, bảng nhãn vàng.
  function drawSlotBodies() {
    for (let i = 0; i < slotCount; i++) {
      const x = SLOTS.x + i * (SLOTS.w + SLOTS.gap);
      const cx = x + SLOTS.w / 2;
      const y = SLOT_BODY_TOP;
      const colH = BASE_TOP - y + 4;
      const r = 8;

      // Bóng đổ chân ống
      ctx.beginPath();
      ctx.ellipse(cx, y + colH + 6, SLOTS.w * 0.62, 5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(10,2,1,.45)';
      ctx.fill();

      // Nền tối miệng oval (fill; viền vẽ sau cùng).
      ctx.beginPath();
      ctx.ellipse(cx, y, SLOTS.w / 2, 10, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(18,6,4,.95)';
      ctx.fill();

      // Thân ống gỗ hồng mộc (gradient ngang tạo cảm giác trụ tròn)
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + colH - r);
      ctx.arcTo(x, y + colH, x + r, y + colH, r);
      ctx.lineTo(x + SLOTS.w - r, y + colH);
      ctx.arcTo(x + SLOTS.w, y + colH, x + SLOTS.w, y + colH - r, r);
      ctx.lineTo(x + SLOTS.w, y);
      const wood = ctx.createLinearGradient(x, 0, x + SLOTS.w, 0);
      wood.addColorStop(0, '#1f0906');
      wood.addColorStop(0.26, '#571f14');
      wood.addColorStop(0.52, '#3b130c');
      wood.addColorStop(0.82, '#290c07');
      wood.addColorStop(1, '#140503');
      ctx.fillStyle = wood;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,212,110,.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Vệt sáng dọc trên gỗ
      ctx.strokeStyle = 'rgba(255,215,165,.20)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x + SLOTS.w * 0.28, y + 8);
      ctx.lineTo(x + SLOTS.w * 0.28, y + colH - 30);
      ctx.stroke();


      // Bi đã chốt trong ống
      const col = slotBalls[i] || [];
      for (let j = 0; j < col.length; j++) {
        const cy = slotBallY(j);
        // Góc cố định theo số + vị trí: bóng nằm nghiêng/ngược tự nhiên, không rung.
        const ang = (((Number(col[j]) * 137.508) + j * 47.3 + i * 29.1) % 360) * Math.PI / 180;
        drawBall(col[j], cx, cy, ang);
      }

      // Bảng nhãn vàng đáy ống (01..05 / ..10)
      const labelH = SLOT_LABEL_H;
      ctx.fillStyle = '#180502';
      ctx.fillRect(x + 2, y + colH - labelH, SLOTS.w - 4, labelH - 2);
      const lg = ctx.createLinearGradient(x, y + colH - labelH, x, y + colH);
      lg.addColorStop(0,'#e5a932'); lg.addColorStop(1,'#8a5410');
      ctx.strokeStyle = lg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x + 2, y + colH - labelH);
      ctx.lineTo(x + SLOTS.w - 2, y + colH - labelH);
      ctx.stroke();
      ctx.fillStyle = '#ffe58f';
      ctx.font = '800 15px "Baloo 2", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pad(i + 1), cx, y + colH - labelH / 2 - 1);
    }
  }

  // Phễu thuỷ tinh kiểu bản v2: miệng rộng dưới ray, cổ hẹp vào ống gỗ.
  function drawChutes() {
    for (let i = 0; i < slotCount; i++) {
      const x = SLOTS.x + i * (SLOTS.w + SLOTS.gap);
      const cx = x + SLOTS.w / 2;
      const topY = RAIL_Y + RAIL_HALF + 2;
      const neckY = SLOT_BODY_TOP;
      const topW = Math.min(SLOTS.w * 1.32, SLOTS.w + SLOTS.gap - 2);
      const neckW = SLOTS.w * 0.96;

      ctx.save();
      const fg = ctx.createLinearGradient(cx - topW / 2, topY, cx + topW / 2, neckY);
      fg.addColorStop(0, 'rgba(255,248,224,0.42)');
      fg.addColorStop(0.45, 'rgba(255,224,150,0.16)');
      fg.addColorStop(1, 'rgba(255,244,210,0.38)');
      ctx.beginPath();
      ctx.moveTo(cx - topW / 2, topY);
      ctx.lineTo(cx + topW / 2, topY);
      ctx.lineTo(cx + neckW / 2, neckY);
      ctx.lineTo(cx + neckW / 2, neckY + 8);
      ctx.lineTo(cx - neckW / 2, neckY + 8);
      ctx.lineTo(cx - neckW / 2, neckY);
      ctx.closePath();
      ctx.fillStyle = fg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,232,160,0.85)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Viền vàng miệng phễu (kiểu v2)
      ctx.beginPath();
      ctx.moveTo(cx - topW / 2 - 2, topY);
      ctx.lineTo(cx + topW / 2 + 2, topY);
      ctx.strokeStyle = '#ffeb99';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Highlight kính trong
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.34, topY + 3);
      ctx.lineTo(cx - neckW * 0.32, neckY);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  // Viền miệng oval + CỔ CỬA THẢ: vẽ SAU cùng để bi rơi trông như lọt vào trong ống.
  function drawSlotRims() {
    for (let i = 0; i < slotCount; i++) {
      const x = SLOTS.x + i * (SLOTS.w + SLOTS.gap);
      const cx = x + SLOTS.w / 2;
      const rx = SLOTS.w / 2;
      const ry = 10;
      const ovalCY = SLOT_BODY_TOP;
      const neckDx = rx * 0.7;
      const rimY = ovalCY - ry * Math.sqrt(1 - Math.pow(neckDx / rx, 2));
      const neckTop = RAIL_Y + RAIL_HALF;
      // Cổ cửa thả (ẩn trong phễu kính) - giữ công thức rimY/neckTop để không hở khe.
      ctx.strokeStyle = 'rgba(255,218,119,.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - neckDx, neckTop); ctx.lineTo(cx - neckDx, rimY);
      ctx.moveTo(cx + neckDx, neckTop); ctx.lineTo(cx + neckDx, rimY);
      ctx.stroke();
      // Viền oval miệng ống (đồng)
      ctx.beginPath();
      ctx.ellipse(cx, ovalCY, rx, ry, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,220,130,.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
      // mép trong sáng nhẹ
      ctx.beginPath();
      ctx.ellipse(cx, ovalCY, rx - 2, ry - 2, 0, Math.PI, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,245,210,.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  function machineShiftX() {
    const left = CAGE.x - CAGE.r - 16;
    const right = SLOTS.x + slotCount * (SLOTS.w + SLOTS.gap) + 14;
    return WORLD_W / 2 - (left + right) / 2;
  }

  function draw() {
    if (!ctx || !engine || !canvas) return;
    // Phục hồi nếu canvas bị xóa (resize hiếm/browser clear) mà kích thước layout không đổi.
    const rect = canvas.getBoundingClientRect();
    const expectW = Math.round(rect.width * Math.min(2, window.devicePixelRatio || 1));
    const expectH = Math.round(rect.height * Math.min(2, window.devicePixelRatio || 1));
    if (rect.width && rect.height && (canvas.width !== expectW || canvas.height !== expectH)) {
      resize();
    }
    if (!canvas.width || !canvas.height) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (offX + machineShiftX() * scale), dpr * offY);

    drawBase();
    drawCradle();
    drawFan();

    // Quả cầu thuỷ tinh kiểu bản v2: trong, sáng ấm.
    const grad = ctx.createRadialGradient(CAGE.x - CAGE.r * .3, CAGE.y - CAGE.r * .35, CAGE.r * .08,
      CAGE.x, CAGE.y, CAGE.r);
    grad.addColorStop(0, 'rgba(255,252,235,.32)');
    grad.addColorStop(.35, 'rgba(255,235,180,.12)');
    grad.addColorStop(.72, 'rgba(160,90,40,.08)');
    grad.addColorStop(1, 'rgba(70,35,15,.28)');
    ctx.beginPath();
    ctx.arc(CAGE.x, CAGE.y, CAGE.r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    drawGuideTube();
    drawPocket();

    // Bi tĩnh trong lồng trước, viền lồng đè sau để bi nằm TRONG lồng.
    for (const ball of balls.values()) {
      if (rollingBall && ball === rollingBall.ball) continue;
      drawBall(Number(ball.plugin.number), ball.position.x, ball.position.y, ball.angle);
    }
    drawCageOutline();

    if (rolling && !resultSent) {
      ctx.save();
      ctx.shadowColor = '#fff3b0';
      ctx.shadowBlur = 18;
      ctx.strokeStyle = '#fff3b0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(CAGE.x - CAGE_GAP / 2 - 8, SENSOR_AT.y);
      ctx.lineTo(CAGE.x + CAGE_GAP / 2 + 8, SENSOR_AT.y);
      ctx.stroke();
      ctx.restore();
    }

    drawSlotBodies();
    drawChutes();        // phễu thuỷ tinh (sau thân cột, trước bi rơi)
    // Viên bi đang di chuyển: trên phễu, dưới khung ray & miệng oval.
    if (rollingBall) {
      const b = rollingBall.ball;
      drawBall(rollingBall.number, b.position.x, b.position.y, b.angle);
    }
    drawTubeAndRail();   // ống/ray đè lên bi -> bi trông chạy trong lòng ống
    drawCollar();        // miệng lồng đè lên ống
    drawSlotRims();      // viền oval đè lên bi -> bi lọt vào trong ống
  }

  return {
    // Chỉ đọc: dùng để kiểm tra trạng thái lồng cầu (idle/spin) từ console.
    snapshot() {
      const ys = [...balls.values()].map((b) => b.position.y);
      return {
        isSpinning, count: ys.length,
        belowCenter: ys.filter((y) => y > CAGE.y).length,
        avgY: ys.length ? Math.round(ys.reduce((a, b) => a + b, 0) / ys.length) : 0,
        gravityY: engine ? engine.gravity.y : null,
        engineTime: engine ? Math.round(engine.timing.timestamp) : null,
        settleActive: settleUntil > performance.now(),
        frictionAir: balls.size ? balls.values().next().value.frictionAir : null,
        spinEndTime,
      };
    },
    // Cho phép kiểm tra vật lý trong môi trường timer bị throttle (Safari automation).
    step(ms = 1000 / 60) {
      if (!engine) return;
      Engine.update(engine, ms);
      updateAnimations(ms);
      draw();
    },
    ensure(min, max, drawn, gameId) {
      ensureEngine();
      currentGameId = gameId || '';
      const key = `${min}:${max}`;
      if (key !== rangeKey) {
        rangeKey = key;
        clearBalls();
        addBalls(min, max, drawn || []);
        // Bi rơi tự do xuống đáy lồng khi khởi tạo (không có bất kỳ lực thổi nào).
        settleUntil = performance.now() + 2500;
      }
      syncSlots(drawn);
      resize();
      draw();
    },
    startRoll(min, max, gameId, durationMs, botSingMode) {
      ensureEngine();
      try { console.warn('[LOTO-DEBUG] startRoll', {t:Date.now(), min,max,gameId,durationMs, botSingMode, botEnabled:!!(BotSing&&BotSing.enabled), planned:!!(BotSing&&BotSing.planned)}); } catch(e) {}
      currentGameId = gameId || '';
      const key = `${min}:${max}`;
      if (key !== rangeKey) { rangeKey = key; clearBalls(); addBalls(min, max, []); }
      // Khớp nhịp quay với cài đặt "Thời gian quay (giây)" của Admin.
      const botMode = !!botSingMode || !!(BotSing && BotSing.enabled && BotSing.planned);
      const rollMs = botMode ? 180000 : Math.max(10000, Math.min(20000, Number(durationMs) || 10000));
      // Dọn mọi timer quay cũ trước khi bắt đầu lượt mới (tránh chồng lặp vĩnh viễn).
      clearSpinTimers();
      balls.forEach((ball) => { ball.frictionAir = 0.015; });
      ROLL_MS = Math.max(2200, Math.min(3200, Math.round(Math.min(rollMs, 20000) * 0.3)));
      spinDuration = rollMs;
      spinEndTime = Date.now() + spinDuration;
      rolling = true;
      isSpinning = true;
      resultSent = false;
      settleUntil = 0;
      // Sleeping cần được đánh thức khi bật quạt trở lại.
      if (Sleeping && Sleeping.set) balls.forEach((ball) => Sleeping.set(ball, false));
      airUntil = spinEndTime;
      // Safety net: vẫn dừng ngay cả khi beforeUpdate bị tạm dừng bởi tab ẩn.
      spinTimer = setTimeout(() => { if (isSpinning) stopSpin('spinTimer-timeout'); }, spinDuration);
      Body.setPosition(gate, { x: GATE_CLOSED.x, y: GATE_CLOSED.y });
      // Cổ ống chỉ mở sau khi chú Dê Lửa hát xong vè (hoặc fallback timeout).
      gateOpenAt = 0;
      // Đã tắt âm thanh gió quạt + banh va đập trong lồng theo yêu cầu.
      if (botMode) {
        // bot mode: giữ quay tới khi audio sequence ra lệnh reveal
        gateOpenAt = 0;
        clearTimeout(gateFallbackTimer); gateFallbackTimer = null;
      } else if (window.LotoMascot && typeof window.LotoMascot.onDrawStart === 'function') {
        window.LotoMascot.onDrawStart(rollMs, () => {
          if (rolling && !resultSent) gateOpenAt = engine.timing.timestamp + 100;
        });
        // Gió luôn có đường thoát: nếu mascot không gọi lại, vẫn mở cổ trong lượt quay.
        gateFallbackTimer = setTimeout(() => {
          if (rolling && !resultSent && !gateOpenAt) gateOpenAt = engine.timing.timestamp + 100;
        }, Math.min(spinDuration * 0.7, 2600));
      } else {
        gateOpenAt = engine.timing.timestamp + Math.min(rollMs * 0.9, 2700);
      }
    },
    // Server vừa công bố số mới -> ngắt gió ngay lập tức.
    stopOnResult() { stopSpin('stopOnResult'); },
    // Bot mode: dừng quay lồng (visual) nhưng giữ gió nhẹ để bóng chưa rớt.
    slowSpinVisual() {
      if (!isSpinning && !spinEndTime) return;
      try { console.warn('[LOTO-DEBUG] slowSpinVisual', {t:Date.now()}); } catch(e) {}
      const now = performance.now();
      isSpinning = false;
      spinEndTime = 0;
      spinDecelUntil = now + 1000;
      // giữ gió thêm một chút để bóng lơ lửng, rồi tự tắt
      airUntil = Date.now() + 2500;
      clearTimeout(spinTimer); spinTimer = null;
      clearTimeout(gateFallbackTimer); gateFallbackTimer = null;
      gateOpenAt = 0;
    },
    // Bot mode: thả bóng vào khay theo nhịp audio.
    releaseBall() {
      ensureEngine();
      if (resultSent) return false;
      try { console.warn('[LOTO-DEBUG] releaseBall', {t:Date.now(), resultSent, isSpinning, rolling}); } catch(e) {}
      stopSpin('releaseBall');
      captureBall();
      return true;
    },
    hideNumber(n) { hiddenDrawNumber = (n === null || n === undefined) ? null : Number(n); pendingHiddenLanding = null; draw(); },
    revealHiddenNumber() { hiddenDrawNumber = null; draw(); },
    getHiddenNumber() { return hiddenDrawNumber; },
    takeHiddenLanding() { const v = pendingHiddenLanding; pendingHiddenLanding = null; return v; },
    peekHiddenLanding() { return pendingHiddenLanding; },
    getTrayBallCount() { return (slotBalls || []).reduce((sum, col) => sum + ((col && col.length) || 0), 0); },
    cancel() {
      clearSpinTimers();
      rolling = false;
      resultSent = false;
      hiddenDrawNumber = null;
      pendingHiddenLanding = null;
      settleUntil = 0;
      balls.forEach((ball) => { ball.frictionAir = 0.015; });
      if (rollingBall) { Composite.remove(engine.world, rollingBall.ball); rollingBall = null; }
      if (gate) Body.setPosition(gate, { x: GATE_CLOSED.x, y: GATE_CLOSED.y });
    },
    reset(min, max) {
      ensureEngine();
      rangeKey = '';
      this.cancel();
      clearBalls();
      addBalls(min || 1, max || 90, []);
      slotCount = SLOTS.minCount;
      slotBalls = emptySlots(slotCount);
      hiddenDrawNumber = null;
      pendingHiddenLanding = null;
      settleUntil = performance.now() + 2500;
      resize();
      draw();
    },
  };
})();

/* ============================================================
   NGƯỜI CHIẾN THẮNG / NGƯỜI THAM GIA / BẢNG XẾP HẠNG
   ============================================================ */
function clearWinner() {
  tvRenderCache.winners = '';
  const box = $('tvWinner');
  box.classList.remove('has-winner');
  box.classList.add('hidden');
  $('tvWinnerTitle').textContent = '';
  $('tvWinnerName').textContent = '';
  $('tvWinnerInfo').textContent = '';
  $('tvWinnerMoney').textContent = '';
}

function showWinners(list, per) {
  if (!list || !list.length) { clearWinner(); return; }
  const sig = JSON.stringify([list.map((w) => [w.name, w.row, w.code]), per]);
  if (tvRenderCache.winners === sig) return;
  tvRenderCache.winners = sig;
  const box = $('tvWinner');
  box.classList.remove('hidden');
  box.classList.add('has-winner');
  $('tvWinnerTitle').textContent = list.length > 1 ? `🎉 ${list.length} BINGO! 🎉` : '🎉 BINGO! 🎉';
  $('tvWinnerName').textContent = list.map((w) => w.name).join('  ·  ');
  $('tvWinnerInfo').textContent = list
    .map((w) => `Hàng ${w.row} · Bingo thứ ${w.position} (vé ${w.code || ''})`.trim())
    .join('  |  ');
  $('tvWinnerMoney').textContent = `Tiền thưởng mỗi người: ${fmt(per)}`;
  box.style.animation = 'none';
  void box.offsetWidth;
  box.style.animation = '';
}

function renderTvPlayers(players) {
  const box = $('tvPlayersList');
  if (!box) return;
  const list = players || [];
  const sig = JSON.stringify(list.map((p) => [
    p.name, p.ticketCount, p.locked, p.awaitingTicket, p.waitingNextRound,
    p.minRemaining, p.waitingRows,
  ]));
  if (tvRenderCache.players === sig) return;
  tvRenderCache.players = sig;
  if (!list.length) { box.innerHTML = '<div class="tv-empty">Chưa có ai tham gia.</div>'; }
  else {
    box.innerHTML = list.map((p) => `
    <div class="tv-player">
      <div class="tv-player-head">
        <b>${escapeHtmlTv(p.name)}</b>
        <span class="tv-ticket-status ${p.awaitingTicket ? 'awaiting' : p.waitingNextRound ? 'waiting-next' : p.locked ? 'locked' : 'unlocked'}">
          ${p.locked
            ? '<span class="tv-ticket-check" aria-hidden="true">✓</span> Đã chốt'
            : p.awaitingTicket
              ? '<span class="tv-ticket-donut" aria-hidden="true"></span> Chờ nhận vé'
              : p.waitingNextRound
                ? '<span class="tv-ticket-donut" aria-hidden="true"></span> Chờ ván sau'
                : '<span class="tv-ticket-donut" aria-hidden="true"></span> Chưa chốt'}
        </span>
      </div>
      ${p.awaitingTicket
        ? '<small>Đang vào ván · Chưa có vé</small>'
        : p.waitingNextRound
          ? '<small>Đang ở hàng chờ</small>'
          : `<small class="tv-player-meta">
              <span>${p.ticketCount || 0} vé</span>
              ${p.waitingRows > 0 ? `<b class="tv-near-bingo">Đợi ${p.waitingRows} hàng</b>` : ''}
            </small>`}
    </div>`).join('');
  }
}
function escapeHtmlTv(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* ---------------- Bảng vinh danh CHÚC MỪNG KINH ---------------- */
let kinhBannerTimer;
function showKinhBanner(message) {
  const box = $('kinhBanner');
  if (!box || !message) return;
  box.textContent = message;
  box.classList.remove('hidden');
  box.classList.add('show');
  clearTimeout(kinhBannerTimer);
  kinhBannerTimer = setTimeout(() => {
    box.classList.remove('show');
    box.classList.add('hidden');
  }, 6000);
}
function hideKinhBanner() {
  const box = $('kinhBanner');
  if (!box) return;
  box.classList.remove('show');
  box.classList.add('hidden');
}

function renderMiniTicket(winner) {
  const rows = Array.isArray(winner.ticketRows) ? winner.ticketRows : [];
  const kinRow = Number(winner.row) || 0;
  if (!rows.length) return '<div class="kinh-mini-empty">(Không có dữ liệu lưới vé)</div>';
  return `<div class="kinh-mini-grid">${rows.map((row, ri) => {
    const cells = Array.isArray(row.cells) ? row.cells : [];
    return `<div class="kinh-mini-row ${ri + 1 === kinRow ? 'is-kinh-row' : ''}">${
      cells.map((cell) => cell
        ? `<span class="kinh-mini-cell ${cell.matched ? 'is-matched' : ''}">${pad(cell.value)}</span>`
        : '<span class="kinh-mini-cell is-blank"></span>').join('')
    }</div>`;
  }).join('')}</div>`;
}

function showKinhOverlay(winners, per) {
  const list = (winners || []).filter(Boolean);
  if (!list.length) return;
  const box = $('tvKinhOverlay');
  const amount = Number(per || 0);
  $('tvKinhWinners').innerHTML = list.map((w) => `
    <div class="kinh-card">
      <div class="kinh-card-head">
        <span class="kinh-card-name">${escapeHtmlTv(w.name)}</span>
        <span class="kinh-card-ticket">Vé ${escapeHtmlTv(w.code || '')}</span>
      </div>
      <div class="kinh-card-money">${fmt(amount)}</div>
      <div class="kinh-card-label">Hàng ${Number(w.row) || '?'} · đối chiếu vé bên dưới</div>
      ${renderMiniTicket(w)}
    </div>`).join('');
  // Pháo giấy: tạo lại mỗi lần mở để hiệu ứng luôn chạy.
  const confetti = $('tvConfetti');
  if (confetti) {
    const colors = ['#ffd54f', '#ff5252', '#69f0ae', '#40c4ff', '#ff9100', '#fff'];
    confetti.innerHTML = Array.from({ length: 70 }, (_, i) => {
      const left = Math.random() * 100;
      const delay = (Math.random() * 2.5).toFixed(2);
      const duration = (2.6 + Math.random() * 2.4).toFixed(2);
      const color = colors[i % colors.length];
      return `<i style="left:${left}%;background:${color};animation-delay:${delay}s;animation-duration:${duration}s"></i>`;
    }).join('');
  }
  box.classList.remove('hidden');
  box.classList.add('show');
  // Re-trigger scale-in animation.
  const board = box.querySelector('.kinh-board');
  if (board) {
    board.style.animation = 'none';
    void board.offsetWidth;
    board.style.animation = '';
  }
}
function hideKinhOverlay() {
  const box = $('tvKinhOverlay');
  if (!box) return;
  box.classList.remove('show');
  box.classList.add('hidden');
  const confetti = $('tvConfetti');
  if (confetti) confetti.innerHTML = '';
}

function renderLeaderboard(entries) {
  const box = $('tvLeaderboardList');
  const crowns = ['👑', '🥈', '🥉'];
  // Chỉ hiển thị người có totalWon > 0 (server đã lọc/sắp theo totalWon).
  const valid = (entries || []).filter((e) => Number(e.totalWon ?? e.winnings) > 0);
  const sig = JSON.stringify(valid.map((e) => [e.name, e.totalWon ?? e.winnings]));
  if (tvRenderCache.leaderboard === sig) return;
  tvRenderCache.leaderboard = sig;
  box.innerHTML = valid.map((entry, index) => `
    <div class="tv-leader-row">
      <span>${crowns[index] || '🏅'} ${escapeHtmlTv(entry.name)}</span>
      <b>${fmt(entry.totalWon ?? entry.winnings)}</b>
    </div>`).join('') || '<div class="tv-empty">Chưa có ai ghi nhận thành tích.</div>';
}

/* ============================================================
   SỐ VỪA XỔ (re-trigger animation mỗi lượt)
   ============================================================ */
let lastDrawScramble = null;
function stopLastDrawScramble() {
  if (lastDrawScramble) { clearInterval(lastDrawScramble); lastDrawScramble = null; }
}
function startLastDrawScramble(min, max) {
  stopLastDrawScramble();
  const a = Number.isFinite(Number(min)) ? Number(min) : 1;
  const b = Number.isFinite(Number(max)) ? Number(max) : 90;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const wrap = $('tvLastDraw');
  const ball = $('tvLastBall');
  if (!ball) return;
  ball.classList.remove('is-waiting', 'is-new');
  if (wrap) wrap.classList.remove('is-live');
  const tick = () => {
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    ball.textContent = pad(n);
  };
  tick();
  lastDrawScramble = setInterval(tick, 70);
}

function showLastDraw(number) {
  stopLastDrawScramble();
  const wrap = $('tvLastDraw');
  const ball = $('tvLastBall');
  if (!wrap || !ball) return;
  ball.textContent = pad(Number(number));
  ball.classList.remove('is-waiting', 'is-new');
  wrap.classList.remove('is-live');
  // Ép reflow để animation chạy LẠI hoàn toàn dù số trước đó vẫn là số mới.
  void ball.offsetWidth;
  ball.classList.add('is-new');
  wrap.classList.add('is-live');
  // Đã tắt âm thanh ting.
}

function resetLastDraw() {
  stopLastDrawScramble();
  const wrap = $('tvLastDraw');
  const ball = $('tvLastBall');
  if (!ball) return;
  ball.textContent = '--';
  ball.classList.remove('is-new');
  ball.classList.add('is-waiting');
  if (wrap) wrap.classList.remove('is-live');
}

/* ============================================================
   BOT HÁT LÔ TÔ (TV)
   ============================================================ */
function botSetSpeaking(speaking) {
  BotSing.speaking = !!speaking;
  try { socket.emit('bot:speaking', { speaking: BotSing.speaking }); } catch (e) {}
  if (BotSing.speaking) {
    try { LotoAudio.setDuck(true); LotoAudio.setEnabled(true); } catch (e) {}
    try { window.LotoAnnouncer && window.LotoAnnouncer.drum && window.LotoAnnouncer.drum.duck(); } catch (e) {}
  } else {
    try { window.LotoMascot && window.LotoMascot.endSpeech && window.LotoMascot.endSpeech(false); } catch (e) {}
    if (!BotSing.planned) {
      try { LotoAudio.setDuck(false); } catch (e) {}
      try { window.LotoAnnouncer && window.LotoAnnouncer.drum && window.LotoAnnouncer.drum.unduck(); } catch (e) {}
    }
  }
}
function stopBotAudio(reason = 'stopped') {
  if (BotSing.audio) {
    const a = BotSing.audio;
    try { a.pause(); } catch (e) {}
    try { a.src = ''; } catch (e) {}
    BotSing.audio = null;
    if (BotSing._audioFinish) {
      const fn = BotSing._audioFinish;
      BotSing._audioFinish = null;
      try { fn(reason); } catch (e) {}
    }
  }
}
function playAudioUrl(url, { volume = 1, onTimeUpdate, onEnded, timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    stopBotAudio('replaced');
    const a = new Audio(url);
    BotSing.audio = a;
    a.volume = Math.max(0, Math.min(1, volume));
    let done = false;
    let timer = null;
    const finish = (reason) => {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (BotSing._audioFinish === finish) BotSing._audioFinish = null;
      if (BotSing.audio === a) BotSing.audio = null;
      a.ontimeupdate = null;
      a.onended = null;
      a.onerror = null;
      resolve(reason);
    };
    BotSing._audioFinish = finish;
    timer = setTimeout(() => finish('timeout'), Math.max(1000, timeoutMs));
    a.ontimeupdate = () => { try { onTimeUpdate && onTimeUpdate(a); } catch (e) {} };
    a.onended = () => { try { onEnded && onEnded(a); } catch (e) {} finish('ended'); };
    a.onerror = () => finish('error');
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => finish('error'));
  });
}
async function playTtsText(text, mood = 'normal') {
  if (!text) return 'empty';
  try { window.LotoMascot && window.LotoMascot.showSpeech && window.LotoMascot.showSpeech(String(text), mood); } catch (e) {}
  const url = `/api/tts?text=${encodeURIComponent(String(text))}`;
  const r = await playAudioUrl(url, { volume: 1 });
  return r;
}
async function runBotSingSequence(plan) {
  BotSing.planned = plan;
  try { console.warn('[LOTO-DEBUG] runBotSingSequence start', {t:Date.now(), plan}); } catch(e) {}
  if (!plan || !plan.enabled) return;
  try { LotoAudio.setDuck(true); LotoAudio.setEnabled(true); } catch (e) {}

  const singUrl = plan.singUrl || '/voice-data/loto-voice-maygira.mp3';
  const singCount = Math.max(1, Math.floor(Number(plan.singCount) || 1));
  const travelMs = 4200; // ước lượng thời gian bi chạy vào khay
  let introStoppedForLanding = false;

  const waitForHiddenLanding = async (timeoutMs = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const landed = Physics.peekHiddenLanding && Physics.peekHiddenLanding();
      if (landed && landed.number === plan.number && landed.gameId === plan.gameId) return landed;
      await new Promise((r) => setTimeout(r, 120));
    }
    return null;
  };

  try { window.LotoMascot && window.LotoMascot.showSpeech && window.LotoMascot.showSpeech('🎶 Lô tô... lô tô...'); } catch (e) {}

  // Phát intro đủ N lần. Ở lần cuối: canh thả banh để banh vào khay gần lúc intro kết thúc.
  for (let i = 0; i < singCount; i++) {
    if (!BotSing.planned || BotSing.planned.gameId !== plan.gameId) { try { window.LotoMascot && window.LotoMascot.endSpeech && window.LotoMascot.endSpeech(false); } catch (e) {} return; }
    const isLast = (i === singCount - 1);
    if (!isLast) {
      await playAudioUrl(singUrl, { volume: 1 });
      continue;
    }

    // Lần cuối: vừa hát vừa thả banh. Banh vào khay -> ngưng intro.
    Physics.hideNumber(plan.number);
    let releaseScheduled = false;
    const scheduleRelease = (durSec) => {
      if (releaseScheduled) return;
      releaseScheduled = true;
      const delayMs = Math.max(0, (Number(durSec || 0) * 1000) - travelMs);
      setTimeout(() => {
        if (!BotSing.planned || BotSing.planned.gameId !== plan.gameId) return;
        try { Physics.slowSpinVisual && Physics.slowSpinVisual(); } catch (e) {}
        setTimeout(() => {
          if (!BotSing.planned || BotSing.planned.gameId !== plan.gameId) return;
          let released = false;
          try { released = !!(Physics.releaseBall && Physics.releaseBall()); } catch (e) {}
          if (!released) { try { Physics.stopOnResult(); } catch (e) {} }
        }, 350);
      }, delayMs);
    };

    await playAudioUrl(singUrl, {
      volume: 1,
      onTimeUpdate: (a) => {
        const dur = Number(a.duration);
        if (!Number.isFinite(dur) || dur <= 0) return;
        if (!releaseScheduled) scheduleRelease(dur);
        // banh vào khay: hiện dấu ? nhưng cho intro hát tiếp (user chấp nhận lố) để mượt
        const landed = Physics.peekHiddenLanding && Physics.peekHiddenLanding();
        if (landed && landed.number === plan.number && landed.gameId === plan.gameId) {
          try {
            stopLastDrawScramble();
            const ballEl = document.getElementById('tvLastBall');
            const wrapEl = document.getElementById('tvLastDraw');
            if (ballEl && ballEl.textContent !== '?') { ballEl.textContent='?'; ballEl.classList.remove('is-waiting'); ballEl.classList.add('is-new'); }
            if (wrapEl) wrapEl.classList.add('is-live');
          } catch(e) {}
        }
      },
      onEnded: () => {
        if (!releaseScheduled) scheduleRelease(0);
      },
    });

    // Nếu intro hết mà banh chưa vào khay, đợi banh vào khay.
    let landed = Physics.peekHiddenLanding && Physics.peekHiddenLanding();
    if (!(landed && landed.number === plan.number && landed.gameId === plan.gameId)) {
      // đảm bảo đã thả
      if (!releaseScheduled) {
        try { Physics.slowSpinVisual && Physics.slowSpinVisual(); } catch (e) {}
        try { Physics.releaseBall && Physics.releaseBall(); } catch (e) {}
      }
      landed = await waitForHiddenLanding(20000);
    }
  }

  if (!BotSing.planned || BotSing.planned.gameId !== plan.gameId) { try { window.LotoMascot && window.LotoMascot.endSpeech && window.LotoMascot.endSpeech(false); } catch (e) {} return; }

  // Banh đã vào khay và đang dấu hỏi: hiển thị số vừa xổ là dấu hỏi.
  Physics.hideNumber(plan.number);
  const lastBall = document.getElementById('tvLastBall');
  const lastWrap = document.getElementById('tvLastDraw');
  if (lastBall) {
    stopLastDrawScramble();
    lastBall.textContent = '?';
    lastBall.classList.remove('is-waiting');
    lastBall.classList.add('is-new');
    if (lastWrap) lastWrap.classList.add('is-live');
  }

  // Hát loto-N
  try { window.LotoMascot && window.LotoMascot.showSpeech && window.LotoMascot.showSpeech('🎶 Đang hát số...'); } catch (e) {}
  const numberUrl = plan.numberUrl;
  let revealed = false;
  const revealNow = () => {
    if (revealed) return;
    revealed = true;
    try { Physics.revealHiddenNumber && Physics.revealHiddenNumber(); } catch (e) {}
    const landedInfo = (Physics.takeHiddenLanding && Physics.takeHiddenLanding()) || { number: plan.number, gameId: plan.gameId };
    try { console.warn('[LOTO-DEBUG] reveal+commit', {t:Date.now(), landedInfo}); } catch(e) {}
    try { socket.emit('draw:physics-result', { number: landedInfo.number, gameId: landedInfo.gameId }); } catch (e) {}
    try { socket.emit('draw:landed', { number: landedInfo.number, gameId: landedInfo.gameId }); } catch (e) {}
  };

  if (!numberUrl) {
    botSetSpeaking(true);
    try {
      await playTtsText(`Con số.`);
      await new Promise((r) => setTimeout(r, 450));
      revealNow();
      await playTtsText(`${plan.numberText || plan.number}!`);
    } finally {
      botSetSpeaking(false);
    }
  } else {
    await playAudioUrl(numberUrl, {
      volume: 1,
      onTimeUpdate: (a) => {
        const dur = Number(a.duration);
        const cur = Number(a.currentTime);
        if (!Number.isFinite(dur) || dur <= 0) return;
        const remain = dur - cur;
        const revealBeforeEndSec = Number.isFinite(Number(plan.revealNumberBeforeEndSec)) ? Number(plan.revealNumberBeforeEndSec) : 3;
        if (!revealed && remain <= revealBeforeEndSec) revealNow();
      },
      onEnded: () => { if (!revealed) revealNow(); }
    });
  }

  // Auto: phát hatnoitiep trong lúc chờ lượt tiếp theo
  if (BotSing.enabled && BotSing.autoRunning) {
    const trayCount = (Physics.getTrayBallCount && Physics.getTrayBallCount()) || 0;
    const pool = trayCount >= 4
      ? ['/voice-data/loto-voice-hatnoitiep-1.mp3', '/voice-data/loto-voice-hatnoitiep-2.mp3', '/voice-data/loto-voice-hatnoitiep-3.mp3']
      : ['/voice-data/loto-voice-hatnoitiep-1.mp3'];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    try { window.LotoMascot && window.LotoMascot.showSpeech && window.LotoMascot.showSpeech('🎶 Hát nối tiếp...'); } catch (e) {}
    try { console.warn('[LOTO-DEBUG] hatnoitiep play', {t:Date.now(), trayCount, pick}); } catch(e) {}
    await playAudioUrl(pick, { volume: 1 });
    try { socket.emit('botSing:hatnoitiep-done', { gameId: plan.gameId }); } catch (e) {}
  } else {
    try { socket.emit('botSing:hatnoitiep-done', { gameId: plan.gameId }); } catch (e) {}
  }

  BotSing.planned = null;
  try { LotoAudio.setDuck(false); } catch (e) {}
  try { window.LotoMascot && window.LotoMascot.endSpeech && window.LotoMascot.endSpeech(false); } catch (e) {}
}

function pickRambleMessage(state) {
  const players = (state && (state.participants || state.players)) || [];
  const count = players.length;
  const msgs = [];
  if (count === 0) msgs.push({ text: 'Chán quá à! Không có ai chơi với Dê Lửa hết chơn', mood: 'sad' });
  if (count > 0 && count < 3) msgs.push({ text: `Mới có ${count} người à. Ít quá. Rủ thêm gia đình đi mọi người ơi`, mood: 'sad' });
  msgs.push({ text: 'Mọi người hãy nhớ xin quản trò, để nạp tiền vào chơi nhé', mood: 'normal' });
  msgs.push({ text: 'Hãy nhớ để ý điện thoại trong lúc chơi nhé', mood: 'normal' });
  msgs.push({ text: 'Ai kinh thì sẽ trúng lớn và bao nước mọi người nhé!', mood: 'normal' });
  msgs.push({ text: 'Hai người cùng kinh thì chia đôi nhé! 3 thì chia 3 nhé!', mood: 'normal' });
  // Chúc xuân vui (đã duyệt)
  msgs.push({ text: 'Năm mới chúc mọi nhà vui như trúng lô, tiền vô như nước sông Đà, tiền ra nhỏ giọt như cà phê phin nha!', mood: 'normal' });
  msgs.push({ text: 'Chúc ai chưa có bồ thì năm nay có đôi, ai có rồi thì thêm… thêm hạnh phúc, đừng thêm người nha!', mood: 'normal' });
  msgs.push({ text: 'Khai xuân rút quẻ nhẹ cái: năm nay khỏe re, ngủ ngon, lộc tới tới — còn lô tô thì để Dê Lửa lo!', mood: 'normal' });
  msgs.push({ text: 'Chúc mọi người năm mới ví dày như bánh chưng, bụng no như bánh tét, còn số đẹp thì để Dê Lửa rút!', mood: 'normal' });
  msgs.push({ text: 'Đầu năm nói nhỏ thôi: ai Kinh sớm thì bao lì xì, ai Kinh trễ thì… bao tinh thần cho vui!', mood: 'normal' });
  msgs.push({ text: 'Năm mới cầu gì được nấy, trừ cầu lô tô bị người khác Kinh trước — cái đó Dê Lửa không chịu trách nhiệm!', mood: 'normal' });
  return msgs[Math.floor(Math.random() * msgs.length)];
}
function scheduleRamble(state) {
  if (BotSing.rambleTimer) return; // đã có lịch, đừng reset liên tục (tv:state đến thường xuyên)
  if (!BotSing.enabled) return;
  const started = ((state && state.drawn) || []).length > 0;
  if (started || BotSing.planned || BotSing.speaking) return;
  const delay = 8000 + Math.floor(Math.random() * 3000); // 8-10s
  BotSing.rambleTimer = setTimeout(async () => {
    BotSing.rambleTimer = null;
    const s = lastConfigState || {};
    const startedNow = ((s.drawn) || []).length > 0 || !!s.maxWinnersReached;
    if (!BotSing.enabled || BotSing.planned || BotSing.speaking || startedNow) { scheduleRamble(s); return; }
    const msg = pickRambleMessage(s);
    botSetSpeaking(true);
    try {
      await playTtsText(msg.text, msg.mood);
    } finally {
      botSetSpeaking(false);
      scheduleRamble(lastConfigState || {});
    }
  }, delay);
}
function cancelRamble() {
  if (BotSing.rambleTimer) { clearTimeout(BotSing.rambleTimer); BotSing.rambleTimer = null; }
}
let lastConfigState = null;

/* ============================================================
   STATE / SOCKET
   ============================================================ */
function applyState(s) {
  lastConfigState = s || lastConfigState;
  lastConfig = s.config || lastConfig;
  if (typeof s.botSingLoto === 'boolean') BotSing.enabled = s.botSingLoto;
  if (typeof s.autoRunning === 'boolean') BotSing.autoRunning = s.autoRunning;
  const min = s.config && s.config.minNumber;
  const max = s.config && s.config.maxNumber;
  const gameId = s.gameId || '';
  const drawn = s.drawn || [];
  const betText = `${fmt(s.config && s.config.betPerTicket)}/vé`;
  if (tvRenderCache.bet !== betText) {
    tvRenderCache.bet = betText;
    $('tvBet').textContent = betText;
  }
  // Không dựng lại lồng cầu nếu ván/kho số không đổi.
  const physicsSig = `${min || 1}:${max || 90}:${gameId}:${drawn.length}`;
  if (tvRenderCache.physics !== physicsSig) {
    tvRenderCache.physics = physicsSig;
    Physics.ensure(min || 1, max || 90, drawn, gameId);
  }
  renderTvPlayers(s.participants || s.players);
  if (tvRenderCache.leaderVisible !== !!s.leaderboardVisible) {
    tvRenderCache.leaderVisible = !!s.leaderboardVisible;
    $('tvLeaderboard').classList.toggle('hidden', !s.leaderboardVisible);
  }
  renderLeaderboard(s.leaderboard);
  const rulesOn = !!(s.showRules ?? s.rulesVisible);
  if (tvRenderCache.rulesVisible !== rulesOn) {
    tvRenderCache.rulesVisible = rulesOn;
    $('tvRules').classList.toggle('hidden', !rulesOn);
  }
  if (window.LotoMascot && typeof window.LotoMascot.applyState === 'function') {
    window.LotoMascot.applyState(s);
  }
  if (typeof syncSfxState === 'function' && typeof s.sfxEnabled === 'boolean') {
    syncSfxState(s.sfxEnabled);
  }
  if (typeof s.bgmLobbyEnabled === 'boolean') Bgm.setLobby(s.bgmLobbyEnabled);
  if (typeof s.bgmPlayingEnabled === 'boolean') Bgm.setPlaying(s.bgmPlayingEnabled);
  if (!stateLoaded) {
    stateLoaded = true;
    if (s.winners && s.winners.length && s.maxWinnersReached) {
      showKinhOverlay(s.winners, s.prizePerWinner);
    } else if (s.winners && s.winners.length) {
      showWinners(s.winners.slice(-3).reverse(), s.prizePerWinner);
    }
  }
  const started = (s.drawn || []).length > 0 || !!s.maxWinnersReached;
  if (BotSing.enabled && !started) scheduleRamble(s);
  else cancelRamble();
}

socket.on('connect', () => socket.emit('tv:register'));
socket.on('tv:state', applyState);
socket.on('qr:ready', ({ dataUrl, joinUrl }) => {
  const img = $('tvQrImg');
  const url = $('tvQrUrl');
  if (img && dataUrl) img.src = dataUrl;
  if (url && joinUrl) url.textContent = joinUrl;
});

socket.on('draw:rolling', ({ min, max, mode, duration, gameId, botSing } = {}) => {
  cancelRamble();
  startLastDrawScramble(min || 1, max || 90);
  if (botSing && BotSing.enabled) {
    BotSing.planned = Object.assign({ gameId }, botSing);
  } else {
    BotSing.planned = null;
  }
  if (mode === 'physics') {
    Physics.startRoll(min || 1, max || 90, gameId, duration);
  }
  // BGM được điều khiển riêng bằng nút admin (bgm:lobby / bgm:playing).
  if (botSing && BotSing.enabled) {
    runBotSingSequence(Object.assign({ gameId }, botSing));
  }
});
socket.on('draw:result', ({ number } = {}) => {
  const botSequenceActive = !!(BotSing.enabled && BotSing.planned);
  // Trong bot sing sequence, sequence tự điều khiển quạt/bóng/audio.
  if (!botSequenceActive) {
    // Công bố số từ server là mốc dừng dứt khoát: tắt gió, bắt đầu hãm ngay.
    Physics.stopOnResult();
    BotSing.planned = null;
    stopBotAudio();
    try { LotoAudio.setDuck(false); } catch (e) {}
    try { window.LotoMascot && window.LotoMascot.endSpeech && window.LotoMascot.endSpeech(false); } catch (e) {}
  }
  // Bóng vật lý đã tự lăn qua ống vào ngăn xếp trên canvas ->
  // bật số vừa xổ với hiệu ứng ngay khoảnh khắc này.
  if (number !== undefined && number !== null) {
    showLastDraw(number);
    if (window.LotoMascot && typeof window.LotoMascot.onNumberRevealed === 'function') {
      window.LotoMascot.onNumberRevealed(number);
    }
  }
});
socket.on('host:kinh', ({ latest, winners, prizePerWinner }) => {
  // Tiến trình Kinh: chỉ cập nhật bảng nhỏ, KHÔNG mở overlay vinh danh.
  showWinners(latest && latest.length ? latest : winners.slice(-3), prizePerWinner);
  if (BotSing.enabled && latest && latest.length) {
    const sig = JSON.stringify(latest.map((w) => w.name + ':' + w.row + ':' + w.position));
    if (sig !== BotSing.lastWinSig) {
      BotSing.lastWinSig = sig;
      // chúc mừng sau khi nói xong việc khác
      (async () => {
        for (const w of latest) {
          if (!BotSing.enabled) break;
          // chờ nếu đang nói/hát
          const wait = () => new Promise((r) => {
            const t = setInterval(() => {
              if (!BotSing.speaking && !BotSing.planned) { clearInterval(t); r(); }
            }, 200);
            setTimeout(() => { clearInterval(t); r(); }, 15000);
          });
          await wait();
          botSetSpeaking(true);
          try { await playTtsText(`Chúc mừng ${w.name} đã thắng lớn! Lì xì mọi người đi nào`); }
          finally { botSetSpeaking(false); }
        }
      })();
    }
  }
});
socket.on('near:kinh', ({ players }) => {
  if (window.LotoMascot && typeof window.LotoMascot.onNearKinh === 'function') {
    window.LotoMascot.onNearKinh(players);
  }
  if (!BotSing.enabled || !players || !players.length) return;
  const started = !!(lastConfigState && (lastConfigState.drawn || []).length);
  if (!started) return; // chỉ nói trong game
  if (BotSing.speaking || BotSing.planned) return;
  const p = players[players.length - 1];
  const sig = `${p.name}|${p.row}|${p.missing}`;
  if (sig === BotSing.lastWaitingSig) return;
  BotSing.lastWaitingSig = sig;
  (async () => {
    botSetSpeaking(true);
    try { await playTtsText(`Ủa, người chơi ${p.name} đợi 1 hàng rồi nè`); }
    finally { botSetSpeaking(false); }
  })();
});
socket.on('kinh:progress', ({ message }) => {
  if (message) showKinhBanner(message);
});
socket.on('kinh:clear', () => {
  hideKinhBanner();
  hideKinhOverlay();
});
socket.on('game:limit-reached', ({ winners, prizePerWinner }) => {
  showKinhOverlay(winners, prizePerWinner);
  if (window.LotoMascot && typeof window.LotoMascot.onKinh === 'function') {
    window.LotoMascot.onKinh(winners);
  }
});
socket.on('tv:reload', () => {
  try { console.warn('[LOTO-DEBUG] tv:reload received', {t:Date.now()}); } catch(e) {}
  const u = new URL(location.href);
  u.searchParams.set('_r', String(Date.now()));
  location.replace(u.toString());
});

socket.on('bgm:lobby', ({ enabled } = {}) => { Bgm.setLobby(!!enabled); });
socket.on('auto:state', ({ running } = {}) => { BotSing.autoRunning = !!running; });
socket.on('bgm:playing', ({ enabled } = {}) => { Bgm.setPlaying(!!enabled); });
socket.on('tv:rules', ({ visible }) => {
  const on = !!visible;
  tvRenderCache.rulesVisible = on;
  $('tvRules').classList.toggle('hidden', !on);
});
socket.on('draw:cancel', () => {
  stopLastDrawScramble(); resetLastDraw(); Physics.cancel();
  BotSing.planned = null; stopBotAudio(); try { LotoAudio.setDuck(false); } catch (e) {}
  try { window.LotoMascot && window.LotoMascot.endSpeech && window.LotoMascot.endSpeech(false); } catch (e) {}
});
socket.on('game:reset', (payload) => {
  stateLoaded = false;
  tvRenderCache.physics = '';
  tvRenderCache.players = '';
  tvRenderCache.leaderboard = '';
  hideKinhBanner();
  hideKinhOverlay();
  clearWinner();
  resetLastDraw();
  BotSing.planned = null;
  BotSing.lastWaitingSig = '';
  BotSing.lastWinSig = '';
  stopBotAudio();
  try { LotoAudio.setDuck(false); } catch (e) {}
  if (window.LotoMascot && typeof window.LotoMascot.onGameReset === 'function') {
    window.LotoMascot.onGameReset();
  }
  // BGM không tự đổi ở đây; theo trạng thái nút admin.
  renderTvPlayers([]);
  Physics.reset(payload && payload.config && payload.config.minNumber || 1,
    payload && payload.config && payload.config.maxNumber || 90);
  scheduleRamble(lastConfigState || { config: payload && payload.config, drawn: [] });
});
socket.on('botSing:state', ({ enabled } = {}) => {
  BotSing.enabled = !!enabled;
  if (window.LotoMascot && typeof window.LotoMascot.setBotSingMode === 'function') {
    window.LotoMascot.setBotSingMode(BotSing.enabled);
  }
  if (BotSing.enabled) scheduleRamble(lastConfigState || {});
  else { cancelRamble(); if (!BotSing.planned) stopBotAudio(); }
});
socket.on('game:finished', ({ winners, prizePerWinner }) => {
  if (winners && winners.length) showKinhOverlay(winners, prizePerWinner);
});

/* ---------------- Đồng bộ trạng thái âm thanh từ Admin ---------------- */
function syncSfxState(enabled) {
  const on = !!enabled;
  LotoAudio.setEnabled(on);
  const hint = $('tvAudioHint');
  if (!hint) return;
  // Chỉ hiện gợi ý khi Admin đang bật âm thanh mà trình duyệt còn giữ AudioContext suspended.
  if (on && LotoAudio.ensureContext && LotoAudio.ensureContext() && LotoAudio.ensureContext().state === 'suspended') {
    hint.classList.remove('hidden');
  } else {
    hint.classList.add('hidden');
  }
}
socket.on('sfx:state', ({ enabled } = {}) => syncSfxState(enabled));

// Tự động mở khóa AudioContext ngay lần tương tác đầu tiên trên trang TV.
(function installTvAudioUnlock() {
  const hint = $('tvAudioHint');
  const unlock = () => {
    if (LotoAudio && typeof LotoAudio.unlock === 'function') LotoAudio.unlock();
    // Chỉ mở khóa âm thanh; nhạc nền chỉ phát theo trạng thái bật/tắt đã cấu hình.
    try { Bgm.apply(); } catch (e) {}
    if (hint) hint.classList.add('hidden');
    document.removeEventListener('click', unlock, true);
    document.removeEventListener('keydown', unlock, true);
    document.removeEventListener('pointerdown', unlock, true);
  };
  document.addEventListener('click', unlock, { capture: true });
  document.addEventListener('keydown', unlock, { capture: true });
  document.addEventListener('pointerdown', unlock, { capture: true });
})();
