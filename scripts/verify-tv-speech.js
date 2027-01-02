#!/usr/bin/env node
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const origin = 'http://127.0.0.1:3000';
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();

async function check() {
  assert.equal(run('docker', ['port', 'k3d-loto-verify-serverlb', '31000/tcp']), '127.0.0.1:3000');
  assert.equal(run('kubectl', ['--context', 'k3d-loto-verify', 'get', 'nodes', '-o', 'name']),
    'node/k3d-loto-verify-server-0');
  const browser = await chromium.launch();
  const release = Promise.withResolvers();
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    // Never claim a TV, send a draw result, or mutate the game from this check.
    await page.route(origin + '/socket.io/socket.io.js',
      route => route.fulfill({ contentType: 'application/javascript', body: 'window.io = () => ({ on() {}, emit() {} });' }));
    await page.route('**/api/tts?*', async route => {
      if (new URL(route.request().url()).searchParams.get('text') === 'Kiểm tra âm thanh.') {
        await route.fulfill({ status: 503 });
      } else {
        await release.promise;
        await route.continue();
      }
    });
    await page.goto(origin + '/tv.html', { waitUntil: 'domcontentloaded' });
    await page.locator('.tv-top h1').click();
    const speechRequested = page.waitForRequest(r => r.url().startsWith(origin + '/api/tts?'), { timeout: 10000 });
    await page.evaluate(() => { window.__speech = playTtsText('Con số bảy!'); });
    await speechRequested;
    assert.equal(await page.locator('#mascotBubble').isHidden(), true);
    assert.equal(await page.locator('#tvMascot.is-speaking').count(), 0);

    release.resolve();
    await page.locator('#mascotBubble.show').waitFor({ state: 'visible', timeout: 45000 });
    assert.equal(await page.locator('#mascotText').textContent(), 'Con số bảy!');
    assert.equal(await page.evaluate(() => window.__speech), 'ended');
    assert.equal(await page.locator('#mascotBubble').isHidden(), true);
    assert.equal(await page.locator('#mascotText').textContent(), '');
    assert.equal(await page.locator('#tvMascot.is-speaking').count(), 0);

    assert.equal(await page.evaluate(() => playTtsText('Kiểm tra âm thanh.')), 'error');
    assert.equal(await page.locator('#mascotBubble').isHidden(), true);
    console.log('Main TV: hidden before VieNeu, visible during playback, clear after end/error; no game events sent.');
  } finally {
    release.resolve();
    await browser.close();
  }
}

check().catch(error => { console.error(error.message); process.exitCode = 1; });
