#!/usr/bin/env bash
# Campaign Planner -- uninstaller (macOS / Linux).
# Removes everything install.sh created (node_modules, bun.lock, dist).
# Asks separately before touching your campaign data so a misclick can't
# erase work. To fully remove the planner, delete this folder afterwards.

set -e
cd "$(dirname "${BASH_SOURCE[0]}")"

cat <<EOF

=== Campaign Planner -- Uninstall ========================
Working dir: $(pwd)

This removes the install artefacts:
  - node_modules/        (downloaded packages)
  - bun.lock             (install lockfile)
  - dist/                (build output, if present)

It does NOT remove your campaign data by default.

EOF

# Stop the planner if it's running so we don't try to delete open files.
# Both ports — errors silenced.
kill_port() {
  local port="$1"
  if command -v lsof >/dev/null 2>&1; then
    lsof -ti :"${port}" 2>/dev/null | xargs -r kill -9 2>/dev/null || true
  elif command -v fuser >/dev/null 2>&1; then
    fuser -k -n tcp "${port}" 2>/dev/null || true
  fi
}
kill_port 5173
kill_port 5174

read -r -p "Proceed with the basic uninstall? [y/N] " confirm
case "${confirm}" in
  [yY]|[yY][eE][sS]) ;;
  *) echo "Aborted."; exit 0 ;;
esac

echo
[ -d node_modules ] && echo "Removing node_modules/ ..." && rm -rf node_modules
[ -f bun.lock ]     && echo "Removing bun.lock ..."     && rm -f bun.lock
[ -d dist ]         && echo "Removing dist/ ..."         && rm -rf dist
echo "Done."
echo

cat <<EOF
==========================================================
Optional: also wipe your campaign data.
This deletes:
  - data/              (entities + terrain.geojson)
  - assets/maps/*      (uploaded map backdrops)
  - assets/locations/  (pin images)
  - assets/features/   (feature images)
It does NOT touch config/*.yaml.
This CANNOT be undone. Export your campaign first if unsure.
==========================================================

EOF

read -r -p "Also wipe campaign data? [y/N] " wipe
case "${wipe}" in
  [yY]|[yY][eE][sS]) ;;
  *) echo "Skipped data wipe. Your campaign data is intact."; finalize=true ;;
esac

if [ -z "${finalize:-}" ]; then
  echo
  echo "Wiping data and uploaded assets ..."
  # Preserve the .gitkeep markers so the empty directory structure stays
  # consistent with a fresh checkout.
  for d in data assets/maps assets/locations assets/features; do
    if [ -d "$d" ]; then
      find "$d" -mindepth 1 ! -name '.gitkeep' -delete 2>/dev/null || true
    fi
  done
  echo "Campaign data wiped."
fi

cat <<EOF

==========================================================
Uninstall complete.

To completely remove the planner: delete this folder.
If you have a dock entry or shortcut, remove it manually.
==========================================================

EOF
