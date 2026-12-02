#!/usr/bin/env bash
# Headless test screen for LitheOS (CLAUDE.md §6), in WSL: Xvfb + openbox (+ picom) running
# the *built* LitheOS with fake hardware services, in a private home, D-Bus session and
# runtime dir, so tests never touch your real settings or ~/Desktop.
#
#   bash /mnt/f/LitheOS/scripts/test-x11.sh start [--picom] [--no-build] [WxH]
#   bash /mnt/f/LitheOS/scripts/test-x11.sh shot /tmp/lithe-test/shot.png
#   source /tmp/lithe-test/env      # then xdotool / xprop / wmctrl / lithe-ctl talk to it
#   bash /mnt/f/LitheOS/scripts/test-x11.sh stop
#   LITHE_TEST_ARGS=--remote-debugging-port=9222 ... start   (extra Electron arguments)
#
# Logs: /tmp/lithe-test/*.log. No Xvfb/picom and no sudo? They are also looked for in
# ~/.local/lithe-tools (apt-get download xvfb picom ...; dpkg -x <deb> ~/.local/lithe-tools).
set -euo pipefail

# Everything runs in its own session (setsid): when the calling shell ends (e.g. a
# `wsl bash -lc` call returns), its SIGHUP would otherwise reset Xvfb and kill LitheOS.

SRC=/mnt/f/LitheOS/
DEV="$HOME/lithe-dev"
T=/tmp/lithe-test
DISP=:8
TOOLS="$HOME/.local/lithe-tools"
export LD_LIBRARY_PATH="$TOOLS/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

tool() {
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"
  elif [[ -x "$TOOLS/usr/bin/$1" ]]; then echo "$TOOLS/usr/bin/$1"
  fi
}

stop() {
  pkill -f -- '--lithe-test' 2>/dev/null || true
  for f in "$T"/*.pid; do
    [[ -f $f ]] || continue
    kill "$(cat "$f")" 2>/dev/null || true
    rm -f "$f"
  done
}

start() {
  local picom=0 build=1 size=1280x800
  for a in "$@"; do
    case $a in
      --picom) picom=1 ;;
      --no-build) build=0 ;;
      *x*) size=$a ;;
    esac
  done
  stop
  mkdir -p "$T/home/Desktop" "$T/run"
  chmod 700 "$T/run"

  if ((build)); then
    echo "==> Syncing and building"
    mkdir -p "$DEV"
    rsync -a --delete --exclude={node_modules,dist,dist-system,out,lithe-dev.txt} "$SRC" "$DEV/"
    cd "$DEV"
    if [[ ! -d node_modules || package.json -nt node_modules/.installed ]]; then
      npm install --no-audit --no-fund
      touch node_modules/.installed
    fi
    npm run build >"$T/build.log" 2>&1 || { tail -30 "$T/build.log"; exit 1; }
  fi
  cd "$DEV"

  local X
  X=$(tool Xvfb)
  [[ -n $X ]] || { echo "Xvfb not found (see the header of this script)"; exit 1; }
  echo "==> Xvfb $size on $DISP"
  setsid "$X" "$DISP" -screen 0 "${size}x24" -nolisten tcp >"$T/xvfb.log" 2>&1 &
  echo $! >"$T/xvfb.pid"
  for _ in $(seq 50); do DISPLAY=$DISP xprop -root >/dev/null 2>&1 && break; sleep 0.1; done

  export DISPLAY=$DISP HOME=$T/home XDG_RUNTIME_DIR=$T/run XDG_CONFIG_HOME=$T/home/.config
  export XDG_DATA_HOME=$T/home/.local/share XDG_CURRENT_DESKTOP=LitheOS
  export PATH="$DEV/distro/live-build/config/includes.chroot/usr/local/bin:$PATH"
  unset WAYLAND_DISPLAY
  dbus-daemon --session --fork --print-address=3 --print-pid=4 3>"$T/dbus.addr" 4>"$T/dbus.pid"
  export DBUS_SESSION_BUS_ADDRESS
  DBUS_SESSION_BUS_ADDRESS=$(head -1 "$T/dbus.addr")

  if ((picom)); then
    local P
    P=$(tool picom)
    [[ -n $P ]] || { echo "picom not found"; exit 1; }
    echo "==> picom"
    setsid "$P" --config "$DEV/distro/picom/picom.conf" >"$T/picom.log" 2>&1 &
    echo $! >"$T/picom.pid"
    export LITHE_COMPOSITOR=1
    sleep 0.5
  fi

  echo "==> openbox"
  setsid openbox --config-file "$DEV/distro/openbox/rc.xml" >"$T/openbox.log" 2>&1 &
  echo $! >"$T/openbox.pid"
  sleep 0.5

  {
    echo "export DISPLAY=$DISPLAY HOME=$HOME XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR"
    echo "export XDG_CONFIG_HOME=$XDG_CONFIG_HOME XDG_DATA_HOME=$XDG_DATA_HOME"
    echo "export DBUS_SESSION_BUS_ADDRESS='$DBUS_SESSION_BUS_ADDRESS'"
    echo "export PATH='$PATH'"
    echo "export LD_LIBRARY_PATH='$LD_LIBRARY_PATH'"
  } >"$T/env"

  echo "==> LitheOS (fake hardware services)"
  LITHE_FAKE=1 setsid node_modules/electron/dist/electron . --ozone-platform=x11 --no-sandbox --lithe-test ${LITHE_TEST_ARGS:-} >"$T/lithe.log" 2>&1 &
  echo $! >"$T/lithe.pid"
  for _ in $(seq 100); do
    xprop -root _NET_CLIENT_LIST 2>/dev/null | grep -q '0x' && break
    sleep 0.1
  done
  sleep 2
  echo "Ready. source $T/env to use xdotool/xprop on it. Log: $T/lithe.log"
}

shot() {
  # shellcheck disable=SC1091
  source "$T/env"
  local out=${1:-$T/shot.png}
  scrot -o "$out" 2>/dev/null || scrot "$out"
  echo "$out"
}

case "${1:-}" in
  start) shift; start "$@" ;;
  stop) stop ;;
  shot) shift; shot "$@" ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
