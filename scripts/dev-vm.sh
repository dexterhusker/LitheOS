#!/usr/bin/env bash
# LitheOS dev loop with the VirtualBox VM: serves LitheOS from WSL to the VM.
#
#   bash /mnt/f/LitheOS/scripts/dev-vm.sh
#
# Then boot the VM (LitheOS ISO). Its session sees this script at 10.0.2.2 and runs LitheOS
# from here instead of the copy in the ISO:
#   - UI changes (shell/, apps/, shared/): save the file on F:, the VM updates by itself;
#   - system changes (system/): rebuilt here automatically; press Ctrl+Alt+R in the VM.
# Changes on F: are copied into WSL every second while this runs.
# Ctrl+C stops it; the VM then falls back to the built-in LitheOS at its next restart.
# (package.json changed? Stop and start this script again so it runs npm install.)
set -euo pipefail

SRC=/mnt/f/LitheOS/
DEV="$HOME/lithe-dev"

sync_once() {
  rsync -a --delete --exclude={node_modules,dist,dist-system,out,lithe-dev.txt} "$SRC" "$DEV/"
}

echo "==> Syncing $SRC -> $DEV"
mkdir -p "$DEV"
sync_once
cd "$DEV"
if [[ ! -d node_modules || package.json -nt node_modules/.installed ]]; then
  echo "==> npm install"
  npm install --no-audit --no-fund
  touch node_modules/.installed
fi

pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT

echo "==> Copying changes from F: every second"
(while true; do sync_once; sleep 1; done) &
pids+=($!)

echo "==> System code: build + rebuild on change"
node scripts/build-system.mjs --watch >/tmp/lithe-system.log 2>&1 &
pids+=($!)

echo "==> UI dev server on port 5173"
npx vite --host 0.0.0.0 >/tmp/lithe-vite.log 2>&1 &
pids+=($!)

echo "==> Serving the system code to the VM on port 8787"
echo "LitheOS dev host" > lithe-dev.txt
python3 -m http.server 8787 --bind 0.0.0.0 >/tmp/lithe-serve.log 2>&1 &
pids+=($!)

sleep 2
echo
echo "Ready. Boot (or Ctrl+Alt+R) the VM; it will use this copy of LitheOS."
echo "Logs: /tmp/lithe-vite.log  /tmp/lithe-system.log  /tmp/lithe-serve.log"
wait
