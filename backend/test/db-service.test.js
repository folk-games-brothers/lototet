const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SqliteStore } = require('../src/db/sqlite-store');
const { createService } = require('../src/db/service');

describe('SQLite document service', () => {
  const token = 'test-only-db-token-0123456789abcdef0123456789';
  let dir, store, server, base;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loto-db-service-'));
    store = new SqliteStore({ dataDir: dir }).open();
    const app = createService(store, token);
    await new Promise((resolve, reject) => {
      server = app.listen(0, '127.0.0.1', resolve);
      server.once('error', reject);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const post = (operation, args, auth = true) => fetch(`${base}/v1/${operation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(args),
  });

  it('fails closed on bad auth, unsupported operations and malformed documents', async () => {
    assert.equal((await post('loadGameState', [], false)).status, 401);
    assert.equal((await post('runSql', ['DROP TABLE app_documents'])).status, 404);
    assert.equal((await post('saveRound', [{}, {}, {}])).status, 400);
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.match(await (await fetch(`${base}/metrics`)).text(), /loto_db_ready 1/);
  });

  it('commits the game snapshot, finance and history as one supported operation', async () => {
    const game = {
      id: 'db-service-test-round',
      config: { betPerTicket: 1000 },
      tickets: [{ code: 'T-1', owner: 'player-1', name: 'DB Test', locked: true }],
      drawn: [7],
      settled: true,
    };
    const finances = {
      dbtest: { name: 'DB Test', deposited: 0, winnings: 1000, transactions: [] },
    };
    const history = { id: game.id, issued: 1, players: 1, drawn: game.drawn };
    assert.equal((await post('saveRound', [game, finances, history])).status, 200);

    const [savedGame, savedFinances, savedHistory] = await Promise.all([
      post('loadGameState', []).then(r => r.json()),
      post('loadFinances', []).then(r => r.json()),
      post('loadHistory', []).then(r => r.json()),
    ]);
    assert.deepEqual(savedGame.result, game);
    assert.deepEqual(savedFinances.result, finances);
    assert.deepEqual(savedHistory.result[0], history);

    store.db.exec(`CREATE TRIGGER reject_finance BEFORE INSERT ON finance_accounts
      BEGIN SELECT RAISE(ABORT, 'injected transaction failure'); END`);
    const replacement = { ...game, id: 'db-service-rollback-round', drawn: [8] };
    assert.equal((await post('saveRound', [
      replacement,
      { replacement: { name: 'Replacement', deposited: 0, winnings: 0 } },
      { id: replacement.id, issued: 1, players: 1, drawn: replacement.drawn },
    ])).status, 500);
    store.db.exec('DROP TRIGGER reject_finance');

    const [afterFailure, financesAfterFailure, historyAfterFailure] = await Promise.all([
      post('loadGameState', []).then(r => r.json()),
      post('loadFinances', []).then(r => r.json()),
      post('loadHistory', []).then(r => r.json()),
    ]);
    assert.deepEqual(afterFailure.result, game);
    assert.deepEqual(financesAfterFailure.result, finances);
    assert.deepEqual(historyAfterFailure.result, savedHistory.result);
  });
});
