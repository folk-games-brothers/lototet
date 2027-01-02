const fs = require('fs');
const path = require('path');

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) {
  throw new Error('node:sqlite is required. Use Node 22+ (may need --experimental-sqlite on Node 22). ' + e.message);
}

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function normalizeHistory(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') return [raw];
  return [];
}

function gameIdFromState(state) {
  if (!state || typeof state !== 'object') return 'current';
  return String(state.id || state.gameId || 'current');
}

class SqliteStore {
  constructor({ dataDir, dbPath }) {
    this.dataDir = path.resolve(dataDir);
    this.dbPath = path.resolve(dbPath || path.join(this.dataDir, 'loto.db'));
    this.jsonStateFile = path.join(this.dataDir, 'game-state.json');
    this.jsonFinanceFile = path.join(this.dataDir, 'finance.json');
    this.jsonHistoryFile = path.join(this.dataDir, 'history.json');
    this.db = null;
  }

  open() {
    ensureDir(this.dbPath);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this._applySchema();
    this._prepare();
    this._importJsonIfNeeded();
    return this;
  }

  _applySchema() {
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schema = fs.readFileSync(schemaPath, 'utf8');
    this.db.exec(schema);
  }

  _prepare() {
    this.stmtGetDoc = this.db.prepare('SELECT payload_json FROM app_documents WHERE doc_key = ?');
    this.stmtUpsertDoc = this.db.prepare(`
      INSERT INTO app_documents (doc_key, payload_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(doc_key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at
    `);
    this.stmtAllFinances = this.db.prepare('SELECT account_key, payload_json FROM finance_accounts');
    this.stmtUpsertFinance = this.db.prepare(`
      INSERT INTO finance_accounts (account_key, name, payload_json, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(account_key) DO UPDATE SET name=excluded.name, payload_json=excluded.payload_json, updated_at=excluded.updated_at
    `);
    this.stmtDeleteFinance = this.db.prepare('DELETE FROM finance_accounts WHERE account_key = ?');
    this.stmtClearFinances = this.db.prepare('DELETE FROM finance_accounts');
    this.stmtLoadHistory = this.db.prepare('SELECT payload_json FROM game_history ORDER BY ended_at DESC, imported_at DESC LIMIT ?');
    this.stmtUpsertHistory = this.db.prepare(`
      INSERT INTO game_history (game_id, ended_at, payload_json, imported_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(game_id) DO UPDATE SET ended_at=excluded.ended_at, payload_json=excluded.payload_json, imported_at=excluded.imported_at
    `);
    this.stmtDeleteTickets = this.db.prepare('DELETE FROM game_tickets WHERE game_id = ?');
    this.stmtInsertTicket = this.db.prepare(`
      INSERT INTO game_tickets (game_id, ticket_code, owner_id, player_name, locked, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.stmtCountDoc = this.db.prepare('SELECT COUNT(*) AS n FROM app_documents WHERE doc_key = ?');
    this.stmtCountFinances = this.db.prepare('SELECT COUNT(*) AS n FROM finance_accounts');
    this.stmtCountHistory = this.db.prepare('SELECT COUNT(*) AS n FROM game_history');
  }

  _hasAnyData() {
    const d = this.stmtCountDoc.get('game_state').n;
    const f = this.stmtCountFinances.get().n;
    const h = this.stmtCountHistory.get().n;
    return (d + f + h) > 0;
  }

  _importJsonIfNeeded() {
    if (this._hasAnyData()) return { imported: false };
    const gameState = readJSON(this.jsonStateFile, null);
    const finances = readJSON(this.jsonFinanceFile, {});
    const history = normalizeHistory(readJSON(this.jsonHistoryFile, []));
    const hasJson = (gameState && typeof gameState === 'object') ||
      (finances && typeof finances === 'object' && Object.keys(finances).length > 0) ||
      history.length > 0;
    if (!hasJson) return { imported: false };

    this._tx(() => {
      if (gameState && typeof gameState === 'object') this._saveGameStateTx(gameState);
      if (finances && typeof finances === 'object' && !Array.isArray(finances)) {
        for (const [k, v] of Object.entries(finances)) this._upsertFinanceTx(k, v);
      }
      for (const item of history) this._upsertHistoryTx(item);
      this.db.prepare(`INSERT OR IGNORE INTO schema_migrations(version) VALUES ('001_json_to_sqlite')`).run();
    });
    return { imported: true };
  }

  _tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  loadGameState() {
    const row = this.stmtGetDoc.get('game_state');
    if (!row) return null;
    try { return JSON.parse(row.payload_json); } catch { return null; }
  }

  _saveGameStateTx(game) {
    const now = new Date().toISOString();
    this.stmtUpsertDoc.run('game_state', JSON.stringify(game), now);
    const gameId = gameIdFromState(game);
    const tickets = Array.isArray(game && game.tickets) ? game.tickets : [];
    this.stmtDeleteTickets.run(gameId);
    for (const t of tickets) {
      if (!t || typeof t !== 'object') continue;
      const code = String(t.code || t.ticketCode || '').trim();
      if (!code) continue;
      this.stmtInsertTicket.run(
        gameId, code,
        t.owner ? String(t.owner) : null,
        t.name ? String(t.name) : null,
        t.locked ? 1 : 0,
        JSON.stringify(t)
      );
    }
  }

  saveGameState(game) {
    this._tx(() => this._saveGameStateTx(game));
  }

  loadFinances() {
    const rows = this.stmtAllFinances.all();
    const out = {};
    for (const row of rows) {
      try { out[row.account_key] = JSON.parse(row.payload_json); }
      catch { /* skip bad row */ }
    }
    return out;
  }

  _upsertFinanceTx(key, value) {
    const now = new Date().toISOString();
    const name = value && typeof value === 'object' && value.name ? String(value.name) : null;
    this.stmtUpsertFinance.run(String(key), name, JSON.stringify(value), now);
  }

  saveFinances(finances) {
    const entries = (finances && typeof finances === 'object' && !Array.isArray(finances)) ? Object.entries(finances) : [];
    this._tx(() => {
      this.stmtClearFinances.run();
      for (const [k, v] of entries) this._upsertFinanceTx(k, v);
    });
  }

  // Persist related changes in one transaction (also used by the DB service).
  saveRound(game, finances, history) {
    this._tx(() => {
      this._saveGameStateTx(game);
      this.stmtClearFinances.run();
      for (const [key, value] of Object.entries(finances)) this._upsertFinanceTx(key, value);
      if (history) this._pushHistoryTx(history, 50);
    });
  }

  loadHistory(limit = 50) {
    const rows = this.stmtLoadHistory.all(limit);
    const out = [];
    for (const row of rows) {
      try { out.push(JSON.parse(row.payload_json)); } catch {}
    }
    return out;
  }

  _upsertHistoryTx(item) {
    if (!item || typeof item !== 'object') return;
    const gameId = String(item.id || item.gameId || '').trim();
    if (!gameId) return;
    const endedAt = Number(item.endedAt || item.createdAt || 0) || null;
    const now = new Date().toISOString();
    this.stmtUpsertHistory.run(gameId, endedAt, JSON.stringify(item), now);
  }

  pushHistory(entry, max = 50) {
    this._tx(() => this._pushHistoryTx(entry, max));
  }

  _pushHistoryTx(entry, max) {
      this._upsertHistoryTx(entry);
      // keep only newest max (by ended_at desc, then imported_at desc)
      this.db.prepare(`
        DELETE FROM game_history
        WHERE game_id NOT IN (
          SELECT game_id FROM game_history ORDER BY ended_at DESC, imported_at DESC LIMIT ?
        )
      `).run(max);
  }

  clearHistory() {
    this._tx(() => { this.db.prepare('DELETE FROM game_history').run(); });
  }

  close() {
    try { if (this.db) this.db.close(); } catch {}
  }
}

module.exports = { SqliteStore };
