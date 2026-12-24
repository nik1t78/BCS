#!/usr/bin/env bash
set -Eeuo pipefail

# This script is intentionally restricted to an ephemeral GitHub Actions runner.
# It creates and destroys an isolated Compose project and its named volumes.
if [[ "${GITHUB_ACTIONS:-}" != "true" || "${BCS_CI_RUNTIME_SMOKE:-}" != "1" ]]; then
  echo "Refusing to run outside the explicitly enabled GitHub Actions runtime job." >&2
  exit 2
fi

export COMPOSE_PROJECT_NAME="bcs-runtime-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
export DB_DATABASE="vks_schedule"
export DB_USERNAME="vks_user"
export DB_PASSWORD="ci-test-db-password"
export DB_ROOT_PASSWORD="ci-test-root-password"
export REDIS_PASSWORD="ci-test-redis-password"
export BOT_TOKEN="ci-server-agent-token-0123456789abcdef0123456789abcdef"
export APP_KEY="base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="
export APP_ENV="testing"
export APP_DEBUG="false"
export APP_URL="http://127.0.0.1"
export SITE_IP="127.0.0.1"
export LISTEN_IP="127.0.0.1"
export QUEUE_CONNECTION="database"
export CACHE_STORE="file"
export MAX_ENABLED="false"
export MAX_BOT_TOKEN=""
export MESSENGER="max"

cleanup() {
  docker compose down --volumes --remove-orphans
}
trap cleanup EXIT

wait_healthy() {
  local service="$1"
  local attempts="${2:-120}"
  local id status
  id="$(docker compose ps -q "$service")"
  if [[ -z "$id" ]]; then
    echo "No container found for service: $service" >&2
    docker compose ps
    return 1
  fi

  for ((i = 1; i <= attempts; i++)); do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")"
    if [[ "$status" == "healthy" || "$status" == "running" ]]; then
      echo "$service is $status"
      return 0
    fi
    if [[ "$status" == "unhealthy" || "$status" == "exited" || "$status" == "dead" ]]; then
      echo "$service entered state $status" >&2
      docker compose logs --no-color "$service"
      return 1
    fi
    sleep 5
  done

  echo "Timed out waiting for $service health" >&2
  docker compose logs --no-color "$service"
  return 1
}

echo "Starting isolated MySQL, Redis, Laravel, frontend and server-side browser agent containers..."
docker compose config --quiet
docker compose up -d --build mysql redis backend frontend
wait_healthy mysql 120
wait_healthy salutejazz-bot 120
wait_healthy backend 120

echo "Exporting Laravel public assets and applying migrations to the disposable CI database..."
docker compose run --rm backend-assets
docker compose run --rm backend php artisan migrate --force --no-interaction

echo "Starting Nginx so the authenticated API smoke test can reach Laravel through the supported HTTP entrypoint..."
docker compose up -d nginx
wait_healthy nginx 120

echo "Running real concurrent authenticated API booking requests against disposable MySQL..."
bash scripts/room-reservation-api-concurrency-smoke.sh

echo "Starting queue worker and scheduler..."
docker compose up -d queue scheduler

echo "Checking SPA response..."
curl --fail --silent --show-error http://127.0.0.1/ --output /tmp/bcs-runtime-index.html
grep -q '<html' /tmp/bcs-runtime-index.html

echo "Checking Laravel API through Nginx..."
curl --fail --silent --show-error http://127.0.0.1/api/health --output /tmp/bcs-runtime-health.json
grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' /tmp/bcs-runtime-health.json

echo "Checking public TV screen page and token-protected schedule API..."
tv_token="ci-tv-smoke-token-0123456789abcdef0123456789abcdef"
docker compose exec -T mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "INSERT INTO vks_schedule.rooms (name, capacity, is_active, tv_token, created_at, updated_at) VALUES (CONVERT(0x42435320434920545620526f6f6d USING utf8mb4), 6, 1, 0x63692d74762d736d6f6b652d746f6b656e2d3031323334353637383961626364656630313233343536373839616263646566, NOW(), NOW())"'
tv_room_id="$(docker compose exec -T mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -Nse "SELECT id FROM vks_schedule.rooms WHERE BINARY name = BINARY CONVERT(0x42435320434920545620526f6f6d USING utf8mb4) LIMIT 1"' | tr -d '\r')"
test -n "$tv_room_id"
docker compose exec -T backend php artisan tv:diagnose "$tv_room_id"
curl --fail --silent --show-error "http://127.0.0.1/tv/$tv_room_id?token=$tv_token" --output /tmp/bcs-runtime-tv.html
grep -q 'Экран зала' /tmp/bcs-runtime-tv.html

