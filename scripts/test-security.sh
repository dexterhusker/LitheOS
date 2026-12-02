#!/bin/bash
# Security Levels (CLAUDE.md): runs the real lithe-security in its test mode (no root, nothing
# outside a temp folder) for every level, and checks what it writes and the commands it would
# run. In WSL:  bash /mnt/f/LitheOS/scripts/test-security.sh
SRC=$(cd "$(dirname "$0")/.." && pwd)/distro/live-build/config/includes.chroot/usr/local/sbin
H=$SRC/lithe-security
T=$(mktemp -d /tmp/sec-test.XXXXXX)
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
hasnt() { ! grep -qF -- "$2" "$1" 2>/dev/null; }

bash -n "$H" && echo "syntax lithe-security ok" || no syntax
bash -n "$SRC/lithe-admin" && echo "syntax lithe-admin ok" || no syntax-admin
bash -n "$SRC/lithe-install" && echo "syntax lithe-install ok" || no syntax-install

newroot() {
  R=$T/$1
  mkdir -p "$R/usr/local/sbin" "$R/etc/apparmor.d" "$R/etc/ufw" "$R/proc" "$R/tmp" "$R/var/tmp" "$R/home/ana" \
    "$R/sys/bus/usb/devices/usb1" "$R/sys/kernel/security" "$R/run" "$R/usr" "$R/boot"
  cp "$SRC/lithe-admin" "$R/usr/local/sbin/lithe-admin"
  cp "$H" "$R/usr/local/sbin/lithe-security"
  chmod 755 "$R"/usr/local/sbin/*
  echo 'ana:x:1000:1000::/home/ana:/bin/bash' >"$R/etc/passwd"
  echo 'ENABLED=no' >"$R/etc/ufw/ufw.conf"
  echo '[none] integrity confidentiality' >"$R/sys/kernel/security/lockdown"
  echo 1 >"$R/sys/bus/usb/devices/usb1/authorized_default"
  printf 'abi <abi/4.0>,\nprofile firefox /usr/lib/firefox{,-esr}/firefox{,-esr} flags=(unconfined) {\n}\n' >"$R/etc/apparmor.d/firefox"
  printf 'profile chromium /usr/bin/chromium flags=(unconfined) {\n}\n' >"$R/etc/apparmor.d/chromium"
  printf 'profile lsb_release /usr/bin/lsb_release {\n}\n' >"$R/etc/apparmor.d/lsb_release"
}
sec() { LITHE_SEC_TEST_ROOT=$R bash "$H" "$@"; }
cmds() { cat "$R/commands.log" 2>/dev/null; }

echo "== install (chroot) for every level: nothing may touch the running system"
for n in 0 1 2 3 4 5; do
  newroot "install$n"
  sec install $n >"$R/out" 2>&1 || no "install $n exit"
  check "install $n level file" test "$(cat "$R/var/lib/lithe/security-level")" = "$n"
  check "install $n json" python3 -c "import json,sys; json.load(open('$R/var/lib/lithe/security-status.json'))"
  if grep -E '^(mount|modprobe|udevadm|sysctl|nmcli|augenrules)|^systemctl (start|stop|restart|try-restart|daemon-reload)|^ufw (--force (reset|enable)|disable)' "$R/commands.log"; then
    no "install $n ran a live command (above)"
  else ok; fi
  check "install $n usb untouched" test "$(cat "$R/sys/bus/usb/devices/usb1/authorized_default")" = 1
  check "install $n lockdown untouched" has "$R/sys/kernel/security/lockdown" '[none]'
  if grep -q ' failed' "$R/out"; then
    no "install $n has failed parts: $(grep ' failed' "$R/out")"
  else ok; fi
  check "install $n boot unit" test -f "$R/etc/systemd/system/lithe-security.service"
  if ((n >= 3 || n == 0)); then
    check "install $n sudoers" test -f "$R/etc/sudoers.d/zz-lithe-security"
    check "install $n sudoers mode" test "$(stat -c %a "$R/etc/sudoers.d/zz-lithe-security")" = 440
  else
    check "install $n no sudoers" test ! -e "$R/etc/sudoers.d/zz-lithe-security"
  fi
  if ((n == 0)); then check "fw off" has "$R/etc/ufw/ufw.conf" ENABLED=no; else check "fw on $n" has "$R/etc/ufw/ufw.conf" ENABLED=yes; fi
  # the unconfined placeholders must never be touched
  check "install $n chromium stub left alone" test ! -e "$R/etc/apparmor.d/force-complain/chromium"
done

echo "== the level matrix"
R=$T/install0
check "L0 ptrace" has "$R/etc/sysctl.d/99-lithe-security.conf" 'ptrace_scope = 0'
check "L0 firefox complain" test -L "$R/etc/apparmor.d/force-complain/lithe-firefox"
check "L0 standard complain" test -L "$R/etc/apparmor.d/force-complain/lsb_release"
R=$T/install1
check "L1 ptrace" has "$R/etc/sysctl.d/99-lithe-security.conf" 'ptrace_scope = 1'
check "L1 steam" has "$R/commands.log" 'ufw allow from 192.168.0.0/16 to any port 27031:27036 proto udp'
check "L1 firefox enforce" test ! -e "$R/etc/apparmor.d/force-complain/lithe-firefox"
check "L1 standard complain" test -L "$R/etc/apparmor.d/force-complain/lsb_release"
check "L1 no auto-updates file" test ! -e "$R/etc/apt/apt.conf.d/53lithe-security-updates"
R=$T/install2
check "L2 dmesg" has "$R/etc/sysctl.d/99-lithe-security.conf" 'dmesg_restrict = 1'
check "L2 kptr" has "$R/etc/sysctl.d/99-lithe-security.conf" 'kptr_restrict = 1'
check "L2 deny in" has "$R/commands.log" 'ufw default deny incoming'
check "L2 no LAN" hasnt "$R/commands.log" 'ufw allow from'
check "L2 updates" has "$R/etc/apt/apt.conf.d/53lithe-security-updates" '${distro_codename}-security,label=Debian-Security'
check "L2 standard enforce" test ! -e "$R/etc/apparmor.d/force-complain/lsb_release"
check "L2 no grub lockdown" test ! -e "$R/etc/default/grub.d/zz-lithe-security.cfg"
R=$T/install3
check "L3 sudo keeps helpers" has "$R/etc/sudoers.d/zz-lithe-security" '/usr/local/sbin/lithe-security, /usr/local/sbin/lithe-admin'
check "L3 polkit" test -f "$R/etc/polkit-1/rules.d/10-lithe-security.rules"
check "L3 hidepid drop-in" test -f "$R/etc/systemd/system/systemd-logind.service.d/lithe-hidepid.conf"
check "L3 vault deny" has "$R/etc/apparmor.d/lithe-firefox" '.password-store'
R=$T/install4
check "L4 timestamp" has "$R/etc/sudoers.d/zz-lithe-security" 'timestamp_timeout=0'
check "L4 grub" has "$R/etc/default/grub.d/zz-lithe-security.cfg" 'lockdown=integrity'
check "L4 mac" has "$R/etc/NetworkManager/conf.d/99-lithe-security.conf" 'cloned-mac-address=random'
check "L4 dns" has "$R/etc/systemd/resolved.conf.d/zz-lithe-security.conf" 'DNSOverTLS=yes'
check "L4 audit" test -f "$R/etc/audit/rules.d/60-lithe.rules"
check "L3 iris may download models" has "$T/install3/etc/lithe/iris-policy.json" '"allowNetworkAccess": true'
check "L3 iris wake allowed" has "$T/install3/etc/lithe/iris-policy.json" '"allowVoiceWake": true'
check "L4 iris stays offline" has "$R/etc/lithe/iris-policy.json" '"allowNetworkAccess": false'
check "L4 iris cannot listen" has "$R/etc/lithe/iris-policy.json" '"allowVoiceWake": false'
check "L4 usbguard not enabled before first start" hasnt "$R/commands.log" 'systemctl enable usbguard'
R=$T/install5
check "L5 ptrace" has "$R/etc/sysctl.d/99-lithe-security.conf" 'ptrace_scope = 3'
check "L5 grub" has "$R/etc/default/grub.d/zz-lithe-security.cfg" 'lockdown=confidentiality'
check "L5 modules" has "$R/etc/modprobe.d/99-lithe-lockdown.conf" 'install uvcvideo /bin/false'
check "L5 deny out" has "$R/commands.log" 'ufw default deny outgoing'
check "L5 sudo only security" hasnt "$R/etc/sudoers.d/zz-lithe-security" lithe-admin
check "L5 iris off" has "$R/etc/lithe/iris-policy.json" '"enabled": false'
check "L5 iris cannot listen" has "$R/etc/lithe/iris-policy.json" '"allowVoiceWake": false'

echo "== Iris's own permissions (iris-custom): level changes never touch them"
level5_root=$R
newroot ownrules
sec install 2 >"$R/out" 2>&1 || no "install 2"
own=(read_files=allow write_files=ask run_commands=block network_access=allow ui_toggles=allow system_settings=ask voice_wake=ask model_downloads=ask)
file=$R/etc/lithe/iris-custom-policy.json
check "no custom file until asked for" test ! -e "$file"
check "iris-custom" sec iris-custom custom "${own[@]}"
check "custom JSON" python3 -c "import json; j=json.load(open('$file')); assert j['followSecurityLevel'] is False and len(j['capabilities'])==8 and j['capabilities']['run_commands']=='block'"
check "custom file mode" test "$(stat -c %a "$file")" = 644
check "level part says custom rules" grep -qE '"id": "iris", "state": "ok", "why": "custom"' "$R/var/lib/lithe/security-status.json"
cp "$file" "$R/own.before"
for n in 3 4 0 5; do
  sec apply $n >"$R/out" 2>&1 || no "apply $n with own Iris rules"
  check "apply $n leaves the custom permissions" cmp "$R/own.before" "$file"
done
check "level policy still written at 5" has "$R/etc/lithe/iris-policy.json" '"enabled": false'
check "works at level 5 too" sec iris-custom custom "${own[@]/run_commands=block/run_commands=ask}"
check "changed" has "$file" '"run_commands": "ask"'
cp "$file" "$R/own.before"
refused() { ! sec iris-custom "$@" >/dev/null 2>&1; }
check "refuses a bad mode" refused maybe "${own[@]}"
check "refuses a missing permission" refused custom "${own[@]:1}"
check "refuses an unknown permission" refused custom "${own[@]}" root_access=allow
check "refuses a bad value" refused custom "${own[@]/read_files=allow/read_files=yes}"
check "refuses injected text" refused custom "${own[@]/read_files=allow/read_files=allow\",\"x\":\"}"
check "a refused change leaves the file" cmp "$R/own.before" "$file"
check "follow again" sec iris-custom follow "${own[@]}"
check "follow keeps the choices" python3 -c "import json; j=json.load(open('$file')); assert j['followSecurityLevel'] is True and j['capabilities']['voice_wake']=='ask'"
R=$level5_root

echo "== first start after installing at level 5"
: >"$R/commands.log"
sec boot >"$R/out" 2>&1 || no "boot 5"
check "boot applies firewall" has "$R/commands.log" 'ufw --force enable'
check "boot usb blocked" test "$(cat "$R/sys/bus/usb/devices/usb1/authorized_default")" = 0
check "boot hidepid" has "$R/commands.log" 'hidepid=2'
check "boot usr ro" has "$R/commands.log" "mount -o remount,bind,ro $R/usr"
check "boot noexec tmp" has "$R/commands.log" "mount -o remount,bind,noexec,nosuid,nodev $R/tmp"
check "boot noexec downloads" has "$R/commands.log" "noexec,nosuid,nodev $R/home/ana/Downloads"
check "boot lockdown" has "$R/sys/kernel/security/lockdown" confidentiality
check "boot no reboot pending" has "$R/var/lib/lithe/security-status.json" '"rebootRequired": false'

echo "== leaving level 5 waits for a restart"
echo 'none integrity [confidentiality]' >"$R/sys/kernel/security/lockdown"
: >"$R/commands.log"
sec apply 2 >"$R/out" 2>&1 || no "apply 2 from 5"
check "pending reported" has "$R/out" '@@PENDING 2'
check "active still 5" has "$R/var/lib/lithe/security-status.json" '"level": 5'
check "pending 2" has "$R/var/lib/lithe/security-status.json" '"pending": 2'
check "target saved" test "$(cat "$R/var/lib/lithe/security-level")" = 2
check "sudo still locked" test -f "$R/etc/sudoers.d/zz-lithe-security"
check "modules still locked" test -f "$R/etc/modprobe.d/99-lithe-lockdown.conf"
check "usb still blocked" test "$(cat "$R/sys/bus/usb/devices/usb1/authorized_default")" = 0
check "firewall not touched" hasnt "$R/commands.log" 'ufw '
check "next boot's grub" test ! -e "$R/etc/default/grub.d/zz-lithe-security.cfg"
check "next boot's sysctl" has "$R/etc/sysctl.d/99-lithe-security.conf" 'ptrace_scope = 1'
check "boot without a restart refused" bash -c "! LITHE_SEC_TEST_SAME_BOOT=1 LITHE_SEC_TEST_ROOT=$R bash $H boot"
check "refused boot changed nothing" test -f "$R/etc/sudoers.d/zz-lithe-security"
check "still 5 after refused boot" has "$R/var/lib/lithe/security-status.json" '"level": 5'
echo '[none] integrity confidentiality' >"$R/sys/kernel/security/lockdown"
: >"$R/commands.log"
sec boot >"$R/out" 2>&1 || no "boot to 2"
check "now 2" has "$R/var/lib/lithe/security-status.json" '"level": 2'
check "pending cleared" has "$R/var/lib/lithe/security-status.json" '"pending": null'
check "sudo restored" test ! -e "$R/etc/sudoers.d/zz-lithe-security"
check "modules restored" test ! -e "$R/etc/modprobe.d/99-lithe-lockdown.conf"
check "usb restored" test "$(cat "$R/sys/bus/usb/devices/usb1/authorized_default")" = 1
check "fw reapplied" has "$R/commands.log" 'ufw default allow outgoing'
check "dns undone" test ! -e "$R/etc/systemd/resolved.conf.d/zz-lithe-security.conf"

echo "== an ordinary start keeps the user's firewall rules"
: >"$R/commands.log"
sec boot >"$R/out" 2>&1
check "no reset on ordinary boot" hasnt "$R/commands.log" 'ufw '

echo "== live changes from Settings, unlock, extras"
newroot live
sec apply 3 >"$R/out" 2>&1 || no "apply 3"
check "apply 3 ro" has "$R/commands.log" "mount -o remount,bind,ro $R/usr"
check "apply 3 proc waits" has "$R/out" '@@PART proc reboot'
check "apply 3 reboot flag" has "$R/var/lib/lithe/security-status.json" '"rebootRequired": true'
sec unlock 15 >"$R/out" 2>&1 || no unlock
check "unlock drops sudoers" test ! -e "$R/etc/sudoers.d/zz-lithe-security"
check "unlock rw" has "$R/commands.log" "mount -o remount,bind,rw $R/usr"
check "unlock timer" has "$R/commands.log" 'systemd-run --unit=lithe-security-relock --on-active=15min'
sec relock >"$R/out" 2>&1 || no relock
check "relock sudoers" test -f "$R/etc/sudoers.d/zz-lithe-security"
: >"$R/commands.log"
sec apt-pre
check "apt-pre rw" has "$R/commands.log" "remount,bind,rw $R/usr"
sec apt-post
check "apt-post ro" has "$R/commands.log" "remount,bind,ro $R/usr"
sec camera off >/dev/null 2>&1 || no "camera off"
check "camera blocked" has "$R/etc/modprobe.d/99-lithe-lockdown.conf" uvcvideo
sec camera on >/dev/null 2>&1 || no "camera on"
check "camera back" test ! -e "$R/etc/modprobe.d/99-lithe-lockdown.conf"
sec usb-guard on >"$R/out" 2>&1 || no "usb-guard on"
check "guard policy" has "$R/etc/usbguard/rules.conf" 'allow id'
check "guard present allow" has "$R/etc/usbguard/usbguard-daemon.conf" 'PresentDevicePolicy=allow'
sec usb always 12 >/dev/null 2>&1 || no "usb always"
check "usb always cmd" has "$R/commands.log" 'usbguard allow-device -p 12'
sec usb-guard off >/dev/null 2>&1 || no "usb-guard off"
sec allow-out add '1.2.3.4 443/tcp' >/dev/null 2>&1 || no "allow add"
check "allow stored" has "$R/var/lib/lithe/security-status.json" '"1.2.3.4 443/tcp"'
sec allow-out del '1.2.3.4 443/tcp' >/dev/null 2>&1 || no "allow del"
check "allow gone" hasnt "$R/var/lib/lithe/security-status.json" '1.2.3.4'
sec apply 5 >/dev/null 2>&1
check "camera refused at 5" bash -c "! LITHE_SEC_TEST_ROOT=$R bash $H camera on"
check "unlock refused at 5" bash -c "! LITHE_SEC_TEST_ROOT=$R bash $H unlock 10"

echo "== bad input"
for a in 'apply 6' 'apply -1' 'apply' 'install x' 'unlock 0' 'unlock 999' 'usb once x' 'nonsense'; do
  check "refuses $a" bash -c "! LITHE_SEC_TEST_ROOT=$R bash $H $a"
done
check "refuses injection" bash -c "! LITHE_SEC_TEST_ROOT=$R bash $H allow-out add '1.2.3.4; reboot'"

echo "== level 0: sudo without a password, gone the moment another level is asked for"
NP='%sudo ALL=(ALL:ALL) NOPASSWD: ALL'
newroot zero
F=$R/etc/sudoers.d/zz-lithe-security
sec apply 0 >"$R/out" 2>&1 || no "apply 0"
check "L0 nopasswd" has "$F" "$NP"
check "L0 sudoers mode" test "$(stat -c %a "$F")" = 440
check "L0 sudoers valid" /usr/sbin/visudo -cf "$F"
check "L0 reported" has "$R/out" '@@PART sudo ok nopasswd'
for n in 1 2; do
  sec apply 0 >/dev/null 2>&1
  sec apply $n >"$R/out" 2>&1 || no "0 to $n"
  check "0 to $n: no sudoers file" test ! -e "$F"
  check "0 to $n: full sudo with password" has "$R/out" '@@PART sudo ok full'
done
for n in 3 4 5; do
  sec apply 0 >/dev/null 2>&1
  sec apply $n >/dev/null 2>&1 || no "0 to $n"
  check "0 to $n: no NOPASSWD" hasnt "$F" NOPASSWD
  check "0 to $n: restricted" has "$F" '!ALL'
  sec apply 2 >/dev/null 2>&1
  sec boot >/dev/null 2>&1
done
# even without the tools a restriction needs, level 0's rule must not outlive it
sec apply 0 >/dev/null 2>&1
sed -i '/^  timezone)/d' "$R/usr/local/sbin/lithe-admin"
sec apply 3 >/dev/null 2>&1
check "0 to 3 with old tools: NOPASSWD still removed" hasnt "$F" NOPASSWD
sec apply 0 >/dev/null 2>&1
LITHE_SEC_TEST_MISSING=visudo sec apply 0 >"$R/out" 2>&1
check "unchecked sudoers never installed" test ! -e "$F"
# leaving level 5 for 0 waits for the restart like any other level
newroot zerofrom5
F=$R/etc/sudoers.d/zz-lithe-security
sec apply 5 >/dev/null 2>&1
sec apply 0 >/dev/null 2>&1
check "5 to 0 pending: still locked" hasnt "$F" NOPASSWD
sec boot >/dev/null 2>&1
check "5 to 0 after restart: nopasswd" has "$F" "$NP"
newroot zerolive
mkdir -p "$R/run/live/medium"
sec apply 0 >/dev/null 2>&1
check "live USB: sudoers left alone" test ! -e "$R/etc/sudoers.d/zz-lithe-security"

echo "== level 5: domain names in the allowlist"
newroot names
J=$R/var/lib/lithe/security-status.json
N=$R/var/lib/lithe/security.d/allow-names
printf 'github.com 140.82.121.3\ngithub.com 2606:50c0:8000::64\ncafe.be 198.51.100.7\nbad.example 127.0.0.1\nbad.example ::1\nbad.example 0.0.0.0\nbad.example nonsense;reboot\n' >"$R/dns"
sec apply 5 >/dev/null 2>&1 || no "apply 5"
check "no names: no DNS out" hasnt "$R/commands.log" 'port 853'
check "no names: no timer" test ! -e "$R/etc/systemd/system/lithe-security-resolve.timer"
: >"$R/commands.log"
sec allow-out add 'GitHub.com 443/tcp' >"$R/out" 2>&1 || no "add name: $(cat "$R/out")"
check "A record allowed" has "$R/commands.log" 'ufw allow out to 140.82.121.3 port 443 proto tcp'
check "AAAA record allowed" has "$R/commands.log" 'ufw allow out to 2606:50c0:8000::64 port 443 proto tcp'
check "DNS only to the level's servers" has "$R/commands.log" 'ufw allow out to 9.9.9.9 port 853 proto tcp'
check "no plain DNS" hasnt "$R/commands.log" 'port 53 '
check "DNS rule before address rules" test "$(grep -n 'port 853' "$R/commands.log" | head -1 | cut -d: -f1)" -lt "$(grep -n '140.82.121.3' "$R/commands.log" | head -1 | cut -d: -f1)"
check "stored lowercase" has "$R/etc/lithe/security/allow-out" 'github.com 443/tcp'
check "addresses in status" python3 -c "import json; s=json.load(open('$J')); assert sorted(s['allowResolved']['github.com 443/tcp'])==['140.82.121.3','2606:50c0:8000::64']"
check "names part ok" has "$J" '"id": "allowlist", "state": "ok"'
check "timer on" test -f "$R/etc/systemd/system/lithe-security-resolve.timer"
check "dispatcher executable" test -x "$R/etc/NetworkManager/dispatcher.d/90-lithe-security"
check "dispatcher syntax" sh -n "$R/etc/NetworkManager/dispatcher.d/90-lithe-security"
: >"$R/commands.log"
sec allow-out add cafe.be >/dev/null 2>&1 || no "add cafe.be"
check "a hex-looking name is looked up, any port" has "$R/commands.log" 'ufw allow out to 198.51.100.7'
check "name never given to ufw" hasnt "$R/commands.log" 'cafe.be'

echo "== refresh"
: >"$R/commands.log"
cp "$J" "$R/before.json"
sec refresh-allow >/dev/null 2>&1 || no refresh
check "unchanged: no ufw calls" hasnt "$R/commands.log" 'ufw '
check "unchanged: status not rewritten" cmp -s "$J" "$R/before.json"
sed -i 's/140.82.121.3/140.82.121.4/' "$R/dns"
sec refresh-allow >/dev/null 2>&1
check "new address allowed" has "$R/commands.log" 'ufw allow out to 140.82.121.4 port 443'
check "old address removed" has "$R/commands.log" 'ufw --force delete allow out to 140.82.121.3 port 443'
check "status updated" has "$J" '140.82.121.4'
: >"$R/commands.log"
cp "$R/dns" "$R/dns.keep"
: >"$R/dns"
sec refresh-allow >/dev/null 2>&1
check "failed look-up keeps addresses" hasnt "$R/commands.log" 'delete'
check "kept in the record" has "$N" '140.82.121.4'
cp "$R/dns.keep" "$R/dns"

echo "== names that lead nowhere, and bad input"
check "unknown name refused" bash -c "! LITHE_SEC_TEST_ROOT=$R bash $H allow-out add nowhere.invalid"
check "unknown name not kept" hasnt "$R/etc/lithe/security/allow-out" 'nowhere.invalid'
check "loopback answers refused" bash -c "! LITHE_SEC_TEST_ROOT=$R bash $H allow-out add bad.example"
check "no loopback rule" hasnt "$N" '127.0.0.1'
for bad_spec in 'https://github.com' '*.github.com' 'github.com/path' 'localhost' '-x.com' 'a;b.com' 'github.com 443' '$(reboot).com'; do
  check "refuses '$bad_spec'" bash -c '! LITHE_SEC_TEST_ROOT="$1" bash "$2" allow-out add "$3"' _ "$R" "$H" "$bad_spec"
done

echo "== names and your own addresses sharing rules"
sec allow-out add '198.51.100.7' >/dev/null 2>&1 || no "add shared ip"
: >"$R/commands.log"
sec allow-out del cafe.be >/dev/null 2>&1 || no "del cafe.be"
check "your address survives the name" hasnt "$R/commands.log" 'delete allow out to 198.51.100.7'
sec allow-out add cafe.be >/dev/null 2>&1
: >"$R/commands.log"
sec allow-out del '198.51.100.7' >/dev/null 2>&1
check "name keeps the rule after your address goes" test "$(grep -n 'out to 198.51.100.7' "$R/commands.log" | tail -1 | grep -c delete)" = 0
sec allow-out add '9.9.9.9 853/tcp' >/dev/null 2>&1
: >"$R/commands.log"
sec allow-out del '9.9.9.9 853/tcp' >/dev/null 2>&1
check "DNS rule restored while names need it" test "$(grep 'out to 9.9.9.9 port 853' "$R/commands.log" | tail -1 | grep -c delete)" = 0

echo "== reapply, restart, removal, lowering"
: >"$R/commands.log"
sec apply 5 >/dev/null 2>&1
check "reapply: rules made again" has "$R/commands.log" 'ufw allow out to 140.82.121.4 port 443'
: >"$R/commands.log"
sec boot >"$R/out" 2>&1
check "start: no look-up, waits for the network" has "$R/out" '@@PART allowlist unavailable waiting-network'
check "start: rules kept" hasnt "$R/commands.log" 'ufw '
sec refresh-allow >/dev/null 2>&1
check "network up: ok again" has "$J" '"id": "allowlist", "state": "ok"'
: >"$R/commands.log"
sec allow-out del 'github.com 443/tcp' >/dev/null 2>&1
sec allow-out del cafe.be >/dev/null 2>&1
check "last name gone: DNS closed" has "$R/commands.log" 'ufw --force delete allow out to 9.9.9.9 port 853'
check "last name gone: addresses closed" has "$R/commands.log" 'ufw --force delete allow out to 140.82.121.4 port 443'
check "last name gone: timer off" test ! -e "$R/etc/systemd/system/lithe-security-resolve.timer"
sec allow-out add 'github.com 443/tcp' >/dev/null 2>&1
sec apply 2 >/dev/null 2>&1
check "pending 2: names still refreshed" test -f "$R/etc/systemd/system/lithe-security-resolve.timer"
sec boot >/dev/null 2>&1
check "level 2: timer gone" test ! -e "$R/etc/systemd/system/lithe-security-resolve.timer"
check "level 2: dispatcher gone" test ! -e "$R/etc/NetworkManager/dispatcher.d/90-lithe-security"
check "level 2: no name rules left" test ! -e "$N"
: >"$R/commands.log"
sec refresh-allow >/dev/null 2>&1
check "refresh does nothing below 5" hasnt "$R/commands.log" 'ufw '
check "list kept for next time" has "$R/etc/lithe/security/allow-out" 'github.com 443/tcp'
newroot noresolved
LITHE_SEC_TEST_MISSING=systemd-resolved sec apply 5 >/dev/null 2>&1
check "without encrypted DNS a name is refused" bash -c "! LITHE_SEC_TEST_MISSING=systemd-resolved LITHE_SEC_TEST_ROOT=$R bash $H allow-out add github.com"
check "and DNS stays closed" hasnt "$R/commands.log" 'port 853'

echo "== safety nets"
newroot nousb
LITHE_SEC_TEST_NO_USB=1 sec apply 4 >"$R/out" 2>&1
check "empty policy: usbguard not started" has "$R/out" '@@PART usb failed no-policy'
check "empty policy: no start cmd" hasnt "$R/commands.log" 'systemctl start usbguard'
newroot oldtools
sed -i '/^  timezone)/d' "$R/usr/local/sbin/lithe-admin"
sec apply 3 >"$R/out" 2>&1
check "old tools: sudo not restricted" test ! -e "$R/etc/sudoers.d/zz-lithe-security"
check "old tools reported" has "$R/out" '@@PART sudo unavailable old-tools'
newroot missing
LITHE_SEC_TEST_MISSING='ufw apparmor_parser usbguard auditctl unattended-upgrade systemd-resolved' sec apply 4 >"$R/out" 2>&1 || no "missing exit"
for p in firewall apparmor usb audit updates dns; do check "missing $p reported" has "$R/out" "@@PART $p unavailable"; done
newroot livemedium
mkdir -p "$R/run/live/medium"
sec apply 5 >"$R/out" 2>&1
check "live USB keeps sudo" test ! -e "$R/etc/sudoers.d/zz-lithe-security"
check "live USB core off" has "$R/out" '@@PART core off live'

echo
echo "passed $pass, failed $bad  (files in $T)"
((bad == 0))
