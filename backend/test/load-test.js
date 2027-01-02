#!/usr/bin/env node
/* ============================================================
   LOTO TET - LOAD TEST ĐỘC LẬP (chạy trên máy local)
   Chỉ dùng module có sẵn của dự án: Node core + socket.io-client
   (đã có trong backend/node_modules, không cần cài thêm).

   Chạy:
     node backend/test/run-load-smoke.js 50
     Real-time runs are launched only by the authenticated Test Console.
   ============================================================ */
const fs = require('node:fs');
const path = require('node:path');
const { maxTicketsPerPlayer, ticketCountForPlayer, ticketPlan } = require('./sandbox-ticket-plan');
// The production image omits devDependencies. Use Socket.IO's bundled client
// with Node 22's native WebSocket, not a runtime npm install.
const { io } = require(path.resolve(require.resolve('socket.io'), '../../client-dist/socket.io.js'));

function parseArgs(argv) {
  const out = {
    players: 20,
    url: '',
    password: process.env.SANDBOX_PASSWORD,
    realtime: false,
  };
  const flags = {
    '--players': 'players', '-p': 'players',
    '--url': 'url', '-u': 'url',
    '--password': 'password',
  };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eq = raw.indexOf('=');
    const name = eq >= 0 ? raw.slice(0, eq) : raw;
    if (name === '--realtime') { out.realtime = true; continue; }
    if (name === '--bot-sing') { out.botSing = true; continue; }
    const key = flags[name];
    if (!key) throw new Error('Unknown runner option');
    const value = eq >= 0 ? raw.slice(eq + 1) : argv[++i];
    if (value !== undefined) {
      if (key === 'players') out[key] = Number(value);
      else out[key] = value;
    }
  }
  const dir = process.env.DATA_DIR || '';
  const smoke = !out.realtime && /^loto-ci-load-smoke-\w{6}$/.test(path.basename(dir));
  const consoleRun = process.send && /^loto-console-\w{6}$/.test(path.basename(dir));
  if (!(smoke || consoleRun) || process.env.DB_SERVICE_URL || !out.password || !/^http:\/\/127\.0\.0\.1:\d+$/.test(out.url)
      || path.dirname(dir) !== require('node:os').tmpdir()
      || !fs.existsSync(path.join(dir, 'loto.db'))) {
    throw new Error('Use run-load-smoke.js or Test Console with an isolated database');
  }
  if (!Number.isInteger(out.players) || out.players < 1 || out.players > 50) throw new Error('Expected 1–50 players');
  if (out.botSing && (!out.realtime || !consoleRun)) throw new Error('BotSing requires an isolated real-time session');
  return out;
}


function event(socket, name, predicate = () => true, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(name, handler);
      reject(new Error(`Timeout ${name}`));
    }, timeout);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(name, handler);
      resolve(payload);
    }
    socket.on(name, handler);
  });
}

async function connect(url) {
  const socket = io(url, { reconnection: false, timeout: 5000, transports: ['websocket'] });
  await event(socket, 'connect', () => true, 10000);
  return socket;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}
