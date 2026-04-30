#!/usr/bin/env bash
# Campaign Planner — main launcher (macOS / Linux).
# Boots the Bun API + Vite dev server, opens the browser when ready, and
# streams logs to this terminal. Ctrl+C or close the window to stop.

set -e
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -d "node_modules" ]; then
  echo
  echo "=== Campaign Planner ====================================="
  echo "node_modules/ not found. Run ./install.sh first."
  echo
  exit 1
fi

# Bun resolution: prefer the version on PATH, fall back to the default
# install location ($HOME/.bun/bin/bun). Without the fallback, running
# ./run.sh in the same shell that just ran ./install.sh fails — bun's
# installer updates rc files, but the parent shell's PATH stays stale
# until a new shell starts.
if command -v bun >/dev/null 2>&1; then
  BUN=bun
elif [ -x "$HOME/.bun/bin/bun" ]; then
  BUN="$HOME/.bun/bin/bun"
else
  echo "[error] Bun was not found on PATH or at \$HOME/.bun/bin/bun."
  echo "Run ./install.sh first to fetch it."
  exit 1
fi

cat <<EOF

=== Campaign Planner =====================================
Working dir: $(pwd)

Bun API:  http://localhost:5174
Web UI:   http://localhost:5173

Browser will open when the server is up.
Press Ctrl+C to stop the planner.
If something is stuck, run ./kill.sh.
==========================================================

EOF

# Free ports if a previous launch crashed without cleanup.
kill_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -ti :"${port}" | xargs -r kill -9 2>/dev/null || true
  elif command -v fuser >/dev/null 2>&1; then
    fuser -k -n tcp "${port}" 2>/dev/null || true
  fi
}
kill_port 5173
kill_port 5174

# Pick a browser-opener for the platform.
open_browser() {
  local url="$1"
  if command -v open >/dev/null 2>&1; then
    open "${url}"               # macOS
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${url}"           # most Linux desktops
  elif command -v wslview >/dev/null 2>&1; then
    wslview "${url}"            # WSL with wslu
  fi
}
( sleep 5 && open_browser "http://localhost:5173" ) &

# Foreground: run the dev server. Ctrl+C stops everything via
# concurrently --kill-others.
exec "$BUN" run dev
