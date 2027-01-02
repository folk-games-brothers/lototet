#!/usr/bin/env node
const express = require('express');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const { createInterface } = require('node:readline');
const { configureVoice, resolveVoiceFile, greetingSpeech, synthesize, VoiceResponseError } = require('./sandbox-voice');
const frontend = path.resolve(__dirname, '../../frontend');

function child(file, args, env) {
  const proc = fork(path.join(__dirname, file), args, {
    env, execArgv: ['--experimental-sqlite'], stdio: ['ignore', 'pipe', 'ignore', 'ipc'],
  });
  const closed = new Promise(resolve => proc.once('close', resolve));
  proc.on('error', () => console.error('[test-console] child process error'));
  return {
    proc, closed,
    async stop() {
      if (proc.exitCode === null && !proc.signalCode) proc.kill('SIGTERM');
      const timer = setTimeout(() => proc.kill('SIGKILL'), 3000);
      await closed;
      clearTimeout(timer);
    },
  };
}

function launch(mode, players, publish, timeoutMs, voice) {
  const id = crypto.randomUUID();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loto-console-'));
  const env = { DATA_DIR: dir, TMPDIR: os.tmpdir(), DB_PATH: path.join(dir, 'loto.db') };
  const password = crypto.randomBytes(32).toString('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  const children = [];
  const session = { id, mode, players, stop, arrivals: new Map() };
  let stopping;
  const deadline = setTimeout(() => stop('deadline'), timeoutMs);
  function stop(outcome = 'cancelled') {
    if (stopping) return stopping;
    clearTimeout(deadline);
    session.port = null;
    session.speech?.controller.abort();
    stopping = Promise.all(children.map(c => c.stop())).then(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      publish({ stage: 'done', outcome });
    });
    return stopping;
  }
  publish({ stage: 'starting', mode, players, id });
  try {
    const app = child('sandbox-app.js', [], {
      ...env, VOICE_DATA_DIR: mode === 'realtime-voice' ? voice.root : path.join(dir, 'voice-data'),
      LOTO_PUBLIC_HOST: 'sandbox.invalid',
      ADMIN_PASSWORD_SALT: salt, ADMIN_PASSWORD_HASH: crypto.scryptSync(password, salt, 32).toString('hex'),
    });
    children.push(app);
    app.proc.stdout.resume();
    app.closed.then(() => stop('app failed'));
    app.proc.once('message', ({ port }) => {
      if (stopping) return;
      const args = ['--url', `http://127.0.0.1:${port}`, '--players', String(players)];
      if (mode !== 'smoke') args.push('--realtime');
      if (mode === 'realtime-voice') args.push('--bot-sing');
      const runner = child('load-test.js', args, { ...env, SANDBOX_PASSWORD: password });
      children.push(runner);
      runner.proc.on('message', message => {
        if (stopping) return;
        if (message.stage === 'waiting-tv') session.port = port;
        if (message.stage === 'tv-ready') session.registered = true;
        if (mode === 'realtime-voice' && message.stage === 'joined' && !session.arrivals.has(message.player)) {
          session.arrivals.set(message.player, message.name);
        }
        if (mode === 'realtime-voice' && message.stage === 'rolling' && !session.playStarted) {
          session.playStarted = true;
          if (session.speech?.kind === 'greeting') session.speech.controller.abort();
        }
        publish(message);
      });
      createInterface({ input: runner.proc.stdout }).on('line', line => {
        if (stopping) return;
        if (line.startsWith('__PROGRESS__:')) publish(JSON.parse(line.slice(13)));
        if (line.startsWith('__IO__:')) publish({ stage: 'summary', ...JSON.parse(line.slice(7)).output });
      });
      runner.closed.then(code => stop(code === 0 ? 'passed' : 'failed'));
    });
  } catch {
    stop('startup failed');
  }
  return session;
}

