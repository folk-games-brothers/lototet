const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const frontend = path.resolve(__dirname, '../frontend');
const origin = 'http://greetings.test';
const run = 'greeting-fixture';
const audio = Buffer.alloc(44 + 3 * 16000 * 2); // Three seconds of silent PCM.
audio.write('RIFF');
audio.writeUInt32LE(audio.length - 8, 4);
audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16);
audio.writeUInt16LE(1, 20);
audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(16000, 24);
audio.writeUInt32LE(32000, 28);
audio.writeUInt16LE(2, 32);
audio.writeUInt16LE(16, 34);
audio.write('data', 36);
audio.writeUInt32LE(audio.length - 44, 40);

for (const [first, second] of [[2, 3], [3, 2]]) {
  test(`TV finishes greeting ${first} arrivals before greeting the next ${second}`, async ({ page }) => {
    const requests = [];
    await page.addInitScript(() => {
      window.greetingMedia = [];
      window.sendArrivalEvent = event => window.greetingFeed.onmessage?.({ data: JSON.stringify(event) });
      window.EventSource = class FixtureEvents {
        constructor() { window.greetingFeed = this; }
        close() { this.onmessage = null; }
      };
      const original = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        const source = new URL(this.src, location.origin);
        const players = source.searchParams.get('players');
        if (source.pathname === '/api/session-voice/greeting') {
          for (const name of ['playing', 'ended']) {
            this.addEventListener(name, () => window.greetingMedia.push([name, players]), { once: true });
          }
        }
        return original.apply(this, args);
      };
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/socket.io/socket.io.js') {
        return route.fulfill({ contentType: 'application/javascript', body: 'window.io = () => ({ on() {}, emit() {} });' });
      }
      if (url.pathname === '/js/tv-connection.js') {
        return route.fulfill({ contentType: 'application/javascript',
          body: `window.LotoTvConnection = ${JSON.stringify({ run, sessionVoice: true })};` });
      }
      if (url.pathname === '/api/session-voice/greeting') {
        expect(url.searchParams.get('run')).toBe(run);
        requests.push(url.searchParams.get('players'));
        return route.fulfill({ contentType: 'audio/wav', body: audio });
      }
      if (url.pathname.startsWith('/audio/bgm/')) return route.fulfill({ contentType: 'audio/wav', body: audio });
      const file = path.resolve(frontend, '.' + url.pathname);
      if (file.startsWith(frontend + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        return route.fulfill({ path: file });
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto(`${origin}/tv.html?run=${run}`);
    await page.locator('.tv-top h1').click();
    await page.evaluate(({ run, first }) => {
      window.sendArrivalEvent({ stage: 'starting', id: run });
      for (let player = 1; player <= first; player++) window.sendArrivalEvent({ stage: 'joined', player, name: `Load${player}` });
    }, { run, first });
    await page.waitForFunction(() => window.greetingMedia.some(([name]) => name === 'playing'));
    await page.evaluate(({ first, second }) => {
      for (let player = first + 1; player <= first + second; player++) {
        window.sendArrivalEvent({ stage: 'joined', player, name: `Load${player}` });
      }
    }, { first, second });
    expect(await page.locator('#mascotText').textContent()).toContain('Load1');
    const a = Array.from({ length: first }, (_, i) => i + 1).join(',');
    const b = Array.from({ length: second }, (_, i) => i + first + 1).join(',');
    await page.waitForFunction(players => window.greetingMedia.some(([name, ids]) => name === 'ended' && ids === players), b);
    expect(requests).toEqual([a, b]);
    expect(await page.evaluate(() => window.greetingMedia)).toEqual([
      ['playing', a], ['ended', a], ['playing', b], ['ended', b],
    ]);
    await expect(page.locator('#mascotBubble')).toBeHidden();
  });
}
