#!/bin/bash
# Iris AI (CLAUDE.md §6), in WSL:  bash /mnt/f/LitheOS/scripts/test-iris.sh
#  1. the policy file the real lithe-security writes for every level (its test mode, no root);
#  2. the service's modules (scripts/iris-tests/main.ts): Iris Pulse in en/es/ca and its
#     speed, the policy, tools and file confinement, the activity log, downloads, the local
#     router with a stand-in llama-server process, Gaming Mode, level 5, translations;
#  3. the installer helper: its Iris plan (--dry-run) and its download functions.
# No model and no real llama-server are downloaded or run.
set -uo pipefail

SRC=$(cd "$(dirname "$0")/.." && pwd)
DEV="$HOME/lithe-dev"
T=$(mktemp -d /tmp/iris-suite.XXXXXX)
SBIN=distro/live-build/config/includes.chroot/usr/local/sbin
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

server_pid=
cleanup() {
  [[ -n $server_pid ]] && kill "$server_pid" 2>/dev/null
  rm -rf "$T"
}
trap cleanup EXIT

echo "== syncing to $DEV"
mkdir -p "$DEV"
rsync -a --delete --exclude={node_modules,dist,dist-system,out,lithe-dev.txt} "$SRC/" "$DEV/"
cd "$DEV" || exit 1
if [[ ! -d node_modules || package.json -nt node_modules/.installed ]]; then
  npm install --no-audit --no-fund || exit 1
  touch node_modules/.installed
fi
# LF whatever the editor saved (bash can't run CRLF scripts)
for f in lithe-security lithe-install lithe-admin; do
  tr -d '\r' <"$SRC/$SBIN/$f" >"$T/$f"
  check "syntax $f" bash -n "$T/$f"
done

