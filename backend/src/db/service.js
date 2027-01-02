const express = require('express');
const { timingSafeEqual } = require('node:crypto');
const { SqliteStore } = require('./sqlite-store');

function createService(store, token) {
  if (!token || token.length < 32) throw new Error('DB_TOKEN is missing or too short');
  const expected = Buffer.from(`Bearer ${token}`);
  const app = express();
  const counts = new Map();
  let ms = 0;
  let requests = 0;
  app.get('/health', (_req, res) => {
    store.stmtCountDoc.get('game_state');
    res.json({ ok: true });
  });
  app.get('/metrics', (_req, res) => {
    store.db.prepare('SELECT 1').get();
    res.type('text/plain').send([
      '# TYPE loto_db_ready gauge',
      'loto_db_ready 1',
      ...Array.from(counts, ([labels, value]) => `loto_http_requests_total{${labels}} ${value}`),
      `loto_http_request_duration_ms_sum ${ms}`,
      `loto_http_request_duration_ms_count ${requests}`, '',
    ].join('\n'));
  });
  // Explicit document API only. Never accept SQL, paths or arbitrary method names.
  const operations = new Map([
    ['loadGameState', () => store.loadGameState()],
    ['loadFinances', () => store.loadFinances()],
    ['loadHistory', () => store.loadHistory(50)],
    ['saveGameState', ([game]) => store.saveGameState(game)],
    ['saveFinances', ([finance]) => store.saveFinances(finance)],
    ['saveRound', ([game, finance, history]) => store.saveRound(game, finance, history)],
    ['pushHistory', ([entry]) => store.pushHistory(entry)],
    ['clearHistory', () => store.clearHistory()],
  ]);
  app.post('/v1/:operation', (req, res, next) => {
    const auth = Buffer.from(req.get('authorization') || '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return res.sendStatus(401);
    const op = req.params.operation;
    if (!operations.has(op)) return res.sendStatus(404);
    const start = performance.now();
    res.on('finish', () => {
      const key = `method="POST",path="/v1/${op}",status="${res.statusCode}"`;
      counts.set(key, (counts.get(key) || 0) + 1);
      requests++;
      ms += performance.now() - start;
      console.info(JSON.stringify({ op, status: res.statusCode }));
    });
    next();
  }, express.json({ limit: '16mb' }), (req, res) => {
    const args = req.body;
    const op = req.params.operation;
    const obj = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!Array.isArray(args) ||
        (['saveGameState', 'saveRound'].includes(op) && !Array.isArray(args[0]?.tickets)) ||
        (op === 'saveFinances' && !obj(args[0])) ||
        (op === 'saveRound' && !obj(args[1])) ||
        (op === 'pushHistory' && !obj(args[0]))) return res.sendStatus(400);
    res.json({ result: operations.get(op)(args) });
  });
  app.use((err, _req, res, _next) => {
    console.error('DB operation failed', err.code || err.type || 'internal');
    res.sendStatus(err.status || 500);
  });
  return app;
}

if (require.main === module) {
  const store = new SqliteStore({ dataDir: process.env.DATA_DIR }).open();
  const server = createService(store, process.env.DB_TOKEN).listen(Number(process.env.PORT || 8080));
  process.on('SIGTERM', () => server.close(() => store.close()));
}
module.exports = { createService };
