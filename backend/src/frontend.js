const express = require('express');
const fs = require('node:fs/promises');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const pages = ['index.html', 'play.html', 'tv.html', 'voice-test.html'];
const required = [
  ...pages, 'css/style.css', 'css/tv.css', 'vendor/matter.min.js',
  'js/announcer.js', 'js/audio.js', 'js/host.js', 'js/mascot.js', 'js/player.js', 'js/tv.js',
];
const routes = new Set(['/', '/health', '/metrics', ...required.map(file => `/${file}`)]);
const prefixes = ['/api/', '/socket.io/', '/voice-data/', '/assets/', '/fonts/', '/audio/'];

function routeLabel(url) {
  const pathname = url.split('?', 1)[0];
  if (routes.has(pathname)) return pathname;
  return prefixes.find(prefix => pathname.startsWith(prefix)) || '/other';
}

function createMetrics() {
  const requests = new Map();
  let sum = 0;
  let count = 0;
  return {
    track(req) {
      const start = performance.now();
      const method = http.METHODS.includes(req.method) ? req.method : 'OTHER';
      const route = routeLabel(req.url);
      return status => {
        const duration = performance.now() - start;
        const labels = `method="${method}",path="${route}",status="${status}"`;
        requests.set(labels, (requests.get(labels) || 0) + 1);
        sum += duration;
        count++;
        console.log(JSON.stringify({ method, path: route, status, duration_ms: +duration.toFixed(3) }));
      };
    },
    render() {
      return [
        '# TYPE loto_http_requests_total counter',
        ...Array.from(requests, ([labels, value]) => `loto_http_requests_total{${labels}} ${value}`),
        '# TYPE loto_http_request_duration_ms_sum counter',
        `loto_http_request_duration_ms_sum ${sum.toFixed(3)}`,
        '# TYPE loto_http_request_duration_ms_count counter',
        `loto_http_request_duration_ms_count ${count}`,
        '',
      ].join('\n');
    },
  };
}

function filterHeaders(headers) {
  const result = { ...headers };
  const connection = (headers.connection || '').toLowerCase().split(',');
  for (const name of [...connection, 'connection', 'keep-alive', 'proxy-authenticate',
    'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade']) {
    delete result[name.trim()];
  }
  return result;
}

function createGateway({
  backendUrl = process.env.BACKEND_URL || 'http://backend:3000',
  frontendDir = path.resolve(__dirname, '../../frontend'),
  voiceDir = process.env.VOICE_DATA_DIR || path.resolve(__dirname, '../../voice-data'),
} = {}) {
  const target = new URL(backendUrl);
  const transport = target.protocol === 'https:' ? https : http;
  const metrics = createMetrics();
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', false);
  app.use((req, res, next) => {
    const record = metrics.track(req);
    res.once('close', () => record(res.writableFinished ? res.statusCode : 499));
    next();
  });
  app.get('/metrics', (_req, res) => {
    res.type('text/plain; version=0.0.4').send(metrics.render());
  });
  app.get('/health', async (_req, res) => {
    try {
      await Promise.all(required.map(async file => {
        const filename = path.join(frontendDir, file);
        const stat = await fs.stat(filename);
        if (!stat.isFile() || !stat.size) throw new Error('Invalid static asset');
        await fs.access(filename, fs.constants.R_OK);
      }));
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  function upstream(req, upgrade = false) {
    const headers = filterHeaders(req.headers);
    headers.host = target.host;
    if (upgrade) {
      headers.connection = 'Upgrade';
      headers.upgrade = 'websocket';
    }
    // Keep the raw query (including Engine.IO session IDs) on the fixed upstream origin.
    const proxy = transport.request(target, { method: req.method, path: req.url, headers });
    proxy.setTimeout(65000, () => proxy.destroy(new Error('Backend timeout')));
    return proxy;
  }

  app.use((req, res, next) => {
    if (!req.url.startsWith('/api/') && !req.url.startsWith('/socket.io/')) return next();
    const proxy = upstream(req);
    res.once('close', () => proxy.destroy());
    proxy.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.status(502).end('Bad Gateway');
    });
    proxy.on('response', response => {
      response.on('error', () => res.destroy());
      res.writeHead(response.statusCode, filterHeaders(response.headers));
      response.pipe(res);
    });
    req.pipe(proxy);
  });

  app.use((req, res, next) => {
    // Match express.static's single decode, including escaped separators and dots.
    try {
      if (/(^|[\\/])test-(console|dashboard)\.html(?:[\\/]|$)/i.test(decodeURIComponent(req.path))) {
        return res.sendStatus(404);
      }
    } catch {
      return res.sendStatus(400);
    }
    next();
  });
  app.use('/voice-data', express.static(voiceDir, { index: false, redirect: false }),
    (_req, res) => res.sendStatus(404));
  app.use(express.static(frontendDir, { redirect: false }));
  app.use((_req, res) => res.sendStatus(404));
  app.use((_err, _req, res, _next) => {
    if (res.headersSent) return res.destroy();
    res.sendStatus(_err.status === 416 ? 416 : 500);
  });

  const server = http.createServer(app);
  server.on('upgrade', (req, client, head) => {
    const record = metrics.track(req);
    function reject(status) {
      record(status);
      client.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`);
    }
    client.on('error', () => client.destroy());
    if (!req.url.startsWith('/socket.io/') || req.method !== 'GET' ||
        req.headers.upgrade?.toLowerCase() !== 'websocket') return reject(404);

    const proxy = upstream(req, true);
    client.once('close', () => proxy.destroy());
    proxy.once('error', () => reject(502));
    proxy.once('response', response => {
      response.resume();
      reject(502);
    });
    proxy.once('upgrade', (response, backend, backendHead) => {
      if (client.destroyed) return backend.destroy();
      record(101);
      backend.setTimeout(0);
      backend.on('error', () => backend.destroy());
      backend.once('close', () => client.destroy());
      client.once('close', () => backend.destroy());
      const headers = filterHeaders(response.headers);
      client.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n');
      for (const [name, value] of Object.entries(headers)) {
        for (const item of [].concat(value)) client.write(`${name}: ${item}\r\n`);
      }
      client.write('\r\n');
      if (head.length) backend.write(head);
      if (backendHead.length) client.write(backendHead);
      backend.pipe(client).pipe(backend);
    });
    proxy.end();
  });
  return server;
}

if (require.main === module) {
  const server = createGateway();
  server.listen(Number(process.env.PORT || 3000), () => {
    console.log(`Frontend listening on port ${server.address().port}`);
  });
}

module.exports = { createGateway };