function createConsole(token, timeoutMs = 60 * 60 * 1000) {
  if (!token || !token.trim()) throw new Error('CONSOLE_TOKEN is required');
  const digest = value => crypto.createHash('sha256').update(value).digest();
  const allowed = [digest(`Bearer ${token}`), digest(`Basic ${Buffer.from(`console:${token}`).toString('base64')}`)];
  const app = express();
  const voice = configureVoice(process.env.CONSOLE_VOICE_DATA_DIR, process.env.CONSOLE_TTS_URL);
  app.disable('x-powered-by');
  const counters = new Map();
  let totalMs = 0, count = 0;
  const streams = new Set();
  let active, history = [], draining = false;
  function publish(event) {
    const data = { at: Date.now(), ...event };
    if (event.stage === 'done') active = null;
    history.push(data);
    console.log('[test-console]', JSON.stringify(data));
    for (const res of streams) res.write(`data: ${JSON.stringify(data)}\n\n`);
  }
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
    const start = performance.now();
    res.on('finish', () => {
      totalMs += performance.now() - start;
      count++;
      const method = ['GET', 'POST', 'HEAD'].includes(req.method) ? req.method : 'OTHER';
      const route = req.route?.path;
      const label = typeof route === 'string' ? route : 'other';
      const key = `method="${method}",path="${label}",status="${res.statusCode}"`;
      counters.set(key, (counters.get(key) || 0) + 1);
    });
    next();
  });
  app.get('/health', (_, res) => res.status(draining ? 503 : 200).json({ ok: !draining, service: 'test-console' }));
  app.get('/metrics', (_, res) => {
    const lines = ['# HELP http_requests_total Completed HTTP requests', '# TYPE http_requests_total counter'];
    for (const [key, count] of counters) lines.push(`http_requests_total{${key}} ${count}`);
    lines.push(`loto_http_request_duration_ms_sum ${totalMs}`, `loto_http_request_duration_ms_count ${count}`);
    res.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  });
  app.use((req, res, next) => {
    const auth = digest(req.get('authorization') || '');
    if (!allowed.some(expected => crypto.timingSafeEqual(auth, expected))) {
      return res.set('WWW-Authenticate', 'Basic realm="Test Console"').sendStatus(401);
    }
    const origin = req.get('origin');
    if ((origin && origin !== `${req.protocol}://${req.get('host')}`) || req.get('sec-fetch-site') === 'cross-site') {
      return res.sendStatus(403);
    }
    if (req.method === 'POST' && req.path !== '/socket.io/' && !req.is('application/json')
        && !req.get('authorization').startsWith('Bearer ')) return res.sendStatus(403);
    if (draining) return res.sendStatus(503);
    next();
  });
  app.get(['/', '/test-console.html'], (_, res) => res.sendFile(path.join(frontend, 'test-console.html')));
  app.get('/api/status', (_, res) => res.json({ active: !!active, id: active?.id, mode: active?.mode, voiceAvailable: !!voice }));
  app.get('/api/report', (req, res) => {
    if (req.query.run !== undefined && req.query.run !== history[0]?.id) return res.sendStatus(409);
    res.json(history);
  });
  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    for (const event of history) res.write(`data: ${JSON.stringify(event)}\n\n`);
    streams.add(res);
    const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
    res.on('close', () => { streams.delete(res); clearInterval(keepAlive); });
  });
  app.post('/api/run', express.json({ limit: '1kb' }), (req, res) => {
    if (active) return res.sendStatus(409);
    const { mode = 'realtime', players = 20 } = req.body || {};
    if (!['realtime', 'realtime-voice', 'smoke'].includes(mode) || !Number.isInteger(players) || players < 1 || players > 50) {
      return res.sendStatus(400);
    }
    if (mode === 'realtime-voice' && !voice) return res.status(503).send('Console voice is not configured');
    history = [];
    active = launch(mode, players, publish, timeoutMs, voice);
    res.status(202).json({ id: active.id });
  });
  app.post('/api/stop', express.json({ limit: '1kb' }), (req, res, next) => {
    if (req.body?.run !== undefined && req.body.run !== active?.id) return res.sendStatus(409);
    if (!active) return res.sendStatus(204);
    active.stop().then(() => res.sendStatus(204), next);
  });
  app.use((_, res, next) => active?.port ? next() : res.sendStatus(404));
  function requireVoiceRun(req, res, next) {
    if (!voice || active?.mode !== 'realtime-voice' || req.query.run !== active.id) return res.sendStatus(404);
    next();
  }
  app.use('/voice-data', requireVoiceRun, (req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405);
    const clip = resolveVoiceFile(voice.root, req.path);
    return clip ? res.sendFile(clip, { cacheControl: false }) : res.sendStatus(404);
  });
  async function speak(res, kind, text) {
    const session = active;
    if (session.speech) {
      if (kind !== 'bot' || session.speech.kind !== 'greeting') return res.sendStatus(429);
      session.speech.controller.abort();
    }
    const request = { kind, controller: new AbortController() };
    session.speech = request;
    const abort = () => request.controller.abort();
    let disconnected = false;
    function onClose() { disconnected = true; abort(); }
    res.once('close', onClose);
    const started = performance.now();
    const deadline = AbortSignal.timeout(12000);
    try {
      const wave = await synthesize(voice.tts, text, AbortSignal.any([deadline, request.controller.signal]));
      if (!disconnected && !request.controller.signal.aborted && active === session && session.port) {
        res.type('audio/wav').send(wave);
      } else if (!disconnected) {
        res.sendStatus(410);
      }
    } catch (error) {
      if (!disconnected) {
        const status = request.controller.signal.aborted ? 410 : 502;
        if (status === 502 && active === session) {
          const responseError = error instanceof VoiceResponseError;
          publish({
            stage: 'voice-failed', kind, status,
            reason: deadline.aborted ? 'synthesis-timeout' : responseError ? error.reason : 'upstream-transport',
            elapsedMs: Math.round(performance.now() - started),
            ...(responseError ? { upstreamStatus: error.upstreamStatus } : {}),
          });
        }
        res.sendStatus(status);
      }
    } finally {
      res.off('close', onClose);
      if (session.speech === request) session.speech = null;
    }
  }
  app.get('/api/tts', requireVoiceRun, (req, res) => {
    const text = typeof req.query.text === 'string' && req.query.text.trim();
    if (!text || text.length > 300) return res.sendStatus(400);
    return speak(res, 'bot', text);
  });
  app.get('/api/session-voice/greeting', requireVoiceRun, (req, res) => {
    if (active.playStarted) return res.sendStatus(410);
    const ids = req.query.players;
    if (typeof ids !== 'string' || ids.length > 150 || !/^\d{1,2}(?:,\d{1,2}){0,49}$/.test(ids)) return res.sendStatus(400);
    const players = ids.split(',').map(Number);
    if (new Set(players).size !== players.length || players.some(id => !active.arrivals.has(id))) return res.sendStatus(400);
    return speak(res, 'greeting', greetingSpeech(players.map(id => active.arrivals.get(id))));
  });
  app.get('/tv.html', (req, res) => {
    if (req.query.run !== active.id || active.registered) return res.sendStatus(409);
    res.sendFile(path.join(frontend, 'tv.html'), { cacheControl: false });
  });
  // Pin the TV to this run. Polling uses authenticated same-origin HTTP
  // throughout; no unauthenticated WebSocket upgrade or generic forward proxy.
  app.get('/js/tv-connection.js', (_, res) => {
    const config = { run: active.id, sessionVoice: active.mode === 'realtime-voice' };
    res.type('js').send(`window.LotoTvConnection = ${JSON.stringify(config)};`);
  });
  app.all('/socket.io/', (req, res) => {
    if (req.query.run !== active.id || req.query.transport !== 'polling' || !['GET', 'POST'].includes(req.method)) {
      return res.sendStatus(403);
    }
    const upstream = http.request({
      host: '127.0.0.1', port: active.port, method: req.method, path: req.originalUrl,
      headers: { 'x-console-tv': '1', 'content-type': req.get('content-type') || 'text/plain' },
    }, response => {
      res.status(response.statusCode).type(response.headers['content-type'] || 'text/plain');
      response.pipe(res);
    });
    upstream.on('error', () => res.headersSent ? res.destroy() : res.sendStatus(502));
    res.once('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  app.get('/socket.io/socket.io.js', (_, res) =>
    res.sendFile(path.resolve(require.resolve('socket.io'), '../../client-dist/socket.io.js')));
  for (const dir of ['assets', 'audio', 'css', 'js', 'vendor']) {
    app.use(`/${dir}`, express.static(path.join(frontend, dir), { index: false, cacheControl: false }));
  }
  app.use((err, req, res, next) => res.sendStatus(err.status === 400 ? 400 : 500));
  const server = http.createServer(app);
  server.shutdown = async () => {
    draining = true;
    server.close();
    await active?.stop();
    for (const stream of streams) stream.end();
    server.closeAllConnections();
  };
  return server;
}

module.exports = { createConsole };
if (require.main === module) {
  const server = createConsole(process.env.CONSOLE_TOKEN);
  const port = Number(process.env.PORT || 3002);
  server.listen(port, process.env.CONSOLE_BIND || '127.0.0.1', () => console.log(`[test-console] http://localhost:${port}/test-console.html`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.shutdown());
}
