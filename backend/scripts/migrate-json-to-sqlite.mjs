#!/usr/bin/env node
/**
 * Idempotent migration: JSON files (game-state/history/finance) -> SQLite.
 *
 * Usage:
 *   node backend/scripts/migrate-json-to-sqlite.mjs
 *   DATA_DIR=backend/data DB_PATH=backend/data/loto.db node backend/scripts/migrate-json-to-sqlite.mjs
 *
 * Safe to run multiple times (upserts). Does NOT delete JSON files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..'); // repo root
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'backend', 'data'));
const DB_PATH = path.resolve(process.env.DB_PATH || path.join(DATA_DIR, 'loto.db'));
const SCHEMA_PATH = path.resolve(process.env.SCHEMA_PATH || path.join(ROOT, 'backend', 'src', 'db', 'schema.sql'));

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

function migrate() {
  if (!fs.existsSync(DATA_DIR)) {
    throw new Error(`DATA_DIR not found: ${DATA_DIR}`);
  }
  if (!fs.existsSync(SCHEMA_PATH)) {
    throw new Error(`Schema not found: ${SCHEMA_PATH}`);
  }

  const gameStatePath = path.join(DATA_DIR, 'game-state.json');
  const financePath = path.join(DATA_DIR, 'finance.json');
  const historyPath = path.join(DATA_DIR, 'history.json');

  const gameState = readJSON(gameStatePath, null);
  const finances = readJSON(financePath, {});
  const historyRaw = readJSON(historyPath, []);
  const history = normalizeHistory(historyRaw);

  ensureDir(DB_PATH);
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));

  const now = new Date().toISOString();
  const upsertDoc = db.prepare(`
    INSERT INTO app_documents (doc_key, payload_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(doc_key) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at
  `);
  const upsertFinance = db.prepare(`
    INSERT INTO finance_accounts (account_key, name, payload_json, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(account_key) DO UPDATE SET name=excluded.name, payload_json=excluded.payload_json, updated_at=excluded.updated_at
  `);
  const upsertHistory = db.prepare(`
    INSERT INTO game_history (game_id, ended_at, payload_json, imported_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(game_id) DO UPDATE SET ended_at=excluded.ended_at, payload_json=excluded.payload_json, imported_at=excluded.imported_at
  `);
  const deleteTicketsForGame = db.prepare(`DELETE FROM game_tickets WHERE game_id = ?`);
  const insertTicket = db.prepare(`
    INSERT INTO game_tickets (game_id, ticket_code, owner_id, player_name, locked, payload_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const countDocs = db.prepare(`SELECT COUNT(*) AS n FROM app_documents WHERE doc_key = ?`);
  const countFinances = db.prepare(`SELECT COUNT(*) AS n FROM finance_accounts`);
  const countHistory = db.prepare(`SELECT COUNT(*) AS n FROM game_history`);
  const countTickets = db.prepare(`SELECT COUNT(*) AS n FROM game_tickets WHERE game_id = ?`);

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT OR IGNORE INTO schema_migrations(version) VALUES ('001_json_to_sqlite')`).run();

    if (gameState && typeof gameState === 'object') {
      upsertDoc.run('game_state', JSON.stringify(gameState), now);

      const gameId = gameIdFromState(gameState);
      const tickets = Array.isArray(gameState.tickets) ? gameState.tickets : [];
      deleteTicketsForGame.run(gameId);
      for (const t of tickets) {
        if (!t || typeof t !== 'object') continue;
        const code = String(t.code || t.ticketCode || '').trim();
        if (!code) continue;
        insertTicket.run(
          gameId,
          code,
          t.owner ? String(t.owner) : null,
          t.name ? String(t.name) : null,
          t.locked ? 1 : 0,
          JSON.stringify(t)
        );
      }
    }

    const financeEntries = (finances && typeof finances === 'object' && !Array.isArray(finances))
      ? Object.entries(finances)
      : [];
    for (const [key, value] of financeEntries) {
      const accountKey = String(key);
      const name = value && typeof value === 'object' && value.name ? String(value.name) : null;
      upsertFinance.run(accountKey, name, JSON.stringify(value), now);
    }

    for (const item of history) {
      if (!item || typeof item !== 'object') continue;
      const gameId = String(item.id || item.gameId || '').trim();
      if (!gameId) continue;
      const endedAt = Number(item.endedAt || item.createdAt || 0) || null;
      upsertHistory.run(gameId, endedAt, JSON.stringify(item), now);
    }

    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  // Verification
  const expectedFinances = (finances && typeof finances === 'object' && !Array.isArray(finances))
    ? Object.keys(finances).length : 0;
  const expectedHistory = history.filter((x) => x && typeof x === 'object' && String(x.id || x.gameId || '').trim()).length;
  const expectedTickets = (gameState && Array.isArray(gameState.tickets))
    ? gameState.tickets.filter((t) => t && typeof t === 'object' && String(t.code || t.ticketCode || '').trim()).length
    : 0;
  const hasGameState = !!(gameState && typeof gameState === 'object');

  const actualDoc = countDocs.get('game_state').n;
  const actualFinances = countFinances.get().n;
  const actualHistory = countHistory.get().n;
  const actualTickets = hasGameState ? countTickets.get(gameIdFromState(gameState)).n : 0;

  const checks = [
    ['game_state_doc', hasGameState ? 1 : 0, actualDoc],
    ['finance_accounts', expectedFinances, actualFinances],
    ['game_history', expectedHistory, actualHistory],
    ['game_tickets(current)', expectedTickets, actualTickets],
  ];

  let ok = true;
  console.log(`DATA_DIR=${DATA_DIR}`);
  console.log(`DB_PATH=${DB_PATH}`);
  for (const [name, expected, actual] of checks) {
    const pass = actual >= expected; // >= allows idempotent reruns with existing rows
    if (!pass) ok = false;
    console.log(`${pass ? 'OK' : 'FAIL'} ${name} expected>=${expected} actual=${actual}`);
  }

  if (!ok) process.exit(2);
  console.log('Migration complete (idempotent). JSON files left untouched.');
}

migrate();
