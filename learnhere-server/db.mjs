import { DatabaseSync } from "node:sqlite";
import fs from "fs";
import path from "path";

function ensureColumn(db, table, col, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  }
}

export function openDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS councils (
      slug TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      short_name TEXT NOT NULL,
      region TEXT NOT NULL,
      tagline TEXT NOT NULL,
      website_url TEXT,
      contact_email TEXT,
      cut_cents INTEGER,
      bundle_cut_cents INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS council_admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      council_slug TEXT NOT NULL REFERENCES councils(slug) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'readonly',
      created_at TEXT NOT NULL,
      UNIQUE(user_id, council_slug)
    );

    CREATE TABLE IF NOT EXISTS checkout_sessions (
      session_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_slug TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_number TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_slug TEXT NOT NULL,
      course_title TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      stripe_session_id TEXT UNIQUE,
      payment_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_slug TEXT NOT NULL,
      order_id INTEGER REFERENCES orders(id),
      enrolled_at TEXT NOT NULL,
      UNIQUE(user_id, course_slug)
    );

    CREATE TABLE IF NOT EXISTS lesson_progress (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_slug TEXT NOT NULL,
      lesson_number INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, course_slug, lesson_number)
    );

    CREATE TABLE IF NOT EXISTS exam_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_slug TEXT NOT NULL,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      percent REAL NOT NULL,
      passed INTEGER NOT NULL,
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      cert_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      learner_name TEXT NOT NULL,
      course_slug TEXT NOT NULL,
      course_title TEXT NOT NULL,
      hours_label TEXT,
      score_percent REAL NOT NULL,
      issued_at TEXT NOT NULL,
      signature TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      UNIQUE(user_id, course_slug)
    );
  `);

  // Phase 2 safe additive columns (backward-compatible with Phase 1 DBs)
  ensureColumn(db, "checkout_sessions", "order_type", "TEXT NOT NULL DEFAULT 'single'");
  ensureColumn(db, "checkout_sessions", "bundle_courses_json", "TEXT");
  ensureColumn(db, "checkout_sessions", "council_slug", "TEXT");

  ensureColumn(db, "orders", "order_type", "TEXT NOT NULL DEFAULT 'single'");
  ensureColumn(db, "orders", "bundle_courses_json", "TEXT");
  ensureColumn(db, "orders", "council_slug", "TEXT");
  ensureColumn(db, "orders", "council_cut_cents", "INTEGER NOT NULL DEFAULT 0");

  ensureColumn(db, "enrollments", "council_slug", "TEXT");

  return db;
}
