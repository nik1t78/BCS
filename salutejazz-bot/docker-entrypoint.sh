#!/usr/bin/env bash
set -Eeuo pipefail

export DISPLAY="${DISPLAY:-:99}"
PROFILE_DIR="${BOT_PROFILE_DIR:-/data}"
mkdir -p /tmp/.X11-unix "$PROFILE_DIR"
chmod 1777 /tmp/.X11-unix

XVFB_PID=""
X11VNC_PID=""
WEBSOCKIFY_PID=""
NODE_PID=""

cleanup() {
  for pid in "$NODE_PID" "$WEBSOCKIFY_PID" "$X11VNC_PID" "$XVFB_PID"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  done
}
trap cleanup EXIT INT TERM

if ! xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
  DISPLAY_NUMBER="${DISPLAY#:}"
  rm -f "/tmp/.X${DISPLAY_NUMBER}-lock" "/tmp/.X11-unix/X${DISPLAY_NUMBER}"
  Xvfb "$DISPLAY" -screen 0 1440x900x24 -nolisten tcp -ac -noreset &
  XVFB_PID=$!
fi

x_ready=0
for _ in $(seq 1 60); do
  if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then x_ready=1; break; fi
  if [[ -n "$XVFB_PID" ]] && ! kill -0 "$XVFB_PID" 2>/dev/null; then
    echo "ERROR: Xvfb завершился до готовности дисплея $DISPLAY" >&2; exit 1
  fi
  sleep 0.2
done
if [[ "$x_ready" != "1" ]]; then echo "ERROR: X-сервер $DISPLAY не готов за 12 секунд" >&2; exit 1; fi

x11vnc -display "$DISPLAY" -forever -shared -localhost -nopw -quiet -noxdamage &
X11VNC_PID=$!
vnc_ready=0
for _ in $(seq 1 60); do
  if (echo > /dev/tcp/127.0.0.1/5900) 2>/dev/null; then vnc_ready=1; break; fi
  if ! kill -0 "$X11VNC_PID" 2>/dev/null; then echo "ERROR: x11vnc не запустился" >&2; exit 1; fi
  sleep 0.2
done
if [[ "$vnc_ready" != "1" ]]; then echo "ERROR: порт VNC 5900 не открылся" >&2; exit 1; fi

websockify --web=/usr/share/novnc 6080 localhost:5900 &
WEBSOCKIFY_PID=$!
web_ready=0
for _ in $(seq 1 60); do
  if (echo > /dev/tcp/127.0.0.1/6080) 2>/dev/null; then web_ready=1; break; fi
  if ! kill -0 "$WEBSOCKIFY_PID" 2>/dev/null; then echo "ERROR: websockify не запустился" >&2; exit 1; fi
  sleep 0.2
done
if [[ "$web_ready" != "1" ]]; then echo "ERROR: порт noVNC 6080 не открылся" >&2; exit 1; fi

echo "Дисплей $DISPLAY, VNC :5900 и noVNC :6080 готовы."
echo "Профиль Chromium: $PROFILE_DIR (данные не удаляются)."
echo "Запуск агента BCS SaluteJazz..."
node /app/src/server.js &
NODE_PID=$!
wait "$NODE_PID"
