const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { awaitRound, milestones, observeTvMedia, observeTvSocket, opening, verifyTvRound } = require('./round-tv');

const origin = 'http://frontend:3000';
const playerCount = 20;
const ticketCount = 50;
const roundTimeout = 60 * 60_000;
const money = value => Number(value).toLocaleString('vi-VN') + 'đ';
const pad = number => String(number).padStart(2, '0');

test.use({ trace: 'off', video: 'off', screenshot: 'off' });

test.beforeAll(({}, info) => {
  if (process.env.LOTO_COMPOSE_E2E !== '1' || info.project.use.baseURL !== origin) {
    throw new Error('Run the full round only with the isolated Compose E2E runner at http://frontend:3000');
  }
  if (!process.env.LOTO_E2E_ADMIN_PASSWORD) throw new Error('The Compose admin password is required');
  if (process.env.PWDEBUG || /(^|[\s,])(pw[^,\s]*|\*)/.test(process.env.DEBUG || '')) {
    throw new Error('Disable Playwright debug logging before running with the Compose admin password');
  }
});

async function appJson(request, path) {
  const response = await request.get(origin + path, { maxRedirects: 0, timeout: 15_000 });
  try {
    expect(response.status(), path).toBe(200);
    return await response.json();
  } finally {
    await response.dispose();
  }
}

async function checkVoiceAssets(request) {
  const pool = await appJson(request, '/api/voice-pool');
  expect(pool.numbers, 'authorized recording pool must cover the whole cage')
    .toEqual(Array.from({ length: 90 }, (_, index) => index + 1));
  const available = await Promise.all([...opening, ...milestones].map(async path => {
    const response = await request.head(origin + path, { maxRedirects: 0, timeout: 15_000 });
    try {
      return response.ok() && Number(response.headers()['content-length']) > 0;
    } finally {
      await response.dispose();
    }
  }));
  expect(available.slice(0, opening.length), 'opening playlist assets').toEqual([true, true, true]);
  expect(available.slice(opening.length), 'a fourth-draw continuation asset').toContain(true);
  return pool;
}

function socketReply(socket, success, failures, send) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(`Timed out waiting for ${success}`)), 25_000);
    function finish(error, data) {
      clearTimeout(timer);
      socket.off(success, onSuccess);
      for (const event of failures) socket.off(event, onFailure);
      socket.off('disconnect', onDisconnect);
      if (error) reject(error);
      else resolve(data);
    }
    function onSuccess(data) { finish(null, data); }
    function onFailure(data) { finish(new Error(`${success} rejected: ${data?.message || 'Socket.IO error'}`)); }
    function onDisconnect() { finish(new Error(`Socket.IO disconnected while awaiting ${success}`)); }
    socket.once(success, onSuccess);
    for (const event of failures) socket.once(event, onFailure);
    socket.once('disconnect', onDisconnect);
    send();
  });
}

function adminCard(admin, name) {
  return admin.locator('.player-accordion').filter({
    has: admin.getByText(name, { exact: true }),
  });
}

async function expandCard(card) {
  const row = card.locator('.player-row');
  if (await row.getAttribute('aria-expanded') === 'false') await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}

async function lockBrowserPlayer(player, admin, participant, bet) {
  await player.evaluate(() => {
    socket.once('ticket:assigned', ({ gameId }) => { window.composeGameId = gameId; });
  });
  await player.locator('#firstNameInput').fill(participant.name);
  await player.getByRole('button', { name: 'Tiếp tục chọn vé' }).click();
  await player.locator('#ticketCount').selectOption(String(participant.count));
  const card = adminCard(admin, participant.name);
  await expandCard(card);
  await card.locator('[data-action="deposit-quick"]').click();
  await expect(player.locator('#walletDeposited')).toHaveText(money(participant.count * bet));
  await player.locator('#btnJoin').click();
  await expect(player.locator('#rowsGrid .loto-row')).toHaveCount(9);
  await player.locator('#btnLock').click();
  await expect(player.locator('#lockStatus')).toBeVisible();
  const assigned = await player.evaluate(() => ({ tickets: myTickets, playerId, gameId: window.composeGameId }));
  return Object.assign(participant, assigned);
}

