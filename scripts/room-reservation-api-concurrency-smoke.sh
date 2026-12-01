#!/usr/bin/env bash
set -Eeuo pipefail

# Real HTTP/API concurrency regression. This script is invoked only by the
# isolated GitHub Actions Compose smoke stack (never against a user database).
: "${GITHUB_ACTIONS:?GitHub Actions is required}"
: "${BCS_CI_RUNTIME_SMOKE:?CI runtime smoke opt-in is required}"

echo "Preparing disposable CI identity for room-reservation API concurrency checks..."
docker compose exec -T backend php artisan db:seed --force --no-interaction >/dev/null

token="$(docker compose exec -T backend php -r '
require "vendor/autoload.php";
$app = require "bootstrap/app.php";
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$user = App\Models\User::where("login", "admin")->firstOrFail();
echo $user->createToken("ci-room-reservation-smoke")->plainTextToken;
' | tr -d '\r')"
test -n "$token"

date_key="$(date -u -d '+30 days' +%F)"
run_key="${GITHUB_RUN_ID:-ci}-${GITHUB_RUN_ATTEMPT:-1}"
base_url="http://127.0.0.1/api/meetings"

request_meeting() {
  local room="$1" title="$2" output="$3"
  local payload status
  payload="$(python3 -c 'import json,sys; print(json.dumps({
    "title": sys.argv[1],
    "description": "Disposable CI room reservation concurrency test",
    "date": sys.argv[2],
    "start_time": "10:00",
    "end_time": "11:00",
    "room": sys.argv[3],
    "priority": "medium",
    "reminder_minutes": 15,
    "recurring": "none",
    "participants": [],
    "participant_emails": [],
    "is_private": False,
    "requires_support": False
  }))' "$title" "$date_key" "$room")"
  status="$(curl --silent --show-error --output "$output" --write-out '%{http_code}' \
    --request POST "$base_url" \
    --header "Authorization: Bearer $token" \
    --header 'Accept: application/json' \
    --header 'Content-Type: application/json' \
    --data "$payload")"
  printf '%s' "$status"
}

# Same date/time, separate room names: both POSTs must be accepted.
room_a="CI ${run_key} Room A"
room_b="CI ${run_key} Room B"
request_meeting "$room_a" "CI different room A ${run_key}" /tmp/bcs-room-different-a.json > /tmp/bcs-room-different-a.status &
pid_a=$!
request_meeting "$room_b" "CI different room B ${run_key}" /tmp/bcs-room-different-b.json > /tmp/bcs-room-different-b.status &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
status_a="$(cat /tmp/bcs-room-different-a.status)"
status_b="$(cat /tmp/bcs-room-different-b.status)"
if [[ "$status_a" != "201" || "$status_b" != "201" ]]; then
  echo "Different-room concurrent bookings should both return 201; got $status_a and $status_b" >&2
  cat /tmp/bcs-room-different-a.json /tmp/bcs-room-different-b.json >&2
  exit 1
fi
echo "[PASS] Concurrent same-time bookings in different rooms both return 201"

# Same date/time and same room: exactly one POST must be accepted; the other
# must be rejected with the controller's validation response (HTTP 422).
shared_room="CI ${run_key} Shared Room"
request_meeting "$shared_room" "CI same room A ${run_key}" /tmp/bcs-room-same-a.json > /tmp/bcs-room-same-a.status &
pid_a=$!
request_meeting "$shared_room" "CI same room B ${run_key}" /tmp/bcs-room-same-b.json > /tmp/bcs-room-same-b.status &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
status_a="$(cat /tmp/bcs-room-same-a.status)"
status_b="$(cat /tmp/bcs-room-same-b.status)"
accepted=0
rejected=0
[[ "$status_a" == "201" ]] && accepted=$((accepted + 1))
[[ "$status_b" == "201" ]] && accepted=$((accepted + 1))
[[ "$status_a" == "422" ]] && rejected=$((rejected + 1))
[[ "$status_b" == "422" ]] && rejected=$((rejected + 1))
if [[ "$accepted" -ne 1 || "$rejected" -ne 1 ]]; then
  echo "Same-room concurrent bookings must yield one 201 and one 422; got $status_a and $status_b" >&2
  cat /tmp/bcs-room-same-a.json /tmp/bcs-room-same-b.json >&2
  exit 1
fi
echo "[PASS] Concurrent overlapping bookings in one room yield one 201 and one 422"

echo "Room reservation API concurrency checks passed."
