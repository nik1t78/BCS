#!/usr/bin/env bash
set -euo pipefail
mkdir -p /data/profile
Xvfb :99 -screen 0 1440x900x24 -nolisten tcp &
sleep 1
x11vnc -display :99 -forever -shared -localhost -nopw -quiet &
websockify --web=/usr/share/novnc 6080 localhost:5900 &
exec node /app/src/server.js