echo "Checking missing/inactive TV room renders a safe 404 page (no Blade fatal error)..."
tv_missing_status="$(curl --silent --show-error --output /tmp/bcs-runtime-tv-missing.html --write-out '%{http_code}' "http://127.0.0.1/tv/999999")"
test "$tv_missing_status" = "404"
grep -q 'Зал не найден' /tmp/bcs-runtime-tv-missing.html
curl --fail --silent --show-error "http://127.0.0.1/api/tv/$tv_room_id/next?token=$tv_token" --output /tmp/bcs-runtime-tv-next.json
grep -q 'BCS CI TV Room' /tmp/bcs-runtime-tv-next.json
curl --fail --silent --show-error "http://127.0.0.1/api/tv/$tv_room_id/all?token=$tv_token" --output /tmp/bcs-runtime-tv-all.json
grep -q '"meetings"' /tmp/bcs-runtime-tv-all.json

# Add a recurring meeting anchored yesterday and verify that both TV endpoints
# expand its next occurrence, not merely return an empty-room response.
docker compose exec -T mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "INSERT INTO vks_schedule.users (name, login, password, created_at, updated_at) VALUES (CONVERT(0x42435320434920545620526563757272656e6365 USING utf8mb4), CONVERT(0x6263732d63692d74762d726563757272696e67 USING utf8mb4), CONVERT(0x6e6f742d757365642d63692d70617373776f7264 USING utf8mb4), NOW(), NOW()) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)"'
tv_user_id="$(docker compose exec -T mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -Nse "SELECT id FROM vks_schedule.users WHERE BINARY login = BINARY CONVERT(0x6263732d63692d74762d726563757272696e67 USING utf8mb4) LIMIT 1"' | tr -d '\r')"
test -n "$tv_user_id"
docker compose exec -T -e TV_USER_ID="$tv_user_id" mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "INSERT INTO vks_schedule.meetings (title, date, start_time, end_time, organizer_id, room, status, recurring, repeat_until, is_private, created_at, updated_at) VALUES (CONVERT(0x42435320434920726563757272696e67205456206d656574696e67 USING utf8mb4), DATE_SUB(CURDATE(), INTERVAL 1 DAY), TIME(DATE_ADD(NOW(), INTERVAL 30 MINUTE)), TIME(DATE_ADD(NOW(), INTERVAL 60 MINUTE)), $TV_USER_ID, CONVERT(0x42435320434920545620526f6f6d USING utf8mb4), CONVERT(0x7363686564756c6564 USING utf8mb4), CONVERT(0x6461696c79 USING utf8mb4), DATE_ADD(CURDATE(), INTERVAL 2 DAY), 0, NOW(), NOW())"'
curl --fail --silent --show-error "http://127.0.0.1/api/tv/$tv_room_id/next?token=$tv_token" --output /tmp/bcs-runtime-tv-next-recurring.json
grep -q 'BCS CI recurring TV meeting' /tmp/bcs-runtime-tv-next-recurring.json
curl --fail --silent --show-error "http://127.0.0.1/api/tv/$tv_room_id/all?token=$tv_token" --output /tmp/bcs-runtime-tv-all-recurring.json
grep -q 'BCS CI recurring TV meeting' /tmp/bcs-runtime-tv-all-recurring.json

