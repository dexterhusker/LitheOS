#!/bin/bash
# Builds LitheOS's optional apps as standalone .deb files and the offline repository the App
# Store installs them from (docs/litheos_app_store_architecture_specification.md §3):
#
#   bash scripts/build-debs.sh [OUTDIR]       default: out/repo
#
# One package per app (lithe-notes, lithe-tasks, lithe-monitor, lithe-preview), all
# Architecture: all and a few KB each, plus lithe-runtime, which owns /usr/lib/lithe/apps/
# (its ".managed" marker tells LitheOS that only installed packages count). The apps' code is
# in the shared LitheOS bundle (/opt/litheos): a package adds the app's launcher stand-in
# (.desktop), its AppStream metadata and the marker system/services/store/native.ts looks for,
# so installing or removing a package is what turns the app on or off.
#
# Packages for apps that are not built yet are not made (the Store lists them as "coming soon").
# Needs dpkg-deb and apt-ftparchive (Debian: dpkg, apt-utils). build-iso.sh calls this and puts
# the result in the image as /usr/share/lithe/repo (registered by etc/apt/sources.list.d/
# lithe-local.sources); the ISO's hook installs them so apt knows they are there.
set -Eeuo pipefail
trap 'echo "!! failed at line $LINENO: $BASH_COMMAND" >&2' ERR

SRC=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-$SRC/out/repo}
APPS=(notes tasks monitor preview)

for tool in dpkg-deb apt-ftparchive gzip; do
  command -v "$tool" >/dev/null || {
    echo "Missing $tool (Debian: sudo apt install dpkg apt-utils)" >&2
    exit 1
  }
done

VERSION=$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$SRC/package.json" | head -1)
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
  echo "Can't read the version from package.json" >&2
  exit 1
}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"
rm -f "$OUT"/lithe-*.deb "$OUT"/Packages "$OUT"/Packages.gz

# Fixed timestamps (a rebuild of the same version gives the same files)
export SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH:-1767225600}

build() { # DIR NAME
  dpkg-deb --root-owner-group -Zxz --build "$1" "$OUT/$2_${VERSION}_all.deb" >/dev/null
  echo "  $2_${VERSION}_all.deb ($(du -k "$OUT/$2_${VERSION}_all.deb" | cut -f1) KB)"
}

# ------------------------------------------------------------------ lithe-runtime

R="$TMP/lithe-runtime"
mkdir -p "$R/DEBIAN" "$R/usr/lib/lithe/apps"
: >"$R/usr/lib/lithe/apps/.managed"
cat >"$R/DEBIAN/control" <<EOF
Package: lithe-runtime
Version: $VERSION
Architecture: all
Section: misc
Priority: optional
Maintainer: LitheOS <noreply@litheos.org>
Description: LitheOS shared runtime marker
 The LitheOS desktop and its apps run from /opt/litheos. This package owns the folder the
 optional apps' packages put their markers in, so the App Store can tell which are installed.
EOF
build "$R" lithe-runtime

# ------------------------------------------------------------------ the apps

for id in "${APPS[@]}"; do
  meta="$SRC/distro/packaging/apps/$id"
  [[ -f $meta/lithe-$id.desktop && -f $meta/org.litheos.$id.metainfo.xml ]] || {
    echo "No packaging metadata for $id in $meta" >&2
    exit 1
  }
  P="$TMP/lithe-$id"
  mkdir -p "$P/DEBIAN" "$P/usr/lib/lithe/apps/$id" "$P/usr/share/applications" "$P/usr/share/metainfo"
  printf '{ "id": "%s", "package": "lithe-%s", "version": "%s" }\n' "$id" "$id" "$VERSION" >"$P/usr/lib/lithe/apps/$id/app.json"
  install -m 644 "$meta/lithe-$id.desktop" "$P/usr/share/applications/lithe-$id.desktop"
  install -m 644 "$meta/org.litheos.$id.metainfo.xml" "$P/usr/share/metainfo/org.litheos.$id.metainfo.xml"
  summary=$(sed -n 's/^Comment=//p' "$meta/lithe-$id.desktop" | head -1)
  cat >"$P/DEBIAN/control" <<EOF
Package: lithe-$id
Version: $VERSION
Architecture: all
Section: misc
Priority: optional
Depends: lithe-runtime (>= $VERSION)
Maintainer: LitheOS <noreply@litheos.org>
Description: $summary
 $(sed -n 's/^Name=//p' "$meta/lithe-$id.desktop" | head -1), an optional LitheOS app. Removing the package keeps your
 data (in your home folder); the App Store's "Uninstall & Delete Data" deletes the app's own data too.
EOF
  # No maintainer scripts at all: nothing here can touch anyone's home folder.
  build "$P" "lithe-$id"
done

# ------------------------------------------------------------------ the index

(cd "$OUT" && apt-ftparchive packages . >Packages && gzip -9nc Packages >Packages.gz)
echo "==> $OUT ($(ls "$OUT"/*.deb | wc -l) packages, $(du -sk "$OUT" | cut -f1) KB)"