async function lockSocketPlayer(admin, participant, bet, createSocket) {
  const playerId = randomUUID();
  const client = createSocket();
  client.on('wallet:summary', wallet => { participant.wallet = wallet; });
  client.on('ticket:update', ({ drawn, wallet }) => { participant.drawn = drawn; participant.wallet = wallet; });
  await socketReply(client, 'connect', ['connect_error'], () => client.connect());
  client.emit('player:rename', { playerId, name: participant.name });
  await admin.waitForFunction(id => state.players?.some(entry => entry.playerId === id && entry.awaitingTicket),
    playerId, { timeout: 25_000, polling: 100 });
  // Subscribe to the real player's wallet before asking Admin to fund it.
  const deposit = socketReply(client, 'wallet:summary', [], () => {});
  const [wallet] = await Promise.all([deposit, admin.evaluate(data => {
    socket.emit('admin:wallet-deposit', data);
  }, { playerId, amount: participant.count * bet })]);
  expect(wallet).toEqual({
    deposited: participant.count * bet, winnings: 0, debt: 0,
  });
  const assigned = await socketReply(client, 'ticket:assigned', ['player:rejected', 'player:waiting'], () => {
    client.emit('player:join', { playerId, name: participant.name, ticketCount: participant.count });
  });
  expect(assigned.wallet).toEqual({ deposited: participant.count * bet, winnings: 0, debt: 0 });
  const locked = await socketReply(client, 'ticket:locked', ['ticket:error'], () => client.emit('ticket:lock', { playerId }));
  expect(locked.name).toBe(participant.name);
  const tickets = assigned.tickets.map(ticket => ({ ...ticket, locked: locked.codes.includes(ticket.code) }));
  return Object.assign(participant, { playerId, gameId: assigned.gameId, tickets });
}

function verifyIssuedTickets(participants) {
  const codes = new Set();
  const countByPurchase = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const participant of participants) {
    countByPurchase[participant.count]++;
    expect(participant.tickets).toHaveLength(participant.count);
    for (const ticket of participant.tickets) {
      expect(ticket).toMatchObject({ name: participant.name, locked: true });
      expect(codes.has(ticket.code), `duplicate ticket ${ticket.code}`).toBe(false);
      codes.add(ticket.code);
      expect(ticket.rows).toHaveLength(9);
      for (const row of ticket.rows) {
        expect(row.cells).toHaveLength(9);
        const numbers = row.cells.filter(Boolean).map(cell => cell.value);
        expect(new Set(numbers).size).toBe(5);
        expect(numbers.every(value => Number.isInteger(value) && value >= 1 && value <= 90)).toBe(true);
      }
    }
  }
  expect(codes.size).toBe(ticketCount);
  expect(countByPurchase).toEqual({ 1: 5, 2: 5, 3: 5, 4: 5 });
  return countByPurchase;
}

function expectedKinh(participants, drawn, winnerLimit) {
  const tickets = participants.flatMap(({ playerId, name, tickets }) =>
    tickets.map(({ code, rows }) => ({ name, playerId, code,
      rows: rows.map(row => row.cells.filter(Boolean).map(cell => cell.value)) })));
  const drawnSet = new Set();
  const winners = [];
  const awarded = new Set();
  for (const [index, number] of drawn.entries()) {
    drawnSet.add(number);
    for (const { playerId, name, code, rows } of tickets) {
      if (awarded.has(code)) continue;
      const row = rows.findIndex(numbers => numbers.every(value => drawnSet.has(value))) + 1;
      if (row === 0) continue;
      awarded.add(code);
      winners.push({ playerId, name, code, row });
    }
    if (winners.length >= winnerLimit) {
      expect(index + 1, 'auto draw must stop on the first draw reaching the KINH limit').toBe(drawn.length);
      break;
    }
  }
  expect(winners.length).toBeGreaterThanOrEqual(winnerLimit);
  return winners;
}

