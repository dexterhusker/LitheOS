#!/bin/bash
# Updates tab (CLAUDE.md): runs the real `lithe-admin update-deploy` in its test mode (no root,
# everything under a temp folder) and checks what it puts in place and what it refuses.
# In WSL:  bash /mnt/f/LitheOS/scripts/test-update.sh
SRC=$(cd "$(dirname "$0")/.." && pwd)
H=$SRC/distro/live-build/config/includes.chroot/usr/local/sbin/lithe-admin
T=$(mktemp -d /tmp/update-test.XXXXXX)
trap 'rm -rf "$T"' EXIT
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
refuses() { # DESCRIPTION COMMAND...
  local d=$1
  shift
  if "$@" >/dev/null 2>&1; then no "$d (was accepted)"; else ok; fi
}

bash -n "$H" && ok || no "syntax"
bash -n "$SRC/scripts/deploy-live.sh" && ok || no "syntax deploy-live.sh"

export LITHE_ADM_TEST_ROOT=$T/root
mkdir -p "$LITHE_ADM_TEST_ROOT/opt/litheos/app/dist-system"
echo old >"$LITHE_ADM_TEST_ROOT/opt/litheos/app/dist-system/main.cjs"
deploy() { bash "$H" update-deploy "$@"; }

build() { # a finished build in $1
  mkdir -p "$1/dist/assets" "$1/dist-system"
  echo '{ "name": "litheos", "version": "1.2.3" }' >"$1/package.json"
  echo '<html>' >"$1/dist/index.html"
  echo new >"$1/dist-system/main.cjs"
  echo new >"$1/dist-system/preload.cjs"
  echo map >"$1/dist-system/main.cjs.map"
}
build "$T/src"

APP=$LITHE_ADM_TEST_ROOT/opt/litheos/app
refuses "a relative folder" deploy src abcdef1
refuses "a folder with .." deploy "$T/src/../src" abcdef1
refuses "a folder with a space or quote" deploy "$T/src;x" abcdef1
refuses "a missing folder" deploy "$T/nothing" abcdef1
refuses "a bad version string" deploy "$T/src" "abc; rm -rf /"
refuses "no version string" deploy "$T/src"
mkdir "$T/empty"
refuses "a folder with no build" deploy "$T/empty" abcdef1
mkdir -p "$T/other/dist/assets" "$T/other/dist-system"
echo '{ "name": "something-else" }' >"$T/other/package.json"
touch "$T/other/dist-system/main.cjs" "$T/other/dist-system/preload.cjs"
refuses "a build of another program" deploy "$T/other" abcdef1
refuses "the installed copy itself" deploy "$APP" abcdef1
check "the old version is untouched after refusals" grep -q old "$APP/dist-system/main.cjs"

# a link in the build
build "$T/linked"
ln -s /etc/passwd "$T/linked/dist/assets/leak"
refuses "a build with a symbolic link" deploy "$T/linked" abcdef1
check "...and nothing was left half done" test ! -e "$APP.new"
check "...the old version is untouched" grep -q old "$APP/dist-system/main.cjs"

# the real thing
out=$(deploy "$T/src" 0123abc 2>&1) && ok || no "a good build was refused: $out"
check "the new files are in place" grep -q new "$APP/dist-system/main.cjs"
check "the page files came too" test -f "$APP/dist/index.html"
check "package.json came too" grep -q litheos "$APP/package.json"
check "source maps are left out" test ! -e "$APP/dist-system/main.cjs.map"
check "the old copy is gone" test ! -e "$APP.old"
check "no staging folder is left" test ! -e "$APP.new"
check "version.json says what is installed" grep -q '"commit":"0123abc"' "$APP/version.json"
check "...and its version" grep -q '"version":"1.2.3"' "$APP/version.json"
check "nobody but root may write" test -z "$(find "$APP" -perm /022 -print -quit)"
check "it said what it did" bash -c "[[ \$1 == *'Switching'* && \$1 == *Done* ]]" _ "$out"

# deploying again replaces it
echo newer >"$T/src/dist-system/main.cjs"
deploy "$T/src" unknown >/dev/null 2>&1 && ok || no "a second deploy failed"
check "the second build replaced the first" grep -q newer "$APP/dist-system/main.cjs"
check "'unknown' is a version" grep -q '"commit":"unknown"' "$APP/version.json"

# the helper still refuses to run as a stranger
unset LITHE_ADM_TEST_ROOT
refuses "running without root and without the test folder" bash "$H" update-deploy "$T/src" abcdef1

# the git side: history, "is there an update", install and roll back, against real repositories
echo "== the git logic (real repositories)"
DEV="$HOME/lithe-dev"
mkdir -p "$DEV"
rsync -a --delete --exclude={node_modules,dist,dist-system,out,lithe-dev.txt} "$SRC/" "$DEV/"
(
  cd "$DEV" || exit 1
  if [[ ! -d node_modules || package.json -nt node_modules/.installed ]]; then
    npm install --no-audit --no-fund || exit 1
    touch node_modules/.installed
  fi
  npx esbuild scripts/update-tests/main.ts --bundle --platform=node --format=cjs --target=node22 --log-level=warning --outfile="$T/git-tests.cjs" &&
    node --test-reporter=spec "$T/git-tests.cjs" >"$T/git-tests.log" 2>&1
)
if [[ $? == 0 ]]; then ok; else no "git tests"; fi
grep -E '✖|^ℹ (tests|pass|fail)' "$T/git-tests.log"
if grep -q '✖' "$T/git-tests.log"; then sed -n '/failing tests/,$p' "$T/git-tests.log" | head -60; fi

echo
echo "$pass checks passed, $bad failed"
[[ $bad == 0 ]]
