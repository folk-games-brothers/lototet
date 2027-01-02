// Only the disposable, loopback-bound cluster may be used by this scenario.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { randomInt, randomUUID } = require('node:crypto');
const { chromium } = require('@playwright/test');
const { io } = require('../backend/node_modules/socket.io-client');
const base = 'http://127.0.0.1:3000';
const sockets = [];
const clients = 20;
const pace = () => sleep(randomInt(1000, 3001));
const command = (bin, ...args) => execFileSync(bin, args, { encoding: 'utf8' }).trim();
const kube = (...args) => command('kubectl', '--context', 'k3d-loto-verify', '-n', 'loto', ...args);

function event(socket, name, match = () => true, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout ${name}`)), timeout);
    function onMessage(data) {
      if (!match(data)) return;
      clearTimeout(timer);
      socket.off(name, onMessage);
      resolve(data);
    }
    socket.on(name, onMessage);
  });
}

async function connect() {
  const socket = io(base, { reconnection: false, transports: ['websocket'] });
  sockets.push(socket);
  await event(socket, 'connect');
  return socket;
}

async function run(browser) {
  assert.equal(command('docker', 'port', 'k3d-loto-verify-serverlb', '31000/tcp'), '127.0.0.1:3000');
  assert.equal(kube('get', 'nodes', '-o', 'name'), 'node/k3d-loto-verify-server-0');
  const admin = await connect();
  const loggedIn = event(admin, 'admin:authenticated');
  const password = Buffer.from(kube('get', 'secret', 'verify-client', '-o', 'jsonpath={.data.password}'), 'base64').toString();
  admin.emit('admin:login', { password });
  await loggedIn;
  admin.emit('host:register');
  const reset = event(admin, 'game:reset');
  admin.emit('game:new');
  await reset;
  const configured = event(admin, 'game:reset');
  admin.emit('config:update', { maxPlayers: 200, maxTicketsPerPlayer: 3, betPerTicket: 1000, maxWinners: 1, rollSeconds: 10, autoRollSeconds: 9 });
  const { config } = await configured;
  const noSong = event(admin, 'botSing:state', state => !state.enabled);
  admin.emit('botSing:state', { enabled: false });
  await noSong;
  admin.emit('bot:state', { enabled: false });
  const tv = await browser.newPage();
  let realTvRolls = 0;
  const errors = [];
  tv.on('pageerror', err => errors.push(err.name));
  tv.on('console', message => {
    if (message.type() === 'warning' && message.text().includes('[LOTO-DEBUG] startRoll')) realTvRolls++;
  });
  await tv.goto(`${base}/tv.html`);
  await tv.mouse.click(50, 50);
  const prefix = randomUUID().slice(0, 6);
  const codes = new Set();
  await Promise.all(Array.from({ length: clients }, async (_, i) => {
    await sleep(i * 1000);
    const socket = await connect();
    const playerId = `${prefix}-${i}`;
    const joining = event(admin, 'host:state', s => s.players.some(p => p.playerId === playerId));
    socket.emit('player:rename', { playerId, name: playerId });
    await joining;
    await pace();
    const funded = event(socket, 'wallet:summary', w => w.deposited === 3000);
    admin.emit('admin:wallet-deposit', { playerId, amount: 3000 });
    await funded;
    const assigned = event(socket, 'ticket:assigned');
    socket.emit('player:join', { playerId, name: playerId, ticketCount: 3 });
    const initial = await assigned;
    await pace();
    const selected = event(socket, 'ticket:assigned');
    socket.emit('ticket:change', { playerId, code: initial.code });
    await selected;
    await pace();
    const locked = event(socket, 'ticket:locked');
    socket.emit('ticket:lock', { playerId });
    const result = await locked;
    assert.equal(result.codes.length, 3);
    result.codes.forEach(code => codes.add(code));
  }));
  assert.equal(codes.size, 60);
  await tv.locator('#tvPlayersList').getByText(`${prefix}-0`, { exact: true }).first().waitFor({ state: 'attached' });
  console.log(`Players=${clients} unique tickets=${codes.size} funded=60000 roll=${config.rollSeconds}s pause=${config.autoRollSeconds}s`);
  let previousResult;
  const draws = [];
  const gaps = [];
  const settled = new Promise((resolve, reject) => {
    let timer;
    function deadline() {
      clearTimeout(timer);
      timer = setTimeout(() => reject(new Error('TV or game stalled')), 200000);
    }
    admin.on('draw:rolling', () => {
      if (previousResult) gaps.push(Date.now() - previousResult);
      deadline();
    });
    admin.on('draw:result', ({ number }) => {
      previousResult = Date.now();
      draws.push(number);
      console.log(new Date().toISOString(), 'draw', draws.length, number);
    });
    admin.on('draw:error', ({ message } = {}) => {
      const error = String(message || 'unknown');
      console.log('draw:error', error);
      if (!error.includes('Đang thử lại')) reject(new Error(`draw:error: ${error}`));
    });
    admin.on('game:finished', () => { clearTimeout(timer); resolve(); });
    deadline();
    admin.emit('auto:start');
  });
  await settled;
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(state.drawn, draws);
  assert.equal(draws.length, new Set(draws).size);
  assert.equal(state.playerCount, clients);
  assert.equal(state.prize, 60000);
  assert.ok(state.winners.length && state.maxWinnersReached);
  assert.ok(gaps.every(ms => ms >= config.autoRollSeconds * 1000 - 150));
  await tv.locator('#tvKinhOverlay:not(.hidden)').waitFor();
  assert.equal(realTvRolls, draws.length);
  assert.deepEqual(errors, []);
  console.log({ draws: draws.length, realTvRolls, minGapMs: Math.min(...gaps), prize: state.prize, winners: state.winners.length });
}

chromium.launch().then(async browser => {
  try { await run(browser); }
  finally {
    sockets.forEach(socket => socket.close());
    await browser.close();
  }
}).then(() => process.exit(0), err => { console.error(err.message); process.exit(1); });
