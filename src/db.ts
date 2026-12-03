// SQLite storage: profiles (and their versions), settings and a key/value cache. One file, no other services.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.ts';

let db: Database.Database | undefined;

export function openDb(file = path.join(config.dataDir, 'myshelf.db')): Database.Database {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    db = new Database(file);
  } catch (e) {
    // Usually a bind-mounted data folder created by Docker as root, while the container runs as UID 1000.
    if (file !== ':memory:') throw new Error(`cannot open ${file}: is ${path.dirname(file)} writable? (in Docker: chown 1000:1000 on the host folder)`, { cause: e });
    throw e;
  }
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  // The WAL file is cut back to this size after checkpoints (otherwise it keeps its largest size, e.g. after a VACUUM).
  db.pragma('journal_size_limit = 16777216');
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      slug TEXT PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      keep INTEGER
    );
    CREATE TABLE IF NOT EXISTS profile_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL,
      json TEXT NOT NULL,
      saved_at INTEGER NOT NULL,
      author TEXT NOT NULL,
      replaced_at INTEGER NOT NULL,
      replaced_by TEXT NOT NULL,
      notes TEXT
    );
    CREATE INDEX IF NOT EXISTS profile_versions_slug ON profile_versions(slug, id);
    CREATE TABLE IF NOT EXISTS mcp_clients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      cimd INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS mcp_tokens (
      hash TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      grant_id TEXT NOT NULL,
      client_id TEXT,
      name TEXT,
      data TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER,
      last_used_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS mcp_tokens_grant ON mcp_tokens(grant_id);
    CREATE TABLE IF NOT EXISTS viewers (
      id TEXT PRIMARY KEY,
      account TEXT NOT NULL,
      profile INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      seen_at INTEGER,
      UNIQUE(account, profile)
    );
  `);
  // keep: seconds the entry is useful (TTL, stale-while-revalidate included); older databases lack it.
  if (!(db.pragma('table_info(cache)') as { name: string }[]).some((c) => c.name === 'keep')) db.exec('ALTER TABLE cache ADD COLUMN keep INTEGER');
  // author: who saved the profile last (editor, ai, file…), kept by its version when it is replaced.
  if (!(db.pragma('table_info(profiles)') as { name: string }[]).some((c) => c.name === 'author')) db.exec("ALTER TABLE profiles ADD COLUMN author TEXT NOT NULL DEFAULT 'cli'");
  // Space freed by pruning goes back to the file system (incremental_vacuum after each prune). Switching an
  // existing database needs one full VACUUM.
  if (file !== ':memory:' && db.pragma('auto_vacuum', { simple: true }) !== 2) {
    try {
      db.pragma('auto_vacuum = INCREMENTAL');
      db.exec('VACUUM');
    } catch {
      // Busy (another process has it open): tried again at the next start.
    }
  }
  return db;
}

export function getDb(): Database.Database {
  return db ?? openDb();
}

/** Used by tests to start from a clean in-memory database. */
export function resetDb(file = ':memory:'): Database.Database {
  db?.close();
  db = undefined;
  return openDb(file);
}

export function getSetting(key: string): string | undefined {
  const r = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return r?.value;
}

export function setSetting(key: string, value: string): void {
  getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export function deleteSetting(key: string): void {
  getDb().prepare('DELETE FROM settings WHERE key = ?').run(key);
}
