import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { DatabaseSync as SqliteDatabaseSync, SQLInputValue } from 'node:sqlite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const IS_VERCEL = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);

const PG_URL = (
  process.env.POSTGRES_URL ||
  process.env.DATABASE_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  ''
).trim();

export const DATA_DIR = IS_VERCEL
  ? path.resolve('/tmp', 'inlambib-data')
  : path.resolve(__dirname, 'data');

export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');

try {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
} catch {
  // Ignore if filesystem is read-only; media_files table stores uploads persistently
}

let pgPool: pg.Pool | null = null;
let sqliteDb: SqliteDatabaseSync | null = null;
let initPromise: Promise<void> | null = null;

export function isPostgres(): boolean {
  return Boolean(PG_URL);
}

export function isVercelEphemeralDb(): boolean {
  return IS_VERCEL && !PG_URL;
}

function convertPlaceholdersToPg(sql: string): string {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    username_norm TEXT UNIQUE NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    password_hash TEXT,
    avatar_url TEXT,
    bio TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_norm TEXT UNIQUE NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    caption TEXT NOT NULL,
    media_url TEXT,
    text_theme TEXT,
    location TEXT,
    section_id TEXT REFERENCES sections(id) ON DELETE SET NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT
  )`,
  `CREATE TABLE IF NOT EXISTS post_likes (
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (post_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS post_saves (
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (post_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    text_content TEXT,
    media_url TEXT,
    theme TEXT,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS direct_messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    media_url TEXT,
    read_at BIGINT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_dm_pair ON direct_messages(sender_id, receiver_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_dm_receiver ON direct_messages(receiver_id, read_at)`,
  `CREATE TABLE IF NOT EXISTS chat_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS chat_group_members (
    group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at BIGINT NOT NULL,
    last_read_at BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS chat_group_messages (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES chat_groups(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    media_url TEXT,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_group_msg_group_time ON chat_group_messages(group_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_group_members_user ON chat_group_members(user_id)`,
  `CREATE TABLE IF NOT EXISTS media_files (
    filename TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
];

async function initializeDatabase(): Promise<void> {
  if (PG_URL) {
    // Parse PostgreSQL BIGINT (OID 20) as JS number to match SQLite behavior for timestamps & counts
    pg.types.setTypeParser(20, (val: string) => Number(val));
    const isLocalPg =
      PG_URL.includes('localhost') ||
      PG_URL.includes('127.0.0.1') ||
      PG_URL.includes('sslmode=disable');

    pgPool = new pg.Pool({
      connectionString: PG_URL,
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      ssl: isLocalPg ? false : { rejectUnauthorized: false },
    });

    for (const stmt of SCHEMA_STATEMENTS) {
      await pgPool.query(stmt);
    }

    await pgPool.query(
      `INSERT INTO users (id, username, username_norm, role, password_hash, avatar_url, bio, created_at)
       VALUES ('admin', 'المدير', 'المدير', 'admin', NULL, NULL, 'مدير منصة inlambib', $1)
       ON CONFLICT DO NOTHING`,
      [Date.now()]
    );
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    sqliteDb = new DatabaseSync(path.join(DATA_DIR, 'lamma.db'));
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
    sqliteDb.exec('PRAGMA foreign_keys = ON;');

    for (const stmt of SCHEMA_STATEMENTS) {
      sqliteDb.exec(stmt);
    }

    // Safe migration for existing SQLite DBs created before section_id
    const postColumns = sqliteDb.prepare('PRAGMA table_info(posts)').all() as Array<{
      name: string;
    }>;
    if (!postColumns.some((c) => c.name === 'section_id')) {
      sqliteDb.exec(
        'ALTER TABLE posts ADD COLUMN section_id TEXT REFERENCES sections(id) ON DELETE SET NULL;'
      );
    }

    sqliteDb
      .prepare(
        `INSERT INTO users (id, username, username_norm, role, password_hash, avatar_url, bio, created_at)
         VALUES ('admin', 'المدير', 'المدير', 'admin', NULL, NULL, 'مدير منصة inlambib', ?)
         ON CONFLICT DO NOTHING`
      )
      .run(Date.now());
  }
}

export function ensureDbReady(): Promise<void> {
  if (!initPromise) {
    initPromise = initializeDatabase().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export async function dbGet<T>(sql: string, ...params: unknown[]): Promise<T | undefined> {
  await ensureDbReady();
  if (pgPool) {
    const res = await pgPool.query(convertPlaceholdersToPg(sql), params);
    return res.rows[0] as T | undefined;
  }
  return sqliteDb!.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
}

export async function dbAll<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  await ensureDbReady();
  if (pgPool) {
    const res = await pgPool.query(convertPlaceholdersToPg(sql), params);
    return res.rows as T[];
  }
  return sqliteDb!.prepare(sql).all(...(params as SQLInputValue[])) as T[];
}

export async function dbRun(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
  await ensureDbReady();
  if (pgPool) {
    const res = await pgPool.query(convertPlaceholdersToPg(sql), params);
    return { changes: res.rowCount ?? 0 };
  }
  const res = sqliteDb!.prepare(sql).run(...(params as SQLInputValue[]));
  return { changes: Number(res.changes ?? 0) };
}
