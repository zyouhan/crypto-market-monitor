#!/usr/bin/env bash
set -Eeuo pipefail

# 生成一个自包含的数据库备份集：
#   backups/<stamp>/{db.sqlite.gz, env, meta.json, manifest.sha256}
#
# 只备份 SQLite 数据库和 .env；交易案例图片由本地按需拉取，服务器不保存图片副本。

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
ALERT_ENABLED="${BACKUP_ALERT:-1}"
STAMP="$(date +%Y%m%d-%H%M%S)"
SET_DIR="backups/${STAMP}"
TMP_IN_CONTAINER="/app/data/.backup-tmp.db"

log() {
  printf '[%s] %s\n' "$(date '+%F %T')" "$*"
}

send_alert() {
  local message="$1"

  if [ "${ALERT_ENABLED}" = "0" ]; then
    return 0
  fi

  local sendkey=""

  if [ -f .env ]; then
    sendkey="$(
      grep -E '^SERVERCHAN_SENDKEY=' .env \
        | head -n 1 \
        | cut -d= -f2- \
        | tr -d '"' \
        | tr -d "'" \
        | tr -d '\r'
    )" || true
  fi

  if [ -z "${sendkey}" ]; then
    return 0
  fi

  curl -fsS -m 10 -X POST \
    "https://sctapi.ftqq.com/${sendkey}.send" \
    --data-urlencode "title=备份失败 $(hostname)" \
    --data-urlencode "desp=${message}" >/dev/null 2>&1 || true
}

cleanup_container_tmp() {
  docker compose exec -T server rm -f "${TMP_IN_CONTAINER}" \
    >/dev/null 2>&1 || true
}

fail() {
  log "备份失败: $*"
  cleanup_container_tmp
  rm -rf "${SET_DIR}" 2>/dev/null || true
  send_alert "$*"
  exit 1
}

trap 'status=$?; if [ "$status" -ne 0 ]; then send_alert "脚本异常退出（状态 ${status}，行 ${LINENO}）"; fi' ERR

if [ ! -f docker-compose.yml ]; then
  fail "当前目录不是项目根目录: ${ROOT_DIR}"
fi

if command -v flock >/dev/null 2>&1; then
  exec 9>/tmp/crypto-market-monitor-backup.lock

  if ! flock -w 600 9; then
    fail "等待备份锁超时，可能有另一个备份任务正在运行"
  fi
fi

log "开始备份 ${STAMP}"

CONTAINER_ID="$(docker compose ps -q server || true)"

if [ -z "${CONTAINER_ID}" ]; then
  fail "server 容器未运行，无法创建一致性快照"
fi

mkdir -p "${SET_DIR}"
chmod 700 "${SET_DIR}"

log "创建 SQLite 一致性快照"
docker compose exec -T server node -e '
const Database = require("better-sqlite3");
const db = new Database("/app/data/crypto-market-monitor.db", { readonly: true });
db.backup("/app/data/.backup-tmp.db")
  .then(() => {
    db.close();
    console.log("snapshot-created");
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
' || fail "快照创建失败"

log "校验快照并统计行数"
docker compose exec -T server node -e '
const Database = require("better-sqlite3");
const db = new Database("/app/data/.backup-tmp.db", { readonly: true });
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
' > "${SET_DIR}/.check.json" || fail "快照 integrity_check 未通过"

docker cp "${CONTAINER_ID}:${TMP_IN_CONTAINER}" "${SET_DIR}/db.sqlite" \
  || fail "复制快照失败"
cleanup_container_tmp

gzip -9 "${SET_DIR}/db.sqlite" || fail "压缩快照失败"

cp .env "${SET_DIR}/env" || fail "复制 .env 失败"
chmod 600 "${SET_DIR}/env"

COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
DB_BYTES="$(stat -c %s "${SET_DIR}/db.sqlite.gz")"

cat > "${SET_DIR}/meta.json" <<EOF
{
  "stamp": "${STAMP}",
  "created_at": "$(date -Iseconds)",
  "host": "$(hostname)",
  "commit": "${COMMIT}",
  "db_bytes": ${DB_BYTES},
  "check": $(cat "${SET_DIR}/.check.json")
}
EOF
rm -f "${SET_DIR}/.check.json"

(
  cd "${SET_DIR}"
  sha256sum db.sqlite.gz env meta.json > manifest.sha256
) || fail "生成 manifest 失败"

find backups -mindepth 1 -maxdepth 1 -type d \
  -mtime "+${KEEP_DAYS}" -exec rm -rf {} + 2>/dev/null || true
find backups -mindepth 1 -maxdepth 1 -type f \
  -name 'backup-*.db' -mtime "+${KEEP_DAYS}" -delete 2>/dev/null || true

log "备份完成: ${SET_DIR}（$(du -sh "${SET_DIR}" | cut -f1)）"
