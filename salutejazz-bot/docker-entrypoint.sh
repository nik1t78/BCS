#!/usr/bin/env bash
set -Eeuo pipefail

export DISPLAY="${DISPLAY:-:99}"
mkdir -p /tmp/.X11-unix "${BOT_PROFILE_DIR:-/data/profile}"
chmod 1777 /tmp/.X11-unix

XVFB_PID=""
X11VNC_PID=""
WEBSOCKIFY_PID=""
NODE_PID=""

cleanup() {
  for pid in "$NODE_PID" "$WEBSOCKIFY_PID" "$X11VNC_PID" "$XVFB_PID"; do
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT INT TERM

if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
  echo "Xvfb $DISPLAY уже доступен; использую существующий дисплей."
else
  rm -f /tmp/.X99-lock /tmp/.X11-unix/X99
  Xvfb "$DISPLAY" -screen 0 1440x900x24 -nolisten tcp -ac -noreset &
  XVFB_PID=$!
fi

x_ready=0
for _ in $(seq 1 50); do
  if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
    x_ready=1
    break
  fi
  if [[ -n "$XVFB_PID" ]] && ! kill -0 "$XVFB_PID" 2>/dev/null; then
    echo "ERROR: Xvfb завершился до готовности дисплея $DISPLAY" >&2
    exit 1
  fi
  sleep 0.2
done
if [[ "$x_ready" != "1" ]]; then
  echo "ERROR: X-сервер не открыл дисплей $DISPLAY за 10 секунд" >&2
  exit 1
fi

x11vnc -display "$DISPLAY" -forever -shared -localhost -nopw -quiet -noxdamage &
X11VNC_PID=$!
vnc_ready=0
for _ in $(seq 1 50); do
  if (echo > /dev/tcp/127.0.0.1/5900) 2>/dev/null; then
    vnc_ready=1
    break
  fi
  if ! kill -0 "$X11VNC_PID" 2>/dev/null; then
    echo "ERROR: x11vnc завершился до открытия порта 5900" >&2
    exit 1
  fi
  sleep 0.2
done
if [[ "$vnc_ready" != "1" ]]; then
  echo "ERROR: x11vnc не открыл порт 5900 за 10 секунд" >&2
  exit 1
fi

websockify --web=/usr/share/novnc 6080 localhost:5900 &
WEBSOCKIFY_PID=$!
web_ready=0
for _ in $(seq 1 50); do
  if (echo > /dev/tcp/127.0.0.1/6080) 2>/dev/null; then
    web_ready=1
    break
  fi
  if ! kill -0 "$WEBSOCKIFY_PID" 2>/dev/null; then
    echo "ERROR: websockify завершился до открытия порта 6080" >&2
    exit 1
  fi
  sleep 0.2
done
if [[ "$web_ready" != "1" ]]; then
  echo "ERROR: noVNC не открыл порт 6080 за 10 секунд" >&2
  exit 1
fi

echo "Xvfb $DISPLAY готов; x11vnc :5900 и noVNC :6080 запущены."
echo "BCS SaluteJazz Agent запускается на ${BOT_HOST:-0.0.0.0}:${BOT_PORT:-4179}"
echo "Вход и MFA выполняются вручную; профиль сохраняется в ${BOT_PROFILE_DIR:-/data/profile}."

node /app/src/server.js &
NODE_PID=$!
wait "$NODE_PID"
