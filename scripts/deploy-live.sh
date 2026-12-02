#!/bin/bash
# Puts this checkout of LitheOS on THIS computer (an installed LitheOS, not the ISO build).
#
#   cd ~/LitheOS && git pull && bash scripts/deploy-live.sh [--no-restart]
#
# Run it as your normal user, in a terminal (it asks for your password with sudo where root is
# needed). It is the one-time step that gives an older install the Updates feature; after that,
# Settings → Maintenance → Updates does the same thing without a terminal.
#
#   1. installs what building needs (git, nodejs, npm) if it is missing
#   2. npm install + npm run build, as you
#   3. installs the new lithe-admin (the root helper that knows `update-deploy`)
#   4. lithe-admin update-deploy: copies dist/ and dist-system/ to /opt/litheos/app
#   5. restarts LitheOS (the session starts it again with the new code)
set -Eeuo pipefail
trap 'echo "!! failed at line $LINENO: $BASH_COMMAND" >&2' ERR

[[ $(id -u) != 0 ]] || {
  echo "Run this as your normal user, not as root (the build must not leave root-owned files)." >&2
  exit 1
}
SRC=$(cd "$(dirname "$0")/.." && pwd)
cd "$SRC"
grep -q '"name": "litheos"' package.json || {
  echo "This is not a LitheOS folder: $SRC" >&2
  exit 1
}
[[ -d /opt/litheos ]] || {
  echo "LitheOS is not installed on this computer (no /opt/litheos). This script is for an installed system." >&2
  exit 1
}
RESTART=1
[[ ${1:-} != --no-restart ]] || RESTART=0

echo "==> 1/5 Build tools"
need=()
for tool in git node npm; do
  command -v "$tool" >/dev/null || need+=("$tool")
done
if ((${#need[@]})); then
  echo "Missing: ${need[*]}. Installing git, nodejs and npm with apt (needs your password)."
  sudo apt-get update
  sudo apt-get install -y git nodejs npm
fi
echo "node $(node --version), npm $(npm --version)"

echo "==> 2/5 Building"
# Electron itself is already in /opt/litheos/electron: do not download another copy
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
if [[ ! -d node_modules || package-lock.json -nt node_modules/.package-lock.json ]]; then
  npm install --no-audit --no-fund
fi
npm run build

echo "==> 3/5 The root helper"
SBIN=distro/live-build/config/includes.chroot/usr/local/sbin
sudo install -m 755 -o root -g root "$SBIN/lithe-admin" /usr/local/sbin/lithe-admin
# the App Store's helper (and its polkit file, for the day there is an authentication agent)
LIBEXEC=distro/live-build/config/includes.chroot/usr/libexec/lithe
sudo install -d -m 755 -o root -g root /usr/libexec/lithe
sudo install -m 755 -o root -g root "$LIBEXEC/lithe-pkg-helper" /usr/libexec/lithe/lithe-pkg-helper
if [[ -d /usr/share/polkit-1/actions ]]; then
  sudo install -m 644 -o root -g root distro/live-build/config/includes.chroot/usr/share/polkit-1/actions/org.litheos.store.manage-packages.policy /usr/share/polkit-1/actions/
fi

echo "==> 4/5 Installing the build"
commit=$(git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)
[[ $commit =~ ^[0-9a-f]{7,40}$ ]] || commit=unknown
sudo /usr/local/sbin/lithe-admin update-deploy "$SRC" "$commit"

echo "==> 5/5 Restarting LitheOS"
if ((RESTART)); then
  echo "Open windows close now; the desktop comes back in a few seconds."
  sleep 2
  exec /usr/local/bin/lithe-restart
fi
echo "Not restarted: press Ctrl+Alt+R, or log out and in, to run the new version."
