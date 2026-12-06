#!/usr/bin/env bash
set -Eeuo pipefail

# 从备份集恢复数据库（可选恢复 .env 与本地图片镜像）。
# 用法:
#   ./scripts/restore-backup.sh backups/20261206-033000 [--with-env] [--with-images /path/to/images] [--yes]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SET_DIR=""
YES=0
WITH_ENV=0
WITH_IMAGES=""

while [ $# -gt 0 ]; do
  case "$1" in
    --yes)
      YES=1
      ;;
    --with-env)
      WITH_ENV=1
      ;;
    --with-images)
      shift
      WITH_IMAGES="${1:-}"
      ;;
    *)
      SET_DIR="$1"
      ;;
  esac
  shift
done

if [ -z "$SET_DIR" ] || [ ! -f "$SET_DIR/db.sqlite.gz" ]; then
  echo "用法: $0 <备份集目录> [--with-env] [--with-images <图片目录>] [--yes]" >&2
  exit 1
fi

if [ "$YES" != "1" ]; then
  read -r -p "将用该备份覆盖当前数据库，确认恢复？[y/N] " answer

  case "$answer" in
    y | Y | yes | YES) ;;
    *)
      echo "已取消"
      exit 1
      ;;
  esac
fi

log() {
  printf '[%s] %s\n' "$(date '+%F %T')" "$*"
}

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

gunzip -c "$SET_DIR/db.sqlite.gz" > "$TMP_DIR/crypto-market-monitor.db"

log "停止 server"
docker compose stop server

log "写入数据库并清理 WAL/SHM"
docker compose run --rm -T --no-deps \
  -v "$TMP_DIR:/restore:ro" \
  --entrypoint sh server -c \
  'cp /restore/crypto-market-monitor.db /app/data/crypto-market-monitor.db && rm -f /app/data/crypto-market-monitor.db-wal /app/data/crypto-market-monitor.db-shm' < /dev/null

if [ "$WITH_ENV" = "1" ]; then
  if [ -f "$SET_DIR/env" ]; then
    cp "$SET_DIR/env" .env
    chmod 600 .env
    log "已恢复 .env"
  else
    log "备份集中没有 env，跳过"
  fi
fi

if [ -n "$WITH_IMAGES" ]; then
  if [ -d "$WITH_IMAGES" ]; then
    docker compose run --rm -T --no-deps \
      -v "$WITH_IMAGES:/images:ro" \
      --entrypoint sh server -c \
      'mkdir -p /app/data/case-images && cp -a /images/. /app/data/case-images/' < /dev/null
    log "已恢复图片: $WITH_IMAGES"
  else
    log "图片目录不存在: $WITH_IMAGES"
  fi
fi

log "启动 server"
docker compose up -d server

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1/api/health 2>/dev/null | grep -q '"status":"ok"'; then
    log "恢复完成，健康检查通过"
    exit 0
  fi
  sleep 2
done

log "健康检查失败，请查看: docker compose logs --tail=100 server"
exit 1
