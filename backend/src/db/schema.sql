PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Key/value store for singleton JSON documents (game state, etc.)
CREATE TABLE IF NOT EXISTS app_documents (
  doc_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Finance accounts (one row per player key)
CREATE TABLE IF NOT EXISTS finance_accounts (
  account_key TEXT PRIMARY KEY,
  name TEXT,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Game history (one row per completed game)
CREATE TABLE IF NOT EXISTS game_history (
  game_id TEXT PRIMARY KEY,
  ended_at INTEGER,
  payload_json TEXT NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tickets snapshot from migrated game state (queryable; source of truth remains app_documents.game_state during transition)
CREATE TABLE IF NOT EXISTS game_tickets (
  game_id TEXT NOT NULL,
  ticket_code TEXT NOT NULL,
  owner_id TEXT,
  player_name TEXT,
  locked INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (game_id, ticket_code)
);

CREATE INDEX IF NOT EXISTS idx_game_history_ended_at ON game_history(ended_at DESC);
CREATE INDEX IF NOT EXISTS idx_game_tickets_owner ON game_tickets(owner_id);
CREATE INDEX IF NOT EXISTS idx_game_tickets_locked ON game_tickets(locked);
