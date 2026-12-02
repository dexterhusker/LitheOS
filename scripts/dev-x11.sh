#!/usr/bin/env bash
# LitheOS dev loop in WSL: copies F:\LitheOS into ~/lithe-dev, then runs it inside a nested
# X11 screen (Xephyr) with openbox, i.e. the same window manager as the real OS.
#
#   bash /mnt/f/LitheOS/scripts/dev-x11.sh            # 1280x800
#   bash /mnt/f/LitheOS/scripts/dev-x11.sh 1920x1080  # other size
#
# Close the Xephyr window (or Ctrl+C here) to stop everything.
set -euo pipefail

SRC=/mnt/f/LitheOS/
DEV="$HOME/lithe-dev"
SIZE="${1:-1280x800}"
DISP=:2

need=()
for bin in Xephyr openbox rsync xprop wmctrl; do command -v "$bin" >/dev/null || need+=("$bin"); done
if ((${#need[@]})); then
  echo "Installing missing tools: ${need[*]}"
  sudo apt install -y xserver-xephyr openbox rsync x11-utils wmctrl
fi

echo "==> Syncing $SRC -> $DEV"
mkdir -p "$DEV"
rsync -a --delete --exclude={node_modules,dist,dist-system} "$SRC" "$DEV/"
cd "$DEV"

# Reinstall packages only when package.json changed.
if [[ ! -d node_modules || package.json -nt node_modules/.installed ]]; then
  echo "==> npm install"
  npm install --no-audit --no-fund
  touch node_modules/.installed
fi

# lithe-ctl (used by the openbox keybinds, e.g. Super+Space) straight from the source tree.
export PATH="$DEV/distro/live-build/config/includes.chroot/usr/local/bin:$PATH"
export XDG_CURRENT_DESKTOP=LitheOS

cleanup() {
  [[ -n "${UI_PID:-}" ]] && kill "$UI_PID" 2>/dev/null || true
  [[ -n "${WM_PID:-}" ]] && kill "$WM_PID" 2>/dev/null || true
  [[ -n "${X_PID:-}" ]] && kill "$X_PID" 2>/dev/null || true
}
trap cleanup EXIT

echo "==> Starting Xephyr $SIZE on $DISP"
Xephyr "$DISP" -screen "$SIZE" -title "LitheOS (dev)" -resizeable -ac -br -noreset >/dev/null 2>&1 &
X_PID=$!
for _ in $(seq 50); do xprop -display "$DISP" -root >/dev/null 2>&1 && break; sleep 0.1; done

echo "==> Starting openbox"
DISPLAY=$DISP openbox --config-file "$DEV/distro/openbox/rc.xml" >/dev/null 2>&1 &
WM_PID=$!
sleep 0.5

echo "==> Starting the UI dev server"
npx vite >/tmp/lithe-vite.log 2>&1 &
UI_PID=$!
node scripts/build-system.mjs >/dev/null

for _ in $(seq 100); do (echo >/dev/tcp/127.0.0.1/5173) 2>/dev/null && break; sleep 0.1; done

echo "==> Starting LitheOS (Ctrl+C to stop)"
# WSLg also offers Wayland: force X11 so we test what the real OS runs.
# LITHE_FAKE=1: pretend Wi-Fi, sound, Bluetooth and battery (WSL has none of them).
env -u WAYLAND_DISPLAY DISPLAY=$DISP LITHE_DEV_URL=http://localhost:5173 LITHE_FAKE="${LITHE_FAKE:-1}" \
  npx electron . --ozone-platform=x11