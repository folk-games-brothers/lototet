#!/usr/bin/env node
/* ============================================================
   LOTO TET - TEST DASHBOARD SERVER (HTTP + SSE, không dùng thư viện ngoài)
   Chạy: node backend/test/ui-server.js  (mặc định http://localhost:3001)
   ============================================================ */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const TEST_DIR = __dirname;
const BACKEND_DIR = path.resolve(TEST_DIR, '..');
const ROOT_DIR = path.resolve(BACKEND_DIR, '..');
const DASHBOARD = path.join(ROOT_DIR, 'frontend', 'test-dashboard.html');

const SUITES = {
  load: {
    label: 'Local Load Test',
    typesLabel: '(Load Test — local isolated server and temporary data)',
    description: 'Runs load-test.js against an isolated local server and temporary data.',
    file: 'load-test.js', files: ['load-test.js'],
  },
};
const SUITE_LIST = Object.entries(SUITES).map(([id, suite]) => ({
  id, label: suite.label, typesLabel: suite.typesLabel,
  description: suite.description, file: suite.file || null,
}));

function openBrowser(url) {
  const target = url;
  try {
    let child;
    if (process.platform === 'darwin') child = spawn('open', [target], { stdio: 'ignore', detached: true });
    else if (process.platform === 'win32') child = spawn('cmd', ['/c', 'start', '', `"${target}"`], { stdio: 'ignore', detached: true });
    else child = spawn('xdg-open', [target], { stdio: 'ignore', detached: true });
    if (child && child.on) child.on('error', () => {});
    if (child && child.unref) child.unref();
  } catch (error) {
    console.error('Không mở được trình duyệt:', error.message);
  }
}

