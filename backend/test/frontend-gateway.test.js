const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');
const { Server } = require('socket.io');
const { io } = require('socket.io-client');
const { createGateway } = require('../src/frontend');

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('gateway serves public files and isolates metrics and console pages', async t => {
  const logs = [];
  t.mock.method(console, 'log', line => logs.push(line));
  const backend = http.createServer((req, res) => {
    res.writeHead(201, { 'x-path': req.url });
    req.pipe(res);
  });
  const backendUrl = await listen(t, backend);
  const voiceDir = path.resolve(__dirname, '../../frontend/css');
  const origin = await listen(t, createGateway({ backendUrl, voiceDir }));
  for (const route of ['/', '/play.html', '/tv.html', '/voice-test.html', '/health', '/js/player.js']) {
    const response = await fetch(origin + route);
    assert.equal(response.status, 200, route);
    assert.ok((await response.text()).length);
  }
  for (const route of ['/test-console.html', '/test-dashboard.html', '/%74est-dashboard%2ehtml',
    '/css%2f..%2Ftest%2Ddashboard.html?x=private', '/test-%63onsole.html']) {
    assert.equal((await fetch(origin + route)).status, 404, route);
  }
  const clip = `${origin}/voice-data/style.css`;
  const range = await fetch(clip, { headers: { Range: 'bytes=0-3' } });
  assert.equal(range.status, 206);
  assert.equal((await range.arrayBuffer()).byteLength, 4);
  assert.equal((await fetch(clip, { method: 'PUT' })).status, 404);
  const api = '/api/private?token=private';
  const response = await fetch(origin + api, { method: 'POST', body: 'private' });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('x-path'), api);
  assert.equal(await response.text(), 'private');
  const metrics = await (await fetch(origin + '/metrics')).text();
  assert.match(metrics, /loto_http_requests_total\{method="POST",path="\/api\/",status="201"\} 1/);
  assert.match(metrics, /loto_http_request_duration_ms_sum \d/);
  assert.match(metrics, /loto_http_request_duration_ms_count \d/);
  assert.doesNotMatch(metrics + logs.join(''), /private/);

  backend.close();
  const broken = await listen(t, createGateway({ backendUrl, frontendDir: voiceDir }));
  assert.equal((await fetch(broken + '/health')).status, 503);
  assert.equal((await fetch(broken + '/api/state')).status, 502);
});

test('Socket.IO polling upgrades to a bidirectional WebSocket', { timeout: 8000 }, async t => {
  const backend = http.createServer();
  const sockets = new Server(backend);
  sockets.on('connection', socket => socket.on('echo', (data, ack) => ack(data)));
  const backendUrl = await listen(t, backend);
  const origin = await listen(t, createGateway({ backendUrl }));
  const client = io(origin, { transports: ['polling', 'websocket'], reconnection: false });
  t.after(() => {
    client.close();
    sockets.close();
  });
  assert.equal(client.io.engine.transport.name, 'polling');
  const [transport] = await once(client.io.engine, 'upgrade');
  assert.equal(transport.name, 'websocket');
  assert.equal(await client.timeout(2000).emitWithAck('echo', 'hello'), 'hello');
});