# A currently running meeting must be selected as "next" and marked live,
# while the future recurring occurrence remains in the upcoming list.
docker compose exec -T -e TV_USER_ID="$tv_user_id" mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "SET time_zone = \"+03:00\"; INSERT INTO vks_schedule.meetings (title, date, start_time, end_time, organizer_id, room, status, recurring, is_private, created_at, updated_at) VALUES (CONVERT(0x4243532043492063757272656e74205456206d656574696e67 USING utf8mb4), CURDATE(), TIME(DATE_SUB(NOW(), INTERVAL 5 MINUTE)), TIME(DATE_ADD(NOW(), INTERVAL 20 MINUTE)), $TV_USER_ID, CONVERT(0x42435320434920545620526f6f6d USING utf8mb4), CONVERT(0x696e2d70726f6772657373 USING utf8mb4), CONVERT(0x6e6f6e65 USING utf8mb4), 0, NOW(), NOW())"'
curl --fail --silent --show-error "http://127.0.0.1/api/tv/$tv_room_id/next?token=$tv_token" --output /tmp/bcs-runtime-tv-current.json
grep -q 'BCS CI current TV meeting' /tmp/bcs-runtime-tv-current.json
grep -q '"live":true' /tmp/bcs-runtime-tv-current.json
curl --fail --silent --show-error "http://127.0.0.1/tv/$tv_room_id?token=$tv_token" --output /tmp/bcs-runtime-tv-refresh.html
grep -q 'var POLL_MS = 10000' /tmp/bcs-runtime-tv-refresh.html
grep -q 'setInterval(poll, POLL_MS)' /tmp/bcs-runtime-tv-refresh.html

tv_bad_status="$(curl --silent --show-error --output /tmp/bcs-runtime-tv-invalid.json --write-out '%{http_code}' "http://127.0.0.1/api/tv/$tv_room_id/next?token=invalid")"
test "$tv_bad_status" = "403"

echo "Checking uncached server-time endpoint..."
curl --fail --silent --show-error -D /tmp/bcs-runtime-time-headers.txt \
  'http://127.0.0.1/api/time?_=1730000000' --output /tmp/bcs-runtime-time.json
grep -qi 'cache-control:.*no-store' /tmp/bcs-runtime-time-headers.txt
grep -q '"server_time"' /tmp/bcs-runtime-time.json

echo "Checking scheduled backup command, archive integrity and restore into a disposable database..."
docker compose exec -T backend php artisan db:backup --keep=14
docker compose exec -T backend sh -lc '
  set -eu
  backup="$(find storage/app/backups -maxdepth 1 -type f -name "backup-*.sql.gz" | sort | tail -n 1)"
  test -n "$backup"
  gzip -t "$backup"
  test -f "$backup.json"
  php -r '\''$f=$argv[1]; $m=json_decode(file_get_contents($f.".json"), true); if (!is_array($m) || !hash_equals((string)($m["sha256"] ?? ""), hash_file("sha256", $f))) { fwrite(STDERR, "Backup SHA-256 metadata mismatch\\n"); exit(1); }'\'' "$backup"
'
backup_name="$(docker compose exec -T backend sh -lc 'basename "$(find storage/app/backups -maxdepth 1 -type f -name "backup-*.sql.gz" | sort | tail -n 1)"' | tr -d '\r')"
test -n "$backup_name"
docker compose exec -T mysql sh -lc '
  set -eu
  mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "CREATE DATABASE bcs_restore_test"
'
docker compose exec -T backend sh -lc 'gzip -dc "storage/app/backups/'"$backup_name"'"' | \
  docker compose exec -T mysql sh -lc 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" bcs_restore_test'
docker compose exec -T mysql sh -lc '
  set -eu
  count="$(mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -Nse "SELECT COUNT(*) FROM bcs_restore_test.migrations")"
  test "$count" -gt 0
  mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "DROP DATABASE bcs_restore_test"
'

echo "Checking Laravel writable storage and worker/scheduler boot..."
docker compose exec -T backend sh -lc 'test -d storage/framework/cache/data && test -d storage/framework/sessions'
docker compose exec -T queue sh -lc "ps -ef | grep '[q]ueue:work' >/dev/null"
docker compose exec -T scheduler php artisan schedule:list --no-interaction >/dev/null

echo "Docker runtime smoke checks passed: SPA, API, MySQL migrations, storage, queue and scheduler."