function winnerIdentity({ playerId, name, code, row }) {
  return { playerId, name, code, row };
}

function winnersByCode(winners) {
  return winners.map(winnerIdentity).sort((first, second) => first.code.localeCompare(second.code));
}

async function verifyPublicState(request, participants, expected, gameId, drawn, prize, share) {
  const state = await appJson(request, '/api/state');
  expect(state).toMatchObject({
    drawn, playerCount, issued: ticketCount, maxWinnersReached: true, prize, prizePerWinner: share,
  });
  expect(winnersByCode(state.winners)).toEqual(winnersByCode(expected));
  expect(state.winners.map(winner => winner.position)).toEqual(expected.map((_, index) => index + 1));
  expect(state.players.map(({ name, code }) => ({ name, code })))
    .toEqual(expect.arrayContaining(participants.map(p => ({ name: p.name, code: p.tickets.map(t => t.code).join(', ') }))));
  const history = state.history.filter(entry => entry.id === gameId);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({ drawn, players: playerCount, issued: ticketCount });
  expect(winnersByCode(history[0].winners)).toEqual(winnersByCode(expected));
  return state;
}

async function verifyAndPay(admin, player, participants, expected, prize, share) {
  await expect(admin.locator('#resultModal')).toHaveClass(/show/);
  await expect(admin.locator('#resultMeta')).toContainText(money(prize));
  await admin.locator('#btnCloseResult').click();

  const amounts = participants.map(participant => {
    const winCount = expected.filter(winner => winner.name === participant.name).length;
    return { ...participant, winCount, reward: winCount * share };
  });
  for (const { name, reward } of amounts) {
    const card = adminCard(admin, name);
    await expect(card.locator('[data-field="deposited"]')).toHaveAttribute('data-value', '0');
    await expect(card.locator('[data-field="winnings"]')).toHaveAttribute('data-value', String(reward));
    await expect(card.locator('.player-total-won b')).toHaveText(money(reward));
  }
  await expect(player.locator('#walletWon')).toHaveText(money(amounts[0].reward));
  await expect.poll(() => participants.slice(1).map(participant => participant.wallet?.winnings))
    .toEqual(amounts.slice(1).map(({ reward }) => reward));

  for (const { name, reward } of amounts.filter(entry => entry.reward > 0)) {
    const card = adminCard(admin, name);
    await expandCard(card);
    admin.once('dialog', dialog => dialog.accept());
    await card.locator('[data-action="pay-reward"]').click();
    await expect(card.locator('[data-field="winnings"]')).toHaveAttribute('data-value', '0');
    await expect(card.locator('.player-total-won b')).toHaveText(money(reward));
  }
  await expect(player.locator('#walletWon')).toHaveText(money(0));
  return amounts;
}

