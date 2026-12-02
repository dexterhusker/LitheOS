#!/bin/bash
# The App Store (CLAUDE.md §6), in WSL:  bash /mnt/f/LitheOS/scripts/test-store.sh
#  1. the offline repository: scripts/build-debs.sh makes the packages and a Packages.gz that apt
#     reads with no internet (private apt folders, no root);
#  2. the packages: what each contains, and that none has a maintainer script (nothing can touch
#     a home folder);
#  3. lithe-pkg-helper with stand-ins for apt-get and flatpak (no real package is touched):
#     it refuses every protected core package, removal that would drag one along, bad names;
#     "remove" keeps data and "--purge" is apt's own; progress and errors reach the Store;
#  4. lithe-admin's `store` verb hands the job over;
#  5. the protected list is the same in the helper and in shared/store.ts.
# The Store's service code and the Iris tools (permissions, audit ledger) are tested by
# scripts/test-iris.sh; typecheck and build by `npm run typecheck && npm run build`.
set -uo pipefail

SRC=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d /tmp/store-suite.XXXXXX)
trap 'rm -rf "$T"' EXIT
SBIN=distro/live-build/config/includes.chroot/usr/local/sbin
HELPER=distro/live-build/config/includes.chroot/usr/libexec/lithe/lithe-pkg-helper
pass=0
bad=0
ok() { pass=$((pass + 1)); }
no() {
  bad=$((bad + 1))
  echo "FAIL: $*"
}
check() { # DESCRIPTION COMMAND...
  local d=$1
  shift
  if "$@" >/dev/null 2>&1; then ok; else no "$d"; fi
}
has() { grep -qF -- "$2" "$1"; }
hasnt() { ! grep -qF -- "$2" "$1"; }
cd "$SRC" || exit 1

# LF whatever the editor saved (bash can't run CRLF scripts)
tr -d '\r' <"$HELPER" >"$T/lithe-pkg-helper"
tr -d '\r' <"$SBIN/lithe-admin" >"$T/lithe-admin"
chmod +x "$T/lithe-pkg-helper"
check "syntax lithe-pkg-helper" bash -n "$T/lithe-pkg-helper"
check "syntax lithe-admin" bash -n "$T/lithe-admin"
check "syntax build-debs.sh" bash -n scripts/build-debs.sh

# ------------------------------------------------------------------ 1. the repository

echo "== the offline repository"
REPO=$T/repo
if bash scripts/build-debs.sh "$REPO" >"$T/build.log" 2>&1; then ok; else
  no "build-debs.sh"
  cat "$T/build.log"
fi
for pkg in lithe-runtime lithe-notes lithe-tasks lithe-monitor lithe-preview; do
  check "$pkg is in the repository" bash -c "ls '$REPO'/${pkg}_*_all.deb"
  check "Packages lists $pkg" bash -c "zcat '$REPO/Packages.gz' | grep -qx 'Package: $pkg'"
done
check "Packages.gz is the index of Packages" bash -c "zcat '$REPO/Packages.gz' | cmp - '$REPO/Packages'"
mkdir -p "$T/apt/lists/partial" "$T/apt/cache/archives/partial" "$T/apt/etc"
echo "deb [trusted=yes] file:$REPO ./" >"$T/apt/etc/sources.list"
touch "$T/apt/status"
APT=(-o "Dir::Etc::SourceList=$T/apt/etc/sources.list" -o Dir::Etc::SourceParts=/dev/null -o "Dir::State::Lists=$T/apt/lists"
  -o "Dir::Cache=$T/apt/cache" -o "Dir::State::status=$T/apt/status" -o Debug::NoLocking=1 -o APT::Sandbox::User=)
if apt-get "${APT[@]}" update >"$T/apt.log" 2>&1; then ok; else
  no "apt reads the repository offline"
  cat "$T/apt.log"
fi
apt-cache "${APT[@]}" policy lithe-notes >"$T/policy.txt" 2>&1
check "apt-cache policy lithe-notes resolves offline" grep -q 'Candidate: [0-9]' "$T/policy.txt"
apt-get "${APT[@]}" -s install lithe-notes >"$T/sim.txt" 2>&1
check "installing lithe-notes pulls in lithe-runtime" grep -q 'Inst lithe-runtime' "$T/sim.txt"
check "…and lithe-notes itself" grep -q 'Inst lithe-notes' "$T/sim.txt"