function stats(values) {
  if (!values.length) return { count: 0, avg: 0, min: 0, p95: 0, p99: 0, max: 0 };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    avg: Math.round(sum / values.length),
    min: Math.round(Math.min(...values)),
    p95: Math.round(percentile(values, 95)),
    p99: Math.round(percentile(values, 99)),
    max: Math.round(Math.max(...values)),
  };
}
function row(label, value) { console.log(`  ${label.padEnd(34)} ${value}`); }
function hr(title) { console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 52 - title.length))}`); }

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  const { players, url, password } = opts;
  const sockets = [];
  const lockLatency = [];
  const drawLatency = [];
  let assigned = 0;
  let rejected = 0;
  let locked = 0;
  let drawResults = 0;
  const drawn = [];
  let drawErrors = 0;
  let lockErrors = 0;
  let joinTimeouts = 0;
  let lockTimeouts = 0;
  let joinMs = 0;
  let firstReject = null;
  let drawRollingAt = 0;

  console.log(`🚀 LOTO TET LOAD TEST · ${players} người chơi ảo · ${url}`);
  console.log('__PROGRESS__:' + JSON.stringify({ stage: 'init', percent: 10 }));
  try {
    const ping = await fetch(`${url}/api/state`, { redirect: 'error' });
    if (!ping.ok) throw new Error(`HTTP ${ping.status}`);
  } catch (error) {
    console.error(`❌ Không kết nối được server ${url}: ${error.message}`);
    process.exit(1);
  }

  const admin = await connect(url);
  sockets.push(admin);
  const authenticated = event(admin, 'admin:authenticated', () => true, 10000);
  admin.emit('admin:login', { password });
  await authenticated;
  admin.emit('host:register');
  if (opts.realtime) {
    await require('./sandbox-realtime')({ admin, event, connect, url, players, botSing: !!opts.botSing });
    process.exit(0);
  }

  const voiceOff = event(admin, 'botSing:state', s => !s.enabled);
  admin.emit('botSing:state', { enabled: false });
  await voiceOff;

  // Đảm bảo ván sạch trước khi đổi cấu hình (tránh bị khóa do state cũ).
  const reset = event(admin, 'game:reset', () => true, 30000);
  admin.emit('game:new');
  await reset;

  const { totalTickets } = ticketPlan(players);
  const maxPlayers = Math.max(200, totalTickets);
  const betPerTicket = 1000;
  const configured = event(admin, 'game:reset', s => s.config?.maxPlayers === maxPlayers, 60000);
  admin.emit('config:update', {
    maxPlayers, betPerTicket,
    maxWinners: 1, rollSeconds: 1, autoRollSeconds: 4.5,
  });
  await configured;

  // Nạp tiền cho toàn bộ người chơi ảo.
  for (let i = 1; i <= players; i++) {
    admin.emit('admin:wallet-deposit', { name: `Load${i}`, amount: 10000 });
  }
  // Barrier: socket.io xử lý tuần tự, nên khi settings:saved trả về thì mọi
  // lệnh nạp tiền phía trước đã xử lý xong. Không sleep cố định 300ms nữa.
  const depositsDone = event(admin, 'settings:saved', s => s.config?.maxTicketsPerPlayer === maxTicketsPerPlayer, 30000);
  admin.emit('settings:update', { maxTicketsPerPlayer });
  await depositsDone;

  // Mở các kết nối người chơi.
  const clients = [];
  const batchSize = 50;
  for (let offset = 0; offset < players; offset += batchSize) {
    const batch = await Promise.all(Array.from({ length: Math.min(batchSize, players - offset) }, () => connect(url)));
    clients.push(...batch);
    sockets.push(...batch);
  }

  hr('1) Tham gia phòng (đồng thời)');
  const joinStart = Date.now();
  const runJoin = (client, i) => new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      client.off('ticket:assigned', onAssigned);
      client.off('player:rejected', onRejected);
    };
    const finish = (ok, reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      if (ok) assigned++;
      else { rejected++; if (!firstReject) firstReject = reason || null; }
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      joinTimeouts++;
      cleanup();
      resolve();
    }, 30000);
    const count = ticketCountForPlayer(i + 1);
    const onAssigned = payload => finish(payload?.tickets?.length === count, 'Unexpected ticket count');
    const onRejected = (payload) => finish(false, payload && payload.message);
    client.once('ticket:assigned', onAssigned);
    client.once('player:rejected', onRejected);
    client.emit('player:join', { playerId: `load-${i + 1}`, name: `Load${i + 1}`, ticketCount: count });
  });
  await Promise.all(clients.map(runJoin));
  joinMs = Date.now() - joinStart;
  row('Thời gian tham gia', `${joinMs}ms`);
  row('Nhận vé / bị từ chối / timeout', `${assigned} / ${rejected} / ${joinTimeouts}`);
  if (firstReject) row('Lý do từ chối đầu tiên', firstReject);
  console.log('__PROGRESS__:' + JSON.stringify({ stage: 'joined', percent: 30 }));

  hr('2) Chốt vé (đồng thời)');
  const runLock = (client, i) => new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const cleanup = () => {
      client.off('ticket:locked', onLocked);
      client.off('ticket:error', onError);
    };
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      if (ok) { locked++; lockLatency.push(Date.now() - started); }
      else lockErrors++;
      resolve();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      lockTimeouts++;
      cleanup();
      resolve();
    }, 20000);
    const onLocked = payload => done(payload?.codes?.length === ticketCountForPlayer(i + 1));
    const onError = () => done(false);
    client.once('ticket:locked', onLocked);
    client.once('ticket:error', onError);
    client.emit('ticket:lock', { playerId: `load-${i + 1}` });
  });
  await Promise.all(clients.map(runLock));

  console.log('__PROGRESS__:' + JSON.stringify({ stage: 'locked', percent: 50 }));

  hr('3) Quay số liên tục');
  // Quick Smoke only.
  let finishedOk = false;
  admin.on('draw:rolling', ({ mode, drawn, gameId } = {}) => {
    if (mode !== 'physics') return;
    drawRollingAt = Date.now();
    const used = new Set(drawn || []);
    const available = [];
    for (let n = 1; n <= 90; n++) if (!used.has(n)) available.push(n);
    if (!available.length) return;
    const number = available[Math.floor(Math.random() * available.length)];
    setTimeout(() => admin.emit('draw:physics-result', { number, gameId }), 40);
  });
  admin.on('draw:result', ({ number }) => {
    drawn.push(number);
    drawResults++;
    if (drawRollingAt) drawLatency.push(Date.now() - drawRollingAt);
    drawRollingAt = 0;
    console.log('__PROGRESS__:' + JSON.stringify({
      stage: 'draw', draws: drawResults,
      percent: Math.min(95, 50 + drawResults * 0.5),
    }));
  });
  admin.on('draw:error', () => { drawErrors++; });
  admin.on('game:finished', () => { finishedOk = true; });
  admin.on('game:limit-reached', () => { finishedOk = true; });

  for (let i = 0; i < 90 && !finishedOk; i++) {
    const result = event(admin, 'draw:result', () => true, 20000);
    admin.emit('draw:request', {});
    await result;
    // Chờ event game:finished/game:limit-reached được giao trước khi gửi lượt tiếp.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const snapshot = await (await fetch(`${url}/api/state`)).json();
    if (snapshot.maxWinnersReached) { finishedOk = true; break; }
  }
  if (!finishedOk) throw new Error('Không có người Kinh sau 90 lượt xổ');

  hr('KẾT QUẢ LOAD TEST');
  const successes = assigned + locked + drawResults;
  const failures = rejected + lockErrors + drawErrors + joinTimeouts + lockTimeouts;
  const errorRate = successes + failures ? (failures / (successes + failures)) * 100 : 0;
  row('Tổng request thành công', successes);
  row('Tổng request thất bại', failures);
  row('Timeout join / lock', `${joinTimeouts} / ${lockTimeouts}`);
  row('Tỷ lệ lỗi', `${errorRate.toFixed(2)}%`);

  const lockStats = stats(lockLatency);
  const drawStats = stats(drawLatency);
  row('Chốt vé · trung bình / p95 / p99', `${lockStats.avg}ms / ${lockStats.p95}ms / ${lockStats.p99}ms (n=${lockStats.count})`);
  row('Kết quả xổ · trung bình / p95 / p99', `${drawStats.avg}ms / ${drawStats.p95}ms / ${drawStats.p99}ms (n=${drawStats.count})`);

  // Exercise the same read-only payout and ticket checks as the real TV run.
  const state = await (await fetch(`${url}/api/state`)).json();
  const { tickets: lockedTickets, paid, playersByTicketCount } =
    await require('./sandbox-realtime').verify(url, players, state.config, drawn, 10000);
  const expectedPrize = totalTickets * betPerTicket;
  const prizeOk = state.prize === expectedPrize;
  const consistent = assigned === players && locked === players && drawResults > 0
    && lockedTickets === totalTickets && failures === 0 && prizeOk
    && joinTimeouts === 0 && lockTimeouts === 0;

  row('Vé đã chốt / kỳ vọng', `${lockedTickets} / ${totalTickets}`);
  row('Tổng giải / tiền thu', `${state.prize}đ / ${expectedPrize}đ`);
  row('Số lượt xổ', drawResults);
  console.log('__IO__:' + JSON.stringify({
    input: { players, url, betPerTicket, maxTicketsPerPlayer },
    output: {
      success: successes, failures, errorRate: Number(errorRate.toFixed(2)),
      lockLatency: lockStats, drawLatency: drawStats,
      lockedTickets, playersByTicketCount, prize: state.prize, expectedPrize, paid, drawResults,
      joinTimeouts, lockTimeouts, joinMs, consistent,
    },
  }));
  console.log(consistent
    ? '\n✅ ĐẠT: tải ổn định, dữ liệu nhất quán cuối ván.'
    : '\n❌ KHÔNG ĐẠT: kiểm tra lại các chỉ số trên.');

  sockets.forEach((socket) => socket.close());
  process.exit(consistent ? 0 : 1);
})().catch((error) => {
  if (process.send) process.send({ stage: 'failed', reason: /^Timeout [\w:-]+$/.test(error.message) ? error.message : error.name });
  console.error('❌ Load test lỗi:', error && error.message ? error.message : error);
  process.exit(1);
});