echo "== the policy lithe-security writes for each level"
mkdir -p "$T/policies"
for n in 0 1 2 3 4 5; do
  R=$T/root$n
  mkdir -p "$R/usr/local/sbin" "$R/etc/apparmor.d" "$R/etc/ufw" "$R/proc" "$R/tmp" "$R/var/tmp" "$R/home/ana" \
    "$R/sys/bus/usb/devices/usb1" "$R/sys/kernel/security" "$R/run" "$R/usr" "$R/boot"
  cp "$T/lithe-admin" "$T/lithe-security" "$R/usr/local/sbin/"
  chmod 755 "$R"/usr/local/sbin/*
  echo 'ana:x:1000:1000::/home/ana:/bin/bash' >"$R/etc/passwd"
  echo 'ENABLED=no' >"$R/etc/ufw/ufw.conf"
  echo '[none] integrity confidentiality' >"$R/sys/kernel/security/lockdown"
  echo 1 >"$R/sys/bus/usb/devices/usb1/authorized_default"
  LITHE_SEC_TEST_ROOT=$R bash "$T/lithe-security" install "$n" >"$T/sec$n.log" 2>&1 || no "lithe-security install $n"
  if cp "$R/etc/lithe/iris-policy.json" "$T/policies/$n.json"; then ok; else no "no policy for level $n"; fi
  check "level $n: the iris part is in force" grep -qE '"id": "iris", "state": "ok"' "$R/var/lib/lithe/security-status.json"
done
# the user's own permissions, written by the real helper, then every level applied over them
R=$T/root2
own=(read_files=allow write_files=ask run_commands=allow network_access=allow ui_toggles=allow system_settings=ask voice_wake=block model_downloads=allow)
LITHE_SEC_TEST_ROOT=$R bash "$T/lithe-security" iris-custom custom "${own[@]}" >"$T/own.log" 2>&1 || no "lithe-security iris-custom"
cp "$R/etc/lithe/iris-custom-policy.json" "$T/own.before" || no "no custom policy written"
for n in 5 0 4 5; do
  LITHE_SEC_TEST_ROOT=$R bash "$T/lithe-security" install "$n" >>"$T/own.log" 2>&1 || no "install $n over custom permissions"
done
check "level changes leave the custom permissions alone" cmp "$T/own.before" "$R/etc/lithe/iris-custom-policy.json"
cp "$R/etc/lithe/iris-custom-policy.json" "$T/policies/custom.json" || no "custom policy lost"

echo "== the service"
node -e "import('./scripts/settings-panels.mjs').then(m => process.stdout.write('--define:__PANELS__=' + JSON.stringify(m.settingsPanels())))" >"$T/panels.arg" || exit 1
if npx esbuild scripts/iris-tests/main.ts --bundle --platform=node --format=cjs --target=node22 --log-level=warning \
  "$(cat "$T/panels.arg")" --outfile="$T/tests.cjs" &&
  # (a test that fails with a model server open would keep node running for ever: a time limit ends it;
  # IRIS_ONLY="words in a test name" runs only those)
  IRIS_REPO="$DEV" IRIS_POLICIES="$T/policies" timeout 900 node --test-force-exit --test-reporter=spec ${IRIS_ONLY:+--test-name-pattern="$IRIS_ONLY"} "$T/tests.cjs" >"$T/tests.log" 2>&1; then
  ok
else
  no "service tests (above and below)"
fi
# the failures and the summary; the whole list with IRIS_VERBOSE=1
if [[ ${IRIS_VERBOSE:-0} == 1 ]]; then cat "$T/tests.log"; else
  grep -E '# routing|# over 1 ms|✖|^ℹ (tests|suites|pass|fail|cancelled|skipped)' "$T/tests.log"
  if grep -q '✖' "$T/tests.log"; then sed -n '/failing tests:/,$p' "$T/tests.log" | head -80; fi
fi

echo "== the installer's Iris plan (--dry-run)"
sha=$(printf 'x' | sha256sum | cut -d' ' -f1)
plan() { # FILE EDITION IRIS PULSE MODEL URL LEVEL
  {
    echo DISK=/dev/sda
    echo FIRMWARE=bios
    echo USERNAME=ana
    echo HOSTNAME=pc
    echo "PASSWORD_B64=$(printf secret | base64)"
    echo "EDITION=$2"
    echo "IRIS=$3"
    echo "IRIS_PULSE=$4"
    echo "IRIS_MODEL=$5"
    echo IRIS_MODEL_FILE=model.gguf
    echo "IRIS_MODEL_URL=$6"
    echo IRIS_MODEL_SIZE=100
    echo "IRIS_MODEL_SHA256=$sha"
    echo IRIS_RUNTIME_VERSION=b12833
    echo IRIS_RUNTIME_URL=https://github.com/ggml-org/llama.cpp/releases/download/b12833/x.tar.gz
    echo IRIS_RUNTIME_SIZE=100
    echo "IRIS_RUNTIME_SHA256=$sha"
    echo "SECURITY_LEVEL=$7"
  } >"$1"
}
dry() { bash "$T/lithe-install" --dry-run "$T/plan" >"$T/dry.log" 2>&1; }
good=https://huggingface.co/Qwen/x/resolve/abc/model.gguf
plan "$T/plan" pro 1 1 iris-5b "$good" 2
check "dry run" dry
check "dry: downloads the chosen tier" has "$T/dry.log" 'download iris-5b (model.gguf'
plan "$T/plan" light 1 1 iris-5b "$good" 2
dry
check "dry: Light downloads nothing" has "$T/dry.log" 'Iris Pulse 1, no model to download'
check "dry: Light has no Iris AI" has "$T/dry.log" 'Iris 0'
plan "$T/plan" home 0 0 iris-5b "$good" 2
dry
check "dry: not chosen, nothing" has "$T/dry.log" 'Iris Pulse 0, no model to download'
printf 'apt steam-installer\napt gamemode\nsysctl vm.max_map_count=2147483642\nsysctl evil=$(reboot)\n' >"$T/pk.list"
plan "$T/plan" gaming 0 1 '' "$good" 2
{ echo "PACKAGES_FILE=$T/pk.list"; echo INSTALL_EMPTY=1; } >>"$T/plan"
dry
check "dry: install empty is in the plan" has "$T/dry.log" 'install empty 1'
plan "$T/plan" gaming 0 1 '' "$good" 2
echo INSTALL_EMPTY=banana >>"$T/plan"
dry
check "dry: a bad install-empty value means no" has "$T/dry.log" 'install empty 0'
for evil in 'http://huggingface.co/a.gguf' 'https://evil.example/a.gguf' 'https://huggingface.co.evil.example/a' 'file:///etc/shadow' 'https://huggingface.co/a;reboot'; do
  plan "$T/plan" pro 1 1 iris-5b "$evil" 2
  dry
  check "dry: refuses $evil" has "$T/dry.log" 'no model to download'
done
plan "$T/plan" pro 1 1 'iris-9b' "$good" 2
dry
check "dry: refuses an unknown tier" has "$T/dry.log" 'no model to download'

echo "== the installer's download (its own functions, against a local server)"
sed -n '/^# >>> iris-fetch/,/^# <<< iris-fetch/p' "$T/lithe-install" >"$T/fetch.sh"
check "the functions were found" has "$T/fetch.sh" 'iris_install()'
check "real installs are https only" has "$T/fetch.sh" "IRIS_PROTO='=https'"
mkdir -p "$T/www" "$T/rt/llama-b12833"
head -c 600000 /dev/urandom >"$T/www/model.gguf"
printf '#!/bin/sh\n' >"$T/rt/llama-b12833/llama-server"
chmod 755 "$T/rt/llama-b12833/llama-server"
tar -czf "$T/www/rt.tar.gz" -C "$T/rt" llama-b12833
node scripts/iris-tests/file-server.mjs "$T/www" "$T/port" >"$T/server.log" 2>&1 &
server_pid=$!
for _ in $(seq 50); do [[ -s $T/port ]] && break; sleep 0.1; done
U=http://127.0.0.1:$(cat "$T/port")
size() { stat -c %s "$1"; }
sum() { sha256sum "$1" | cut -d' ' -f1; }
# run like the installer does: -Eeuo pipefail, with its ERR trap, and called from an "if"
install_iris() { # ROOT MODEL_URL MODEL_SHA
  bash -c '
    set -Eeuo pipefail
    trap "echo TRAP \$BASH_COMMAND; exit 9" ERR
    log() { echo "$*"; }
    source "$1"
    IRIS_PROTO="=https,http"
    IRIS_MODEL=iris-1b IRIS_MODEL_FILE=model.gguf IRIS_MODEL_URL=$3 IRIS_MODEL_SHA256=$4 IRIS_MODEL_SIZE=$5
    IRIS_RUNTIME_VERSION=b12833 IRIS_RUNTIME_URL=$6 IRIS_RUNTIME_SIZE=$7 IRIS_RUNTIME_SHA256=$8
    if iris_install "$2"; then echo INSTALLED; else echo NOT-INSTALLED; fi
    echo CONTINUES
  ' _ "$T/fetch.sh" "$1" "$2" "$3" "$(size "$T/www/model.gguf")" "$U/rt.tar.gz" "$(size "$T/www/rt.tar.gz")" "$(sum "$T/www/rt.tar.gz")"
}
install_iris "$T/inst1" "$U/model.gguf" "$(sum "$T/www/model.gguf")" >"$T/i1.log" 2>&1
check "installs" has "$T/i1.log" INSTALLED
check "model verified in place" cmp "$T/www/model.gguf" "$T/inst1/models/model.gguf"
check "runtime unpacked" test -x "$T/inst1/runtime/llama-b12833/llama-server"
check "archive removed" test ! -e "$T/inst1/runtime/llama-b12833.tar.gz"
check "manifest is JSON with the tier" python3 -c "import json; m=json.load(open('$T/inst1/manifest.json'))['models'][0]; assert m['tier']=='iris-1b' and m['size']==600000"
check "progress lines" grep -q '^@@IRIS ' "$T/i1.log"
install_iris "$T/inst2" "$U/cut/model.gguf" "$(sum "$T/www/model.gguf")" >"$T/i2.log" 2>&1
check "a dropped connection is resumed" cmp "$T/www/model.gguf" "$T/inst2/models/model.gguf"
check "…from where it stopped" grep -qE '^/cut/model.gguf from 300000' "$T/server.log"
install_iris "$T/inst3" "$U/model.gguf" "$(printf '0%.0s' {1..64})" >"$T/i3.log" 2>&1
check "a wrong checksum is refused" has "$T/i3.log" NOT-INSTALLED
check "…and the install goes on" has "$T/i3.log" CONTINUES
check "…without the ERR trap" hasnt "$T/i3.log" TRAP
check "…leaving no model" test ! -e "$T/inst3/models/model.gguf"
check "…and no manifest" test ! -e "$T/inst3/manifest.json"
install_iris "$T/inst4" "$U/missing.gguf" "$(sum "$T/www/model.gguf")" >"$T/i4.log" 2>&1
check "a server error doesn't stop the install" has "$T/i4.log" CONTINUES
check "…without the ERR trap" hasnt "$T/i4.log" TRAP

echo
echo "$pass checks passed, $bad failed"
((bad == 0))
