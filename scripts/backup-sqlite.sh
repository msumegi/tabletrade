#!/usr/bin/env bash
# Safe online SQLite backup for LearnHere (works in WAL mode, zero sqlite3 CLI dependency).
umask 077
# Usage: LEARNHERE_DB_PATH=/data/learnhere.sqlite BACKUP_DIR=/backups ./scripts/backup-sqlite.sh
set -euo pipefail

DB_PATH="${LEARNHERE_DB_PATH:-/data/learnhere.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/learnhere}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
STAMP="$(date -u +%Y%m%d-%H%M%SZ)"
RAW_OUT="${BACKUP_DIR}/learnhere-${STAMP}.sqlite"
GZ_OUT="${RAW_OUT}.gz"

if [ ! -f "$DB_PATH" ]; then
  echo "ERROR: SQLite database not found at $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
const target = process.argv[2].replace(/\x27/g, "\x27\x27");
db.exec(`VACUUM INTO \x27${target}\x27`);
db.close();
' "$DB_PATH" "$RAW_OUT"

# Verify backup integrity before compressing
node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { readOnly: true });
const row = db.prepare("PRAGMA integrity_check;").get();
db.close();
if (!row || row.integrity_check !== "ok") {
  console.error("Backup integrity check failed:", row);
  process.exit(1);
}
' "$RAW_OUT"

gzip -9 "$RAW_OUT"
find "$BACKUP_DIR" -type f -name 'learnhere-*.sqlite.gz' -mtime +"$RETENTION_DAYS" -delete
echo "Backup verified and written: $GZ_OUT"