test('main Admin, Player and TV settle a full automatic BotSing round', async ({ browser, request }) => {
  test.setTimeout(roundTimeout);
  const contexts = [];
  const clients = [];
  const { io } = require('../backend/node_modules/socket.io-client');
  function createSocket() {
    const client = io(origin, { autoConnect: false, reconnection: false, timeout: 10_000, transports: ['websocket'] });
    clients.push(client);
    return client;
  }
  async function newPage() {
    const context = await browser.newContext({ baseURL: origin, serviceWorkers: 'block' });
    contexts.push(context);
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort('blockedbyclient'));
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    return page;
  }

  try {
    const [initial, voicePool] = await Promise.all([
      appJson(request, '/api/state'),
      checkVoiceAssets(request),
    ]);
    expect(initial, 'fresh disposable round').toMatchObject({
      drawn: [], playerCount: 0, issued: 0, waitingPlayers: 0, winners: [], history: [],
      config: { minNumber: 1, maxNumber: 90, rollSeconds: 10, autoRollSeconds: 9, maxWinners: 2, betPerTicket: 5000 },
    });
    const { betPerTicket: bet, maxWinners: winnerLimit, rollSeconds } = initial.config;
    const prize = ticketCount * bet;
    const participants = Array.from({ length: playerCount }, (_, index) =>
      ({ name: `Compose E2E ${pad(index + 1)}`, count: index % 4 + 1 }));
    const [admin, player, tv] = await Promise.all([newPage(), newPage(), newPage()]);
    const ttsResponses = new Set();
    tv.on('response', response => {
      const url = new URL(response.url());
      if (url.origin !== origin || url.pathname !== '/api/tts' || !response.ok()) return;
      const headers = response.headers();
      if (headers['content-type']?.startsWith('audio/wav') &&
          ['HIT', 'MISS'].includes(headers['x-tts-cache'])) ttsResponses.add(url.href);
    });

    await test.step('Configure four-ticket purchases through Admin and open the main TV', async () => {
      await admin.goto('/');
      await admin.locator('#adminPassword').waitFor({ state: 'visible' });
      // Keep the value out of locator actions, reporter titles and test artifacts.
      await admin.evaluate(password => { document.querySelector('#adminPassword').value = password; },
        process.env.LOTO_E2E_ADMIN_PASSWORD);
      await admin.getByRole('button', { name: 'Đăng nhập' }).click();
      await expect(admin.locator('.app')).toBeVisible();
      // The app is shown on login before the first host:state is rendered.
      // Wait for that snapshot so it cannot overwrite the edit before blur.
      await admin.waitForFunction(() => Number.isInteger(state.config.maxTicketsPerPlayer));
      if (initial.config.maxTicketsPerPlayer !== 4) {
        const limit = admin.locator('#cfgMaxPerPlayer');
        await limit.click();
        await limit.fill('4');
        await limit.press('Tab');
        await expect.poll(async () => (await appJson(request, '/api/state')).config.maxTicketsPerPlayer,
          { timeout: 15_000 }).toBe(4);
      }
      await expect(admin.locator('#btnBotSing')).toHaveAttribute('aria-pressed', 'true');
      await observeTvMedia(tv);
      await Promise.all([tv.goto('/tv.html'), player.goto('/play.html')]);
      await expect(tv.locator('#tvBet')).toHaveText(`${money(bet)}/vé`);
      await observeTvSocket(tv);
      await tv.bringToFront();
      await tv.locator('.tv-top h1').click();
    });

    let countByPurchase;
    let gameId;
    await test.step('Fund, issue and lock 50 real tickets for 20 players', async () => {
      await lockBrowserPlayer(player, admin, participants[0], bet);
      for (let offset = 1; offset < participants.length; offset += 4) {
        await Promise.all(participants.slice(offset, offset + 4).map(participant =>
          lockSocketPlayer(admin, participant, bet, createSocket)));
      }
      countByPurchase = verifyIssuedTickets(participants);
      gameId = participants[0].gameId;
      expect(gameId).toMatch(/^[A-Z0-9]+$/);
      expect(participants.every(participant => participant.gameId === gameId)).toBe(true);
      const lobby = await appJson(request, '/api/state');
      expect(lobby).toMatchObject({ playerCount, issued: ticketCount, drawn: [], prize });
      await expect(admin.locator('#statPrize')).toHaveText(money(prize));
      await expect(tv.locator('#tvPlayersList .tv-ticket-status.locked')).toHaveCount(playerCount);
    });

    await test.step('Play and complete genuine VieNeu lobby speech', async () => {
      await tv.waitForFunction(() => window.composeRound.media.some(clip =>
        clip.path === '/api/tts' && clip.nativePlaying && clip.nativeEnded &&
        clip.speaksRequest && clip.duration > 0) && !BotSing.speaking,
      undefined, { timeout: 180_000 });
      const lobbySpeech = await tv.evaluate(() => window.composeRound.media
        .filter(clip => clip.path === '/api/tts' && clip.nativePlaying && clip.nativeEnded && clip.speaksRequest)
        .map(clip => clip.url));
      expect(lobbySpeech.some(url => ttsResponses.has(url)), 'TV played a VieNeu WAV response').toBe(true);
    });
    const observed = await test.step('Run automatic BotSing until the round settles', async () => {
      await admin.locator('#btnAuto').click();
      await tv.bringToFront();
      return awaitRound(tv, roundTimeout - 60_000);
    });
    const round = await test.step('Verify opening, continuation, physical landings and LED reveals', () =>
      verifyTvRound(observed, voicePool, gameId, rollSeconds * 1000));

    await test.step('Verify KINH, history, prize allocation and payout', async () => {
      const { drawn, finished, ...playback } = round;
      const winners = expectedKinh(participants, drawn, winnerLimit);
      expect(winnersByCode(finished.winners)).toEqual(winnersByCode(winners));
      const share = Math.floor(prize / winners.length / 1000) * 1000;
      expect(finished.prizePerWinner).toBe(share);
      await verifyPublicState(request, participants, winners, gameId, drawn, prize, share);
      await expect(tv.locator('#tvLastBall')).toHaveText(pad(drawn.at(-1)));
      await expect(player.locator('#lastNumber')).toHaveText(pad(drawn.at(-1)));
      await expect(tv.locator('#tvKinhOverlay')).toBeVisible();
      const tvWinners = tv.locator('#tvKinhWinners .kinh-card');
      await expect(tvWinners).toHaveCount(winners.length);
      for (const [index, winner] of finished.winners.entries()) {
        await expect(tvWinners.nth(index).locator('.kinh-card-name')).toHaveText(winner.name);
        await expect(tvWinners.nth(index).locator('.kinh-card-ticket')).toHaveText(`Vé ${winner.code}`);
        await expect(tvWinners.nth(index).locator('.kinh-card-money')).toHaveText(money(share));
      }

      const accounts = await verifyAndPay(admin, player, participants, winners, prize, share);
      expect(accounts.reduce((total, { reward }) => total + reward, 0)).toBe(share * winners.length);
      await expect.poll(() => participants.slice(1).every(participant =>
        participant.drawn?.length === drawn.length &&
        participant.drawn.every((number, index) => number === drawn[index]) &&
        participant.wallet?.winnings === 0 && participant.wallet?.deposited === 0 && participant.wallet?.debt === 0))
        .toBe(true);
      await admin.locator('#btnLeaderboard').click();
      await expect.poll(async () => (await appJson(request, '/api/state')).leaderboardVisible).toBe(true);
      const paid = await verifyPublicState(request, participants, winners, gameId, drawn, prize, share);
      expect(paid.leaderboard).toHaveLength(accounts.filter(account => account.reward > 0).length);
      expect(paid.leaderboard).toEqual(expect.arrayContaining(accounts.filter(account => account.reward > 0)
        .map(({ name, reward }) => ({ name, totalWon: reward, winnings: 0 }))));

      const summary = {
        gameId, playerCount, ticketCount, countByPurchase, betPerTicket: bet, winnerLimit, drawn,
        prize, prizePerWinner: share, awarded: share * winners.length,
        unallocatedRemainder: prize - share * winners.length, winners, playback: { ...playback, vieneuLobby: true },
        accounts: accounts.map(({ name, playerId, count, tickets, winCount, reward }) => ({
          name, playerId, ticketCodes: tickets.map(ticket => ticket.code), count,
          deposited: 0, debt: 0, winnings: 0, totalWon: reward,
          transactions: [
            { type: 'deposit', amount: count * bet },
            { type: 'game-start', amount: -count * bet, gameId },
            ...Array.from({ length: winCount }, () => ({ type: 'prize', amount: share, gameId })),
            ...(reward > 0 ? [{ type: 'reward-paid', amount: reward }] : []),
          ],
        })),
      };
      const resultsDir = join(process.cwd(), 'test-results');
      await mkdir(resultsDir, { recursive: true });
      await writeFile(join(resultsDir, 'compose-main-round.json'), JSON.stringify(summary, null, 2) + '\n');
    });
  } finally {
    for (const client of clients) client.close();
    await Promise.all(contexts.map(context => context.close()));
  }
});
