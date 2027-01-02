#!/usr/bin/env node
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { chromium } = require('@playwright/test');
const { io } = require('../backend/node_modules/socket.io-client');

const base = 'http://127.0.0.1:3000';
const sockets = [];
const command = (bin, ...args) => execFileSync(bin, args, { encoding: 'utf8' }).trim();
function event(socket, name, match = () => true, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(name, receive);
      reject(new Error(`Timed out waiting for ${name}`));
    }, timeout);
    function receive(value) {
      if (!match(value)) return;
      clearTimeout(timer);
      socket.off(name, receive);
      resolve(value);
    }
    socket.on(name, receive);
  });
}
async function connect() {
  const socket = io(base, { reconnection: false, transports: ['websocket'] });
  sockets.push(socket);
  await event(socket, 'connect');
  return socket;
}

async function main() {
  assert.equal(command('docker', 'port', 'k3d-loto-verify-serverlb', '31000/tcp'), '127.0.0.1:3000');
  assert.equal(command('kubectl', '--context', 'k3d-loto-verify', 'get', 'nodes', '-o', 'name'),
    'node/k3d-loto-verify-server-0');
  const admin = await connect();
  const encoded = command('kubectl', '--context', 'k3d-loto-verify', '-n', 'loto', 'get',
    'secret', 'verify-client', '-o', 'jsonpath={.data.password}');
  const password = Buffer.from(encoded, 'base64').toString();
  const authenticated = event(admin, 'admin:authenticated');
  admin.emit('admin:login', { password });
  await authenticated;
  admin.emit('host:register');
  const reset = event(admin, 'game:reset');
  admin.emit('game:new');
  await reset;
  const configured = event(admin, 'game:reset');
  admin.emit('config:update', {
    maxPlayers: 8, maxTicketsPerPlayer: 1, betPerTicket: 1000,
    maxWinners: 1, rollSeconds: 10, autoRollSeconds: 9,
  });
  await configured;
  admin.emit('bot:state', { enabled: true });
  admin.emit('botSing:state', { enabled: true });

  const player = await connect();
  const playerId = `audio-${randomUUID().slice(0, 8)}`;
  const joined = event(player, 'ticket:assigned');
  admin.emit('admin:wallet-deposit', { playerId, name: playerId, amount: 1000 });
  player.emit('player:join', { playerId, name: playerId, ticketCount: 1 });
  await joined;
  const locked = event(player, 'ticket:locked');
  player.emit('ticket:lock', { playerId });
  await locked;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      window.__audioPlayback = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        const record = { src: this.currentSrc || this.src, ok: false };
        window.__audioPlayback.push(record);
        return play.apply(this, args).then(value => {
          record.ok = true;
          return value;
        }).catch(error => {
          record.error = error.name;
          throw error;
        });
      };
    });
    const voiceResponses = [];
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.name));
    page.on('response', response => {
      if (response.url().includes('/voice-data/')) voiceResponses.push(response.status());
    });
    await page.goto(`${base}/tv.html`);
    await page.mouse.click(60, 60);
    const started = event(admin, 'draw:rolling');
    const result = event(admin, 'draw:result', () => true, 120000);
    const rejected = event(admin, 'draw:error', () => true, 120000);
    admin.emit('draw:request', {});
    await started;
    const outcome = await Promise.race([
      result,
      rejected.then(({ message }) => { throw new Error(`TV audio draw rejected: ${message}`); }),
    ]);
    await sleep(1800);
    const audio = await page.evaluate(() => window.__audioPlayback);
    assert.ok(audio.some(item => item.ok), 'TV must successfully start a real audio asset');
    assert.ok(voiceResponses.some(status => status === 200 || status === 206), 'TV must fetch local voice-data');
    assert.deepEqual(pageErrors, []);
    console.log(JSON.stringify({
      physicsResult: outcome.number,
      audioPlayback: audio.filter(item => item.ok).length,
      voiceAssetResponses: voiceResponses.length,
      pageErrors: pageErrors.length,
    }));
  } finally {
    sockets.forEach(socket => socket.close());
    await browser.close();
  }
}

main().then(() => process.exit(0), error => {
  console.error(error.message);
  process.exit(1);
});
