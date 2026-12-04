const { test, expect } = require('@playwright/test');

test('player joins and is visible on admin and TV screens', async ({ browser }) => {
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await admin.goto('/');
  await admin.locator('#adminPassword').fill('e2e-only-password');
  await admin.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(admin.locator('.app')).not.toHaveClass(/hidden/);

  const tv = await browser.newPage();
  await tv.goto('/tv.html');

  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  await player.goto('/play.html');
  await player.locator('#firstNameInput').fill('E2E Player');
  await player.getByRole('button', { name: 'Tiếp tục chọn vé' }).click();
  await player.getByRole('button', { name: /Nhận vé/ }).click();

  await expect(admin.getByText('E2E Player', { exact: true })).toBeVisible();
  await expect(tv.locator('#tvPlayersList').getByText('E2E Player', { exact: true })).toBeVisible();

  await adminContext.close();
  await playerContext.close();
});
