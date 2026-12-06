#!/usr/bin/env bash
set -Eeuo pipefail

# 校验一个备份集：manifest 校验 + SQLite integrity_check + 关键表行数。
# 用法: ./scripts/verify-backup.sh backups/20261206-033000

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SET_DIR="${1:-}"

if [ -z "$SET_DIR" ] || [ ! -d "$SET_DIR" ]; then
  echo "用法: $0 <备份集目录>" >&2
  exit 1
fi

if [ -f "$SET_DIR/manifest.sha256" ]; then
  echo "[verify] manifest 校验"
  ( cd "$SET_DIR" && sha256sum -c manifest.sha256 )
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

gunzip -c "$SET_DIR/db.sqlite.gz" > "$TMP_DIR/db.sqlite"

# 注意：备份库是 WAL 模式，只读挂载时 SQLite 无法创建 -shm，会报 SQLITE_CANTOPEN；
# 所以这里对临时目录用可写挂载（只是临时目录，不影响生产数据卷）。
docker compose run --rm -T --no-deps --entrypoint node \
  -v "$TMP_DIR:/backup" server -e '
const Database = require("better-sqlite3");
const db = new Database("/backup/db.sqlite", { readonly: true });
const check = db.pragma("integrity_check");
const ok = check.length === 1 && check[0].integrity_check === "ok";
const tables = [
  "monitors",
  "signals",
  "notes",
  "trade_cases",
  "trade_case_images",
  "self_checks",
  "trade_records"
];
const rows = {};
for (const table of tables) {
  try {
    rows[table] = db.prepare(`SELECT COUNT(1) AS c FROM ${table}`).get().c;
  } catch {
    rows[table] = null;
  }
}
db.close();
console.log(JSON.stringify({ ok, rows }));
process.exit(ok ? 0 : 1);
' < /dev/null
