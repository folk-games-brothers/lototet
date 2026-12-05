const { test, expect } = require('@playwright/test');
const { io } = require('../backend/node_modules/socket.io-client');

function socketEvent(socket, eventName, predicate = () => true, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, onEvent);
      reject(new Error(`Timed out waiting for ${eventName}`));
    }, timeout);
    function onEvent(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(eventName, onEvent);
      resolve(payload);
    }
    socket.on(eventName, onEvent);
  });
}

async function connectAdmin(baseURL) {
  const socket = io(baseURL, { reconnection: false, timeout: 5000 });
  await socketEvent(socket, 'connect');
  const authenticated = socketEvent(socket, 'admin:authenticated');
  socket.emit('admin:login', { password: 'e2e-only-password' });
  await authenticated;
  socket.emit('host:register');
  return socket;
}

test('admin, player and TV complete a ticket-to-KINH-to-payout flow', async ({ browser, baseURL }) => {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await admin.goto('/');
  await admin.locator('#adminPassword').fill('e2e-only-password');
  await admin.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(admin.locator('.app')).not.toHaveClass(/hidden/);

  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  const tv = await browser.newPage();
  await player.goto('/play.html');
  await tv.goto('/tv.html');

  const adminControl = await connectAdmin(baseURL);
  try {
    const configured = socketEvent(adminControl, 'host:state', (state) =>
      state.config?.maxWinners === 1 && state.config?.betPerTicket === 1000);
    adminControl.emit('config:update', {
      maxPlayers: 8,
      maxTicketsPerPlayer: 1,
      betPerTicket: 1000,
      rollSeconds: 2,
      autoRollSeconds: 1,
      maxWinners: 1,
    });
    await configured;

    await player.locator('#firstNameInput').fill('E2E Happy Path');
    await player.getByRole('button', { name: 'Tiếp tục chọn vé' }).click();
    await player.locator('#ticketCount').selectOption('1');
    const walletDeposited = socketEvent(adminControl, 'host:state');
    adminControl.emit('admin:wallet-deposit', { name: 'E2E Happy Path', amount: 5000 });
    await walletDeposited;

    const assigned = socketEvent(adminControl, 'host:state', (state) =>
      state.players?.some((entry) => entry.name === 'E2E Happy Path'));
    await player.locator('#btnJoin').click();
    await assigned;
    await expect(player.locator('#lotoSerial')).not.toHaveText('');
    await expect(player.locator('#rowsGrid .loto-row')).toHaveCount(9);
    const firstRowNumbers = await player.locator('#rowsGrid .loto-row').first()
      .locator('.loto-cell:not(.blank)').allTextContents();
    const drawNumbers = firstRowNumbers.map((value) => Number(value.trim()));
    expect(drawNumbers).toHaveLength(5);
    expect(drawNumbers.every((number) => Number.isInteger(number) && number >= 1 && number <= 90)).toBe(true);

    await player.locator('#btnLock').click();
    await expect(player.locator('#lockStatus')).toBeVisible();
    await expect(admin.locator('#playerList')).toContainText('E2E Happy Path');
    await expect(tv.locator('#tvPlayersList')).toContainText('E2E Happy Path');

    for (const number of drawNumbers) {
      const result = socketEvent(adminControl, 'draw:result', (payload) => payload.number === number);
      adminControl.emit('draw:request', { manual: number });
      await result;
    }

    await expect(player.locator('.loto-row.row-kinh')).toHaveCount(1, { timeout: 15000 });
    await expect(tv.locator('#tvKinhOverlay')).not.toHaveClass(/hidden/, { timeout: 15000 });
    await expect(tv.locator('#tvKinhWinners')).toContainText('E2E Happy Path');
    await expect(admin.locator('#playerList')).toContainText('Tiền thưởng');

    const playerCard = admin.locator('.player-accordion').filter({ hasText: 'E2E Happy Path' });
    await playerCard.locator('.player-row').click();
    admin.once('dialog', (dialog) => dialog.accept());
    await playerCard.locator('[data-action="pay-reward"]').click();
    await expect(player.locator('#walletWon')).toHaveText(/0/);
    await expect(playerCard).toContainText('Thành tích');
  } finally {
    adminControl.close();
    await adminContext.close();
    await playerContext.close();
  }
});
