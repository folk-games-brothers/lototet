const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { createConsole } = require('./ui-server');

async function fixture(t, deadline) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'console-test-'));
  const old = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  const token = randomBytes(32).toString('hex');
  const server = createConsole(token, deadline);
  t.after(async () => {
    await server.shutdown();
    if (old === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = old;
    fs.rmdirSync(tmp); // fails if any sandbox data survived
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (route, opts = {}) => fetch(base + route, {
    ...opts, headers: { Authorization: `Bearer ${token}`, ...opts.headers },
  });
  const post = (route, body = {}) => get(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  async function until(stage) {
    for (let i = 0; i < 200; i++) {
      const events = await (await get('/api/report')).json();
      if (events.some(event => event.stage === stage)) return events;
      await sleep(50);
    }
    assert.fail(`Missing ${stage}`);
  }
  return { base, get, post, until, tmp };
}

test('fails closed, protects console and TV, exposes bounded health and metrics', async t => {
  assert.throws(() => createConsole(''));
  const { base, get, post } = await fixture(t);
  for (const route of ['/', '/api/report', '/api/events', '/tv.html', '/socket.io/', '/js/tv.js', '/js/tv-connection.js']) {
    assert.equal((await fetch(base + route)).status, 401);
  }
  assert.equal((await fetch(base + '/health')).status, 200);
  const metrics = await (await fetch(base + '/metrics')).text();
  assert.match(metrics, /http_requests_total\{method="GET",path="\/health",status="200"\} 1/);
  assert.equal((await get('/api/run')).status, 404);
  assert.equal((await get('/api/run', { method: 'POST', headers: { Origin: 'https://invalid.example' } })).status, 403);
  assert.equal((await post('/api/run', { players: 51 })).status, 400);
  assert.equal((await post('/api/run', { mode: 'unknown' })).status, 400);
  assert.equal((await post('/api/run', { mode: 'realtime-voice' })).status, 503);
});

test('voice routes are authenticated and pinned to an enabled realtime session', async t => {
  const voiceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-voice-fixture-'));
  t.after(() => fs.rmSync(voiceDir, { recursive: true }));
  const clip = Buffer.from('local test transport fixture');
  fs.writeFileSync(path.join(voiceDir, 'loto-voice-hatnoitiep-1.mp3'), clip);
  fs.mkdirSync(path.join(voiceDir, 'loto-25'));
  fs.writeFileSync(path.join(voiceDir, 'loto-25', '25.mp3'), clip);
  const wav = Buffer.alloc(48);
  wav.write('RIFF');
  wav.write('WAVE', 8);
  let spoken;
  let upstreamStatus = 200;
  let upstreamBody = wav;
  const tts = http.createServer((req, res) => {
    spoken = new URL(req.url, 'http://test.invalid').searchParams.get('text');
    res.statusCode = upstreamStatus;
    res.setHeader('Content-Type', 'audio/wav');
    res.end(upstreamBody);
  });
  tts.listen(0, '127.0.0.1');
  await once(tts, 'listening');
  t.after(() => new Promise(resolve => tts.close(resolve)));
  const previous = { dir: process.env.CONSOLE_VOICE_DATA_DIR, url: process.env.CONSOLE_TTS_URL };
  process.env.CONSOLE_VOICE_DATA_DIR = voiceDir;
  process.env.CONSOLE_TTS_URL = `http://127.0.0.1:${tts.address().port}`;
  let consoleFixture;
  try {
    consoleFixture = await fixture(t);
  } finally {
    if (previous.dir === undefined) delete process.env.CONSOLE_VOICE_DATA_DIR;
    else process.env.CONSOLE_VOICE_DATA_DIR = previous.dir;
    if (previous.url === undefined) delete process.env.CONSOLE_TTS_URL;
    else process.env.CONSOLE_TTS_URL = previous.url;
  }
  const { base, get, post, until } = consoleFixture;
  assert.equal((await (await get('/api/status')).json()).voiceAvailable, true);
  assert.equal((await get('/voice-data/loto-voice-hatnoitiep-1.mp3?run=none')).status, 404);
  const start = await post('/api/run', { mode: 'realtime-voice', players: 2 });
  assert.equal(start.status, 202);
  const { id } = await start.json();
  await until('waiting-tv');
  assert.equal((await get('/api/report?run=wrong')).status, 409);
  assert.equal((await (await get(`/api/report?run=${id}`)).json())[0].id, id);
  assert.equal((await post('/api/stop', { run: 'wrong' })).status, 409);
  assert.equal((await (await get('/api/status')).json()).id, id);
  const frontend = path.resolve(__dirname, '../../frontend');
  for (const file of ['tv.html', 'js/tv.js', 'js/mascot.js', 'js/tv-session-voice.js', 'css/tv.css']) {
    const route = `/${file}${file === 'tv.html' ? `?run=${id}` : ''}`;
    const response = await get(route);
    assert.equal(response.status, 200, route);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(frontend, file)), route);
  }
  const connection = await get('/js/tv-connection.js');
  assert.match(connection.headers.get('cache-control'), /no-store/);
  assert.equal(await connection.text(), `window.LotoTvConnection = ${JSON.stringify({ run: id, sessionVoice: true })};`);
  assert.equal((await get(`/api/session-voice/client.js?run=${id}`)).status, 404);
  const voiceClip = `/voice-data/loto-voice-hatnoitiep-1.mp3?run=${id}`;
  assert.equal((await fetch(base + voiceClip)).status, 401);
  assert.equal((await get('/voice-data/loto-voice-hatnoitiep-1.mp3?run=wrong')).status, 404);
  assert.deepEqual(Buffer.from(await (await get(voiceClip)).arrayBuffer()), clip);
  const partial = await get(`/voice-data/loto-25/25.mp3?run=${id}`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(partial.status, 206);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), clip.subarray(0, 4));
  assert.equal((await get(`/voice-data/loto-91/91.mp3?run=${id}`)).status, 404);
  assert.equal((await get(`/api/tts?run=${id}&text=${'a'.repeat(301)}`)).status, 400);
  assert.equal((await get(`/api/session-voice/greeting?run=${id}&players=1`)).status, 400);
  const text = 'hai mươi lăm!';
  const speech = await get(`/api/tts?run=${id}&text=${encodeURIComponent(text)}`);
  assert.equal(speech.status, 200);
  assert.deepEqual(Buffer.from(await speech.arrayBuffer()), wav);
  assert.equal(spoken, text);
  const failureUrl = `/api/tts?run=${id}&text=not-in-the-report`;
  const invalidBody = Buffer.from('upstream-body-not-in-the-report');
  upstreamBody = invalidBody;
  assert.equal((await get(failureUrl)).status, 502);
  upstreamStatus = 503;
  assert.equal((await get(failureUrl)).status, 502);
  const history = await (await get(`/api/report?run=${id}`)).json();
  const failures = history.filter(event => event.stage === 'voice-failed');
  assert.deepEqual(failures.map(({ reason, kind, status, upstreamStatus }) => ({
    reason, kind, status, upstreamStatus,
  })), [
    { reason: 'invalid-wav', kind: 'bot', status: 502, upstreamStatus: 200 },
    { reason: 'upstream-http', kind: 'bot', status: 502, upstreamStatus: 503 },
  ]);
  assert.ok(failures.every(event => Number.isInteger(event.elapsedMs) && event.elapsedMs >= 0));
  assert.doesNotMatch(JSON.stringify(history), /not-in-the-report/);
  assert.equal((await post('/api/stop')).status, 204);
  assert.equal((await get(voiceClip)).status, 404);
});

