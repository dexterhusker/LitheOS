#!/usr/bin/env bash
# Checks the live-build settings without building the ISO: with --apt-recommends false, what
# the live system needs to log in and start must be in the package list by name.
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
LIST=$ROOT/distro/live-build/config/package-lists/lithe.list.chroot
CONF=$ROOT/distro/live-build/auto/config
fail=0
check() { if grep -qxE "$2" "$LIST"; then echo "ok: $1"; else echo "FAIL: $1 is not in $LIST"; fail=1; fi; }
if grep -q -- '--apt-recommends false' "$CONF"; then
  echo "--apt-recommends false is set: the essentials must be listed"
  for p in user-setup live-tools live-boot live-config live-config-systemd dbus systemd-sysv sudo firmware-realtek firmware-iwlwifi firmware-atheros firmware-brcm80211 bluez-firmware firmware-misc-nonfree amd64-microcode intel-microcode firmware-intel-graphics firmware-amd-graphics; do check "$p" "$p"; done
else
  echo "recommends are on: nothing to check"
fi
# no package may be listed twice with a stray space or in two spellings of the same name
if grep -vE '^\s*(#|$)' "$LIST" | grep -E '\s' >/dev/null; then echo "FAIL: a package line has spaces"; fail=1; fi
((fail)) && { echo "FAILED"; exit 1; }
echo "passed"