# ------------------------------------------------------------------ 2. the packages

echo "== the packages"
for app in notes tasks monitor preview; do
  deb=$(ls "$REPO"/lithe-${app}_*_all.deb)
  dpkg-deb -c "$deb" >"$T/$app.contents"
  check "$app: the app's marker" has "$T/$app.contents" "usr/lib/lithe/apps/$app/app.json"
  check "$app: the launcher stand-in" has "$T/$app.contents" "usr/share/applications/lithe-$app.desktop"
  check "$app: AppStream metadata" has "$T/$app.contents" "usr/share/metainfo/org.litheos.$app.metainfo.xml"
  check "$app: nothing else (no files in a home folder)" bash -c "! grep -E '/home/|/root/|/etc/skel' '$T/$app.contents'"
  dpkg-deb -I "$deb" >"$T/$app.info"
  check "$app: depends on lithe-runtime" grep -q 'Depends: lithe-runtime' "$T/$app.info"
  check "$app: Architecture all" grep -q 'Architecture: all' "$T/$app.info"
  check "$app: package size under 300 KB" bash -c "[[ \$(stat -c %s '$deb') -lt 307200 ]]"
  mkdir -p "$T/ctl-$app"
  dpkg-deb -e "$deb" "$T/ctl-$app"
  check "$app: no maintainer scripts" bash -c "[[ \$(ls '$T/ctl-$app') == control ]]"
  dpkg-deb -x "$deb" "$T/x-$app"
  check "$app: the desktop file stays hidden and names the app" bash -c "grep -q '^NoDisplay=true' '$T/x-$app/usr/share/applications/lithe-$app.desktop' && grep -q '^X-Lithe-App=$app' '$T/x-$app/usr/share/applications/lithe-$app.desktop'"
  check "$app: the metainfo is well-formed XML" node -e "
    const s = require('fs').readFileSync('$T/x-$app/usr/share/metainfo/org.litheos.$app.metainfo.xml', 'utf8');
    if (!/<component type=\"desktop-application\">/.test(s) || !s.includes('<id>org.litheos.$app</id>') || !s.includes('xml:lang=\"es\"') || !s.includes('xml:lang=\"ca\"')) process.exit(1);
    const open = (s.match(/<(?!\\/|\\?|!)[a-z_]+(?:\\s[^>]*[^/])?>/g) || []).length, close = (s.match(/<\\/[a-z_]+>/g) || []).length;
    if (open !== close) process.exit(1);"
done
check "lithe-runtime owns .managed" bash -c "dpkg-deb -c '$REPO'/lithe-runtime_*_all.deb | grep -q 'usr/lib/lithe/apps/.managed'"
check "the Store's built-in apps match the packages (NATIVE_APPS)" node -e "
  const s = require('fs').readFileSync('shared/store.ts', 'utf8');
  for (const id of ['notes','tasks','monitor','preview']) if (!s.includes(\"packageName: 'lithe-\" + id + \"'\")) process.exit(1);"

# ------------------------------------------------------------------ 3. the helper

echo "== lithe-pkg-helper"
STUB=$T/bin
mkdir -p "$STUB"
# stand-ins: they write what they were asked into a log, and print what the real tools print
cat >"$STUB/apt-get" <<'EOF'
#!/bin/bash
echo "apt-get $*" >>"$STUB_LOG"
if [[ " $* " == *" -s "* ]]; then
  # a removal simulation: what apt would also remove
  if [[ ${STUB_DRAGS:-} == 1 ]]; then echo "Remv lithe-shell [0.5.0]"; fi
  echo "Remv ${*: -1} [0.5.0]"
  exit 0
fi
if [[ $* == *update* ]]; then exit "${STUB_UPDATE_FAILS:-0}"; fi
echo "dlstatus:1:15.5:Downloading"
echo "pmstatus:${*: -1}:60.0000:Installing"
echo "Some apt message"
exit "${STUB_APT_EXIT:-0}"
EOF
cat >"$STUB/flatpak" <<'EOF'
#!/bin/bash
echo "flatpak $*" >>"$STUB_LOG"
exit "${STUB_FLATPAK_EXIT:-0}"
EOF
chmod +x "$STUB"/*
export STUB_LOG=$T/stub.log
export LITHE_PKG_TEST_BIN=$STUB
run() { : >"$STUB_LOG"; bash "$T/lithe-pkg-helper" "$@" >"$T/out.txt" 2>"$T/err.txt"; }

# every protected package is refused, by name, and never reaches apt
for pkg in lithe-shell lithe-settings lithe-store lithe-files lithe-terminal lithe-iris lithe-runtime xorg openbox network-manager pipewire sudo systemd; do
  if run remove apt "$pkg"; then no "removing $pkg was allowed"; else ok; fi
  check "$pkg: no apt call" bash -c "! grep -q 'apt-get' '$STUB_LOG'"
  check "$pkg: the Store is told why" has "$T/out.txt" "@@ERROR"
  if run remove lithe "$pkg"; then no "removing $pkg (as a lithe package) was allowed"; else ok; fi
done
for pkg in xserver-xorg-video-intel linux-image-6.12.0-amd64 systemd-resolved pipewire-pulse network-manager-gnome; do
  if run remove apt "$pkg"; then no "removing $pkg (by prefix) was allowed"; else ok; fi
done
check "the helper answers 'protected' for the core and no for the rest" bash -c "
  bash '$T/lithe-pkg-helper' protected lithe-store && ! bash '$T/lithe-pkg-helper' protected lithe-notes && bash '$T/lithe-pkg-helper' protected xserver-xorg-core && ! bash '$T/lithe-pkg-helper' protected vlc"

# removing something that would drag a protected package along
STUB_DRAGS=1 run remove apt some-app && no "a removal that drags lithe-shell along was allowed" || ok
check "…it says which package" has "$T/err.txt" "lithe-shell"
check "…and nothing was removed" bash -c "! grep -qE 'apt-get (remove|purge)' '$STUB_LOG'"

# a normal removal keeps data; purge is apt's own and nothing else
run remove lithe lithe-notes && ok || no "removing lithe-notes"
check "remove: apt-get remove, not purge" bash -c "grep -q 'apt-get remove -y' '$STUB_LOG' && ! grep -q purge '$STUB_LOG'"
check "remove: progress reaches the Store" has "$T/out.txt" "@@PROGRESS 60 Installing"
check "remove: the stage" has "$T/out.txt" "@@STAGE removing"
run remove lithe lithe-notes --purge && ok || no "purging lithe-notes"
check "purge: apt-get purge" has "$STUB_LOG" "apt-get purge -y"
check "purge: no other file removal" bash -c "! grep -E 'rm |find ' '$STUB_LOG'"
run remove lithe lithe-notes --everything && no "an unknown option was accepted" || ok

# installing
run install lithe lithe-tasks && ok || no "installing lithe-tasks"
check "install: apt-get install -y" has "$STUB_LOG" "apt-get install -y"
check "install: the package" has "$STUB_LOG" "lithe-tasks"
check "install: download progress as a percentage" has "$T/out.txt" "@@PROGRESS 15 Downloading"
check "install: finishes at 100" has "$T/out.txt" "@@PROGRESS 100"
check "install: an offline refresh does not stop it" bash -c "STUB_UPDATE_FAILS=100 bash '$T/lithe-pkg-helper' install apt vlc >/dev/null 2>&1"
if STUB_APT_EXIT=100 run install apt vlc; then no "a failing apt reported success"; else ok; fi
run install flatpak org.gimp.GIMP && ok || no "flatpak install"
check "flatpak: from Flathub, system-wide, no prompts" has "$STUB_LOG" "flatpak install --system -y --noninteractive flathub org.gimp.GIMP"
run remove flatpak org.gimp.GIMP && ok || no "flatpak remove"
check "flatpak remove" has "$STUB_LOG" "flatpak uninstall --system -y --noninteractive org.gimp.GIMP"
run update-all && ok || no "update-all"
check "update-all: apt and Flatpak" bash -c "grep -q 'full-upgrade' '$STUB_LOG' && grep -q 'flatpak update' '$STUB_LOG'"

# names that could be options or paths, and a "lithe" package that is not one
for badname in '-y' '--force-yes' 'a b' 'a;b' '../x' 'VLC' '.hidden' ''; do
  if run install apt "$badname"; then no "install apt '$badname' was allowed"; else ok; fi
  check "install '$badname': apt was not called" bash -c "! grep -q . '$STUB_LOG'"
done
if run install lithe vlc; then no "a non-lithe package as source lithe"; else ok; fi
if run install snap vlc; then no "an unknown source"; else ok; fi
if run install flatpak '-x'; then no "a flatpak id like an option"; else ok; fi
if run frobnicate; then no "an unknown action"; else ok; fi
# without the test stand-ins and without root it refuses
check "not root, no test mode: refused" bash -c "! env -u LITHE_PKG_TEST_BIN bash '$T/lithe-pkg-helper' install apt vlc"

# user data: the helper has no way to reach it
for needle in '/home' '$HOME' 'rm -rf' 'rm -r ' '.local/share' 'find '; do
  check "the helper never mentions '$needle'" bash -c "! grep -F -- '$needle' '$T/lithe-pkg-helper' | grep -v '^#'"
done
mkdir -p "$T/home/.local/share/lithe/notes"
echo "my notes" >"$T/home/.local/share/lithe/notes/keep.txt"
HOME=$T/home run remove lithe lithe-notes --purge
check "a purge leaves the home folder alone" has "$T/home/.local/share/lithe/notes/keep.txt" "my notes"

# ------------------------------------------------------------------ 4. through lithe-admin

echo "== lithe-admin store"
mkdir -p "$T/root"
adm() { : >"$STUB_LOG"; LITHE_ADM_TEST_ROOT=$T/root LITHE_PKG_HELPER=$T/lithe-pkg-helper bash "$T/lithe-admin" "$@" >"$T/out.txt" 2>"$T/err.txt"; }
adm store install lithe lithe-notes && ok || no "lithe-admin store install"
check "lithe-admin hands the job to the helper" has "$STUB_LOG" "apt-get install -y"
if adm store remove apt lithe-shell; then no "lithe-admin removed a core package"; else ok; fi
check "…and says why" has "$T/out.txt" "@@ERROR"
if LITHE_ADM_TEST_ROOT=$T/root LITHE_PKG_HELPER=$T/missing bash "$T/lithe-admin" store install lithe lithe-notes >"$T/out.txt" 2>"$T/err.txt"; then no "lithe-admin without the helper"; else ok; fi
check "…it names the way out" has "$T/err.txt" "scripts/deploy-live.sh"
check "lithe-admin lists the verb" has "$T/lithe-admin" "lithe-admin store ARGS"

# ------------------------------------------------------------------ 5. one list of protected packages

echo "== the protected list"
node -e "
  const fs = require('fs');
  const ts = fs.readFileSync('shared/store.ts', 'utf8');
  const sh = fs.readFileSync('$T/lithe-pkg-helper', 'utf8');
  const list = (text, re) => (re.exec(text)?.[1] ?? '').split(/[\\s,']+/).filter(Boolean).sort().join(' ');
  const a = list(ts, /PROTECTED_PACKAGES: readonly string\\[\\] = \\[([\\s\\S]*?)\\];/);
  const b = list(sh, /^PROTECTED=\\(([\\s\\S]*?)\\)/m);
  const c = list(ts, /PROTECTED_PREFIXES: readonly string\\[\\] = \\[([\\s\\S]*?)\\];/);
  const d = list(sh, /^PROTECTED_PREFIXES=\\(([^)]*)\\)/m);
  if (!a || a !== b) { console.error('packages differ:\\n' + a + '\\n' + b); process.exit(1); }
  if (!c || c !== d) { console.error('prefixes differ:\\n' + c + '\\n' + d); process.exit(1); }
" && ok || no "shared/store.ts and lithe-pkg-helper protect different packages"
check "the polkit action names the helper" has distro/live-build/config/includes.chroot/usr/share/polkit-1/actions/org.litheos.store.manage-packages.policy "/usr/libexec/lithe/lithe-pkg-helper"
check "the polkit action id" has distro/live-build/config/includes.chroot/usr/share/polkit-1/actions/org.litheos.store.manage-packages.policy 'org.litheos.store.manage-packages'
check "the local repository source" has distro/live-build/config/includes.chroot/etc/apt/sources.list.d/lithe-local.sources "URIs: file:/usr/share/lithe/repo"
check "the remote source is off until its mirror and key exist" has distro/live-build/config/includes.chroot/etc/apt/sources.list.d/lithe-remote.sources "Enabled: no"
check "the ISO hook installs the apps' packages" has distro/live-build/config/hooks/live/0100-litheos.hook.chroot "lithe-runtime_*_all.deb"
check "the ISO build makes the repository" has scripts/build-iso.sh "build-debs.sh"

echo
echo "store tests: $pass passed, $bad failed"
[[ $bad == 0 ]]
