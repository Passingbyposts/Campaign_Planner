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

# Resolve bun: prefer one on PATH, otherwise fetch the official installer
# and reference the standard install location ($HOME/.bun/bin/bun) for the
# rest of the script. The installer updates rc files, but the running shell
# only picks that up after rehash/reopen, so we use the absolute path here.
if command -v bun >/dev/null 2>&1; then
  BUN=bun
else
  echo "Bun is not installed. Installing from https://bun.sh ..."
  echo "(one-time download, ~30MB; the planner needs it to run)"
  echo
  if ! curl -fsSL https://bun.sh/install | bash; then
    echo
    echo "[error] Bun install failed. See output above."
    echo "You can try installing manually: https://bun.sh"
    exit 1
  fi
  BUN="$HOME/.bun/bin/bun"
  if [ ! -x "$BUN" ]; then
    echo
    echo "[error] Bun install seemed to succeed but $BUN was not found."
    echo "Try opening a new terminal and running ./install.sh again."
    exit 1
  fi
  echo
  echo "Bun installed to $BUN"
  echo
fi

echo "Bun version: $("$BUN" --version)"
echo
echo "Installing dependencies. This downloads ~100MB of packages"
echo "into node_modules/ — first run takes 10-30 seconds."
echo
"$BUN" install
echo
echo "=== Install complete ====================================="
echo
echo "Launch the planner with ./run.sh."
echo "Stop a stuck planner with ./kill.sh."