async function freePort() {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await new Promise((resolve) => socket.once('listening', resolve));
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function send(res, event) {
  if (res.writableEnded) return;
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function parseLoadMetrics(lines) {
  const text = lines.join('\n');
  const num = (re) => { const m = text.match(re); return m ? Number(m[1].replace(/[^\d.]/g, '')) : 0; };
  const triple = (re) => {
    const m = text.match(re);
    if (!m) return { avg: 0, p95: 0, p99: 0 };
    return { avg: Number(m[1]), p95: Number(m[2]), p99: Number(m[3]) };
  };
  return {
    success: num(/Tổng request thành công\s+(\d+)/),
    fail: num(/Tổng request thất bại\s+(\d+)/),
    errorRate: num(/Tỷ lệ lỗi\s+([\d.]+)%/),
    lock: triple(/Chốt vé · trung bình \/ p95 \/ p99\s+(\d+)ms \/ (\d+)ms \/ (\d+)ms/),
    draw: triple(/Kết quả xổ · trung bình \/ p95 \/ p99\s+(\d+)ms \/ (\d+)ms \/ (\d+)ms/),
    locked: num(/Vé đã chốt \/ kỳ vọng\s+(\d+)/),
    prize: num(/Tổng giải \/ tiền thu\s+(\d+)đ/),
    draws: num(/Số lượt xổ\s+(\d+)/),
    consistent: /✅ ĐẠT/.test(text),
  };
}

async function runLoadTest(res, users, startedAt) {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const meta = SUITES.load;
  let tempServer = null;
  let dataDir = null;
  const lines = [];
  let lastProgressAt = 0;
  let pendingProgress = null;
  let progressTimer = null;
  const sendProgress = (percent, stage = '', extra = {}) => {
    const payload = {
      type: 'progress', suite: 'load', label: meta.label, typesLabel: meta.typesLabel,
      total: 1, completed: 0, percent, currentTestName: stage, category: 'Load', ...extra,
    };
    const wait = 150 - (Date.now() - lastProgressAt);
    if (wait <= 0) {
      lastProgressAt = Date.now();
      send(res, payload);
    } else {
      pendingProgress = payload;
      if (!progressTimer) {
        progressTimer = setTimeout(() => {
          progressTimer = null;
          if (pendingProgress) {
            lastProgressAt = Date.now();
            send(res, pendingProgress);
            pendingProgress = null;
          }
        }, wait);
      }
    }
  };
  const flushProgress = () => {
    if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
    if (pendingProgress) { send(res, pendingProgress); pendingProgress = null; }
  };

  send(res, {
    type: 'run:start', suite: 'load', files: ['load-test.js'], startedAt, users,
    label: meta.label, typesLabel: meta.typesLabel,
  });
  sendProgress(10, 'Khởi tạo');

  try {
    send(res, { type: 'load:log', line: 'Starting isolated local server with temporary data...' });
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loto-tet-load-'));
    tempServer = spawn(process.execPath, ['server.js'], {
      cwd: BACKEND_DIR,
      env: {
        ...process.env,
        PORT: String(port),
        DATA_DIR: dataDir,
        ADMIN_PASSWORD_SALT: 'test-salt',
        ADMIN_PASSWORD_HASH: require('node:crypto')
          .scryptSync('test123', 'test-salt', 32).toString('hex'),
      },
      stdio: 'ignore',
    });
    let serverReady = false;
    for (let i = 0; i < 100; i++) {
      if (tempServer.exitCode !== null) throw new Error('Isolated server exited during startup');
      try {
        const response = await fetch(`${url}/api/state`);
        if (response.ok) { serverReady = true; break; }
      } catch {}
      await delay(100);
    }
    if (!serverReady) throw new Error('Isolated server did not become ready');
    const child = spawn(process.execPath, [
      path.join(TEST_DIR, 'load-test.js'), '--players', String(users), '--url', url,
    ], { cwd: ROOT_DIR });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    const onData = (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line.trim()) continue;
        lines.push(line);
        if (line.startsWith('__PROGRESS__:')) {
          try {
            const p = JSON.parse(line.slice(13));
            const stage = { init: 'Khởi tạo', joined: 'Bot tham gia & nạp tiền', locked: 'Chốt vé', draw: `Quay số · lượt ${p.draws || 0}` }[p.stage] || p.stage || '';
            sendProgress(p.percent || 0, stage, { draws: p.draws || 0 });
          } catch (e) {}
          continue;
        }
        send(res, { type: 'load:log', line });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const code = await new Promise((resolve) => child.on('close', resolve));
    flushProgress();
    sendProgress(100, 'Đối soát tiền giải');
    const parsed = parseLoadMetrics(lines);
    const metrics = {
      ...parsed,
      users, tickets: parsed.locked,
      avg: parsed.lock.avg, p95: parsed.lock.p95, p99: parsed.lock.p99,
      drawAvg: parsed.draw.avg, drawP95: parsed.draw.p95, drawP99: parsed.draw.p99,
    };
    send(res, {
      type: 'load:metrics', users, metrics, code,
      input: { users, url, isolatedServer: true, temporaryData: true },
      output: metrics,
    });
    const done = {
      type: 'run:done', suite: 'load',
      passed: code === 0 && metrics.consistent ? 1 : 0,
      failed: code === 0 && metrics.consistent ? 0 : 1,
      total: 1, completed: 1, percent: 100,
      durationMs: Date.now() - startedAt, suites: SUITE_LIST,
    };
    send(res, done);
    send(res, { ...done, type: 'done' });
  } catch (error) {
    send(res, { type: 'load:log', line: `❌ ${error.message}` });
    const done = { type: 'run:done', suite: 'load', passed: 0, failed: 1,
      total: 1, completed: 1, percent: 100, durationMs: Date.now() - startedAt, suites: SUITE_LIST };
    send(res, done);
    send(res, { ...done, type: 'done' });
  } finally {
    if (tempServer && !tempServer.killed) tempServer.kill('SIGTERM');
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    res.end();
  }
}

function serveDashboard(res) {
  fs.readFile(DASHBOARD, 'utf8', (error, content) => {
    if (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Không tìm thấy frontend/test-dashboard.html');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(content);
  });
}

function startServer(startPort, attempt = 0) {
  const port = startPort + attempt;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname === '/' || url.pathname === '/test-dashboard.html' || url.pathname === '/index.html') {
      return serveDashboard(res);
    }
    if (url.pathname === '/api/suites') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ suites: SUITE_LIST }));
      return;
    }
    if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
    if (url.pathname === '/api/run') {
      const suite = url.searchParams.get('suite') || 'all';
      if (suite !== 'load') {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Only local load testing is available in this dashboard.' }));
        return;
      }
      const users = Math.min(200, Math.max(1, Number(url.searchParams.get('users')) || 50));
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (res.flushHeaders) res.flushHeaders();
      const startedAt = Date.now();
      runLoadTest(res, users, startedAt);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE' && attempt < 20) {
      console.log(`Cổng ${port} đang dùng, thử ${port + 1}...`);
      startServer(startPort, attempt + 1);
    } else {
      console.error('Không thể khởi động Test Dashboard:', error.message);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}`;
    console.log('========================================================');
    console.log('  LOCAL LOAD TEST DASHBOARD');
    console.log(`  URL: ${url}`);
    console.log('========================================================');
    if (!process.env.NO_BROWSER) openBrowser(url);
  });
}

startServer(Number(process.env.PORT) || 3001);
