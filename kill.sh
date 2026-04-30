#!/usr/bin/env bash
# Campaign Planner — force-stop (macOS / Linux).
# Kills any process listening on the planner's two ports (5173, 5174).
# Use this if a launch hung or the ports are reported in use.

echo
echo "=== Campaign Planner — Kill =============================="
echo "Looking for listeners on port 5173 (Vite) and 5174 (Bun API)…"
echo

found=0
kill_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    local pids
    pids=$(lsof -ti :"${port}" 2>/dev/null || true)
    for pid in $pids; do
      echo "Killing PID ${pid} (port ${port})…"
      kill -9 "${pid}" 2>/dev/null || true
      found=1
    done
  elif command -v fuser >/dev/null 2>&1; then
    if fuser -k -n tcp "${port}" 2>/dev/null; then
      echo "Killed listeners on port ${port}."
      found=1
    fi
  fi
}
kill_port 5173
kill_port 5174

if [ "${found}" = "0" ]; then
  echo "No planner processes found. Ports are already free."
else
  echo
  echo "Done. You can run ./run.sh again now."
fi
