#!/usr/bin/env bash
# Campaign Planner — first-time setup (macOS / Linux).
# Verifies Bun is on PATH, then runs `bun install`.
# Run once after cloning. After it finishes, use ./run.sh.

set -e
cd "$(dirname "${BASH_SOURCE[0]}")"

echo
echo "=== Campaign Planner Install ============================="
echo "Working dir: $(pwd)"
echo

if ! command -v bun >/dev/null 2>&1; then
  echo "[error] Bun is not installed or not on PATH."
  echo
  echo "Install it from https://bun.sh:"
  echo
  echo "  curl -fsSL https://bun.sh/install | bash"
  echo
  echo "Then close and reopen your terminal and re-run ./install.sh."
  exit 1
fi

echo "Bun version: $(bun --version)"
echo
echo "Installing dependencies. This downloads ~100MB of packages"
echo "into node_modules/ — first run takes 10-30 seconds."
echo
bun install
echo
echo "=== Install complete ====================================="
echo
echo "Launch the planner with ./run.sh."
echo "Stop a stuck planner with ./kill.sh."