test('waits for authenticated TV, rejects parallel runs, stops before returning', async t => {
  const { get, post, until, tmp } = await fixture(t);
  assert.equal((await post('/api/run')).status, 202);
  assert.equal((await post('/api/run')).status, 409);
  const events = await until('waiting-tv');
  assert.equal(events[0].players, 20);
  assert.equal(events.at(-1).stage, 'waiting-tv');
  assert.equal((await get('/tv.html?run=wrong')).status, 409);
  assert.equal((await get(`/tv.html?run=${events[0].id}`)).status, 200);
  assert.equal((await post('/api/stop')).status, 204);
  assert.deepEqual(fs.readdirSync(tmp), []);
  assert.equal((await until('done')).at(-1).outcome, 'cancelled');
});

test('deadline reaps sandbox even with no SSE subscriber', async t => {
  const { post, until, tmp } = await fixture(t, 650);
  await post('/api/run');
  assert.equal((await until('done')).at(-1).outcome, 'deadline');
  assert.deepEqual(fs.readdirSync(tmp), []);
});

test('Quick Smoke uses its own SQLite and reports the actual ticket count', async t => {
  const { post, until, tmp } = await fixture(t);
  await post('/api/run', { mode: 'smoke', players: 20 });
  const events = await until('done');
  assert.equal(events.at(-1).outcome, 'passed');
  const summary = events.find(e => e.stage === 'summary');
  assert.equal(summary.lockedTickets, 50);
  assert.deepEqual(summary.playersByTicketCount, { 1: 5, 2: 5, 3: 5, 4: 5 });
  assert.equal(summary.prize, 50000);
  assert.deepEqual(fs.readdirSync(tmp), []);
});
