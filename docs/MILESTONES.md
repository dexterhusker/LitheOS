# LitheOS — milestones M2 to M4

What "done" means for each. Build them in order; finish each with the checks in CLAUDE.md §6
and a short VM checklist for Dexter. Quality bar: it should feel like macOS — calm, fast,
consistent — not like a web page.

---

## M2 — Real apps, launcher, top bar menus, popups

### Services (system/services/)
- **x11client** — one shared node-x11 connection (move the connection code out of
  windowGuard.ts), atom cache, helpers for properties and EWMH client messages.
- **apps** — installed applications from `.desktop` files (`/usr/share/applications`,
  `/usr/local/share/applications`, `~/.local/share/applications`, flatpak exports). Follow the
  freedesktop spec: localized `Name` (current language, then English), `NoDisplay`, `Hidden`,
  `OnlyShowIn`/`NotShowIn`, `TryExec`, `Terminal`, `Exec` field codes (`%f %F %u %U %i %c %k`)
  removed, icons resolved through the icon theme (hicolor + Adwaita fallbacks, png/svg, best size)
  and served to renderers safely. **Watch the folders** (fs.watch): an app installed with apt
  appears in the launcher within seconds, without restarting anything. Launch detached
  (`setsid`), never as a child that dies with LitheOS.
- **windows** — open windows from X11 events (`_NET_CLIENT_LIST`, `_NET_ACTIVE_WINDOW`,
  `_NET_WM_STATE`, titles), matched to apps by `WM_CLASS` / `StartupWMClass` / exec name.
  Actions: focus, minimise, close, toggle — via EWMH messages.
- **settings** — `~/.config/lithe/settings.json` (theme, accent, language, dock pins and
  options, keyboard, time zone, wallpaper...). One owner in main; every window receives changes
  live. Theme/language/accent changes apply to all windows instantly.
- **control** — a small local socket (`$XDG_RUNTIME_DIR/lithe.sock`) + `lithe-ctl` command so
  openbox keybinds can talk to LitheOS (e.g. Super → launcher). Add the keybinds to rc.xml.
- **network** (NetworkManager via `nmcli` or D-Bus), **audio** (PipeWire/WirePlumber via
  `wpctl`; add the packages to the ISO list), **bluetooth** (BlueZ), **power** (shutdown,
  restart, sleep via systemd/logind), **notifications** (implement the
  `org.freedesktop.Notifications` D-Bus server so other apps' notifications show up).
  Each with a fake implementation for Windows/WSL development.

### Shell
- **Dock**: pinned apps + running apps (dot under running ones), real icons. Click: launch, or
  focus; clicking the focused app minimises it. Right-click menu: Open/New window, Pin/Unpin,
  Quit. Gentle hover magnification. Optional auto-hide (setting). The strut follows the dock's
  real size and auto-hide state.
- **Launcher** (Super key or the dock's grid icon): Launchpad-style full-screen grid of all apps
  with a search field focused on open; type to filter (accent/space insensitive), Enter starts
  the first result, Esc or clicking outside closes. Right-click an app: Pin to dock, Create
  desktop shortcut.
- **Top bar**: left — LitheOS menu (About, Settings, Lock, Restart, Shut down) and the focused
  app's name; right — Wi-Fi, sound, battery (if any) icons and the clock. Each opens a popup:
  Control Centre (Wi-Fi list with connect + password field with show/hide, Bluetooth, volume,
  brightness if available, dark mode toggle), calendar (month view). Popups are their own
  windows, appear under their button, close on click outside or Esc.
- **Notifications**: toasts in the top-right corner, auto-dismiss, click to open the app.
- **Desktop**: icons from `~/Desktop` (files, folders, app shortcuts), grid with free placement
  and snapping, selection (accent colour, visible in light mode), drag & drop, right-click menu
  (Open, Rename, Move to Trash, Get Info, New Folder, Change Wallpaper).

---

## M3 — Core apps (normal windows)

- **Shared app frame** in `shared/ui/`: our own header (frameless window + drag region),
  controls on the right (minimise | full screen | close), the full-screen rules from
  CLAUDE.md §4 (cover everything; header not draggable while full screen; only the button
  exits). Standard window sizes remembered per app. Every app uses it.
- **Terminal**: real shell in a PTY (no native modules: `script -qfc` + xterm.js, resize via
  `stty`), tabs, copy/paste, themes from the tokens. `sudo`, `apt`, `nano`, `htop` must work.
- **Files**: sidebar (Home, Desktop, Documents, Downloads, Pictures, Trash, drives), grid and
  list views, breadcrumbs, open with the default app (`xdg-open`/mimeapps), copy/move/rename,
  Trash (freedesktop trash spec), search in the current folder, Get Info.
- **Settings** — modelled on the Windows 11 Settings app (sidebar of categories, pages with
  cards), in LitheOS style: System (display resolution/scale, sound, power), Network & Wi-Fi,
  Bluetooth, Personalisation (light/dark, accent, wallpaper incl. own pictures, dock size and
  position, auto-hide), Apps (installed list, default apps, uninstall via apt with a password
  prompt), Accounts (name, picture, password), Time & language (language en/es/ca, keyboard
  layouts from the system's XKB list incl. Catalan `es`+`cat` with live switching, time zone by
  searching a bundled city list — GeoNames cities15000, CC BY, loaded lazily), About (version,
  hardware, licences/credits).
- **Text editor**: plain text with tabs, save/open dialogs, line numbers.
- **About** becomes Settings → About; remove the test About window.

---

## M4 — Lock screen, first-boot setup, installer

> **Status (Dexter's call):** the installer follows Dexter's *Installer UX & Flow Architecture
> Specification* (7 stages: welcome/system check, region & input, disks & partitioning,
> edition & Iris, identity & workspace, review, installing). It is built as UI first: every
> screen exists; what doesn't work yet says "Coming later". Installing works for "erase the
> whole disk" (BIOS and UEFI, root helper `lithe-install`); the installed system signs in on
> tty1 and starts LitheOS locked (the lock screen is the login screen). Still to do: dual boot,
> manual partitions, encryption, first-boot setup. (Editions, security levels and Iris Part 1
> have their own sections below.)

- **Lock / login screen**: full-screen, above everything; user picture, name, password field
  (PAM via a small helper, never storing passwords), clock, Shut down and Restart buttons in the
  bottom-right corner. Used for locking (Super+L, top bar menu) and, on installed systems, as the
  login screen.
- **Setup assistant** (live session first boot, and "Install LitheOS" from the launcher):
  language → keyboard (full XKB list, test field, applied live) → Wi-Fi → region/time zone
  (city search) → account (name, username, password with show/hide, picture) → appearance
  (light/dark, accent) → disk. Everything in the chosen language from the first screen on —
  including the installer's progress messages.
- **Installer**: choose a disk (`lsblk`, show model, size and existing partitions/OSes clearly),
  erase-whole-disk install (dual boot is later). Works on legacy BIOS (MBR + grub-pc) and UEFI
  (GPT + ESP + grub-efi). A root helper script (`lithe-install`, run through pkexec/sudo with a
  narrow sudoers rule) partitions, formats ext4, copies the live system (unsquashfs or rsync),
  writes fstab, installs GRUB, creates the user, sets locale/keyboard (`/etc/default/keyboard`
  with variant)/time zone/hostname, removes live-only packages and the live apt source, enables
  the login screen. Progress and errors streamed to the UI; a failed install says what failed
  and leaves a log. Test it on a VirtualBox VM with an empty virtual disk, both BIOS and EFI.
- **Installed system**: boots to the LitheOS login screen; `sudo apt update` works; LitheOS
  updates itself later (out of scope now).

---

## Settings expansion — Pass 1

> **Status:** built and tested headless with fake services; real hardware and an ISO rebuild are
> pending. Spec: Dexter's *Settings app complete specification* and *Edition Lineup & Package
> Specification V4*.

- **Settings app**: 12 categories (System, Personalisation, Network, Devices, Apps, Iris,
  Gaming, Privacy & Security, Account, Time & Language, Accessibility, Backup & System), 49
  pages, search (Ctrl+K, synonyms in en/es/ca), deep links to single rows.
- **Everything applies live** to the shell: glass, corners, patterns, window buttons, fonts,
  dock, top bar, launcher, lock screen, tiling, hot corners, Alt+Tab.
- **Install keeps the choices** made while trying LitheOS: settings, wallpaper pictures, window
  sizes and Wi-Fi networks.
- **Editions** install their packages during setup (needs internet; otherwise finish later in
  Settings).
- **Pass 2**: security levels, Protected Mode, the camera/USB switches and Iris Part 1 are
  done (below); microphone/location switches are open.
- **Coming later** (shown with the pill): HDR, 10-bit colour, screen magnifier, touchpad
  gestures, per-window keyboard layout, switching users from the lock screen, integrated-only
  GPU mode, frame-rate limit, per-screen wallpaper, ink levels, quick search bar.

---

## Fixes after VM testing: administrator apps and window headers

> **Status:** tested headless (Xvfb + openbox + picom) with real Firefox 153, GParted 1.6,
> a GTK 3 header-bar app and a Qt 6 app; Thunderbird tested alone under openbox. VLC,
> ONLYOFFICE and a real `sudo` start of GParted are VM checks.

- GParted and Timeshift open from the Dock and Launcher: password dialog, then sudo. Blocked at
  security level 3 and above (also while temporarily unlocked).
- One header on other apps: LitheOS's openbox theme at our header's 46 px, round buttons,
  Firefox/Thunderbird and GTK 3 header bars turned off, borderless normal windows framed.
- Differences from our own header that openbox imposes: round 14 px buttons in one colour
  instead of 30×18 pills; bold title instead of semibold.
- Not changeable: GTK 4 / libadwaita header bars, and apps that draw their own header inside
  their window.

---

## Security Levels 0–5

> **Status:** built; tested with the helper's test mode and headless with fake services. No
> level has yet run as root on a real system: that is the VM check. **Needs an ISO rebuild**
> (new packages including `systemd-resolved`, the new helpers, the build hook). Specs: Dexter's *Security Levels
> Specification* and *Technical Implementation Guide*.

- Applied by the installer (into the new system), at every start (`lithe-security.service`) and
  live from Settings → Privacy & Security. Lowering asks for the password; leaving level 5 waits
  for a restart.
- Per level: ufw, sysctl, AppArmor (Firefox + Debian's real profiles), sudo restriction and
  polkit rules (Protected Mode), read-only /usr and /boot, hidepid, noexec, kernel lockdown,
  auditd, unattended security updates, USBGuard with an approval popup, driver blocking, random
  Wi-Fi MAC, DNS over TLS, network discovery off, core dumps off, a temporary unlock (3–4),
  level 5's outgoing allowlist, and the Iris policy file.
- **Level 0:** `sudo` needs no password (`%sudo ALL=(ALL:ALL) NOPASSWD: ALL`, checked with
  `visudo`). Asking for any other level removes that rule before anything else is done. So at
  level 0, Settings' ordinary administrator actions don't ask either; changes that lower
  protection still do. The live USB is left alone.
- **`systemd-resolved` is in the ISO**, so installing levels 4–5 needs no internet for it. The
  build hook leaves it off, keeps `/etc/resolv.conf` a plain file and masks the package's boot
  rule. It is turned on by levels 4–5, or by Settings → Network → DNS ("Install & Enable").
- **Level 5 allowlist:** domain names, addresses, networks and ports. Names are looked up (A
  and AAAA) when the rules are applied, again every 5 minutes and whenever the network comes up
  (a timer and a NetworkManager hook that exist only while a name is listed). Changed addresses
  replace old ones; a failed look-up keeps the last ones. While a name is listed, DNS over TLS
  to Quad9's two servers is allowed too, and no other DNS. A name that can't be looked up is
  refused.

**Where this differs from the guide, and why**
- A root helper run through sudo instead of the Python `lithe-securityd` D-Bus daemon: LitheOS
  has no polkit agent. Level data lives in the helper, not in profile JSON files.
- Protected Mode keeps users in the sudo group and overrides it with a `sudoers.d` file (moving
  them to `lithe-user` could leave no way back, with root locked).
- AppArmor: only Firefox gets a LitheOS profile. Debian's `unconfined` placeholders are never
  enforced; LitheOS's own process is not confined (Terminal and Files would inherit the denial).
  Chromium and Flatpak browsers get nothing new.
- `unprivileged_bpf_disabled` is 2, not 1 (1 cannot be undone until a restart).
- USBGuard: `InsertedDevicePolicy=apply-policy` (with `block`, "Always allow" would not last);
  devices present at start are allowed.
- /usr and /boot are bind-mounted read-only (`remount,ro` fails: they are not partitions).
- DNS over TLS uses Quad9.
- "Local services bound to 127.0.0.1" is left to the firewall (nothing comes in).
- Thunderbolt: only `bolt` is masked. noexec stops running a file directly, not
  `bash script.sh`.
- Not yet: system-wide microphone and location switches. (Iris now reads and obeys the policy
  file: see Iris AI below.)

**Known limits:** at level 3+ the graphics-driver and VM-guest-tools installers (shell scripts)
are refused (unlock first); Timeshift restore needs /usr writable (unlock first); changing the
level resets the firewall rules added in Settings. An allowed name covers that exact name only
(`github.com` is not `api.github.com`), and a site whose addresses change very often can be
unreachable for a few minutes. Allowing an address allows whatever else is hosted there.


---

## Iris AI — Part 1: backend, Iris Pulse, installer, Settings

> **Status:** built; tested with `scripts/test-iris.sh` and headless in Xvfb with fake services.
> **The real `llama-server` has never been run and no real model has been downloaded**: tests
> use a stand-in process and pretend downloads. That, and a real install with Iris, are the VM
> checks. **Needs an ISO rebuild** (`lithe-install`, `lithe-security`, `libgomp1`,
> `libvulkan1`). Spec: Dexter's *Iris AI Desktop & System Architecture Specification V3*.

- **Iris Pulse** (`system/services/iris/pulse/`): anchored regular expressions in en/es/ca
  (switches, volume and brightness, media, timers and alarms, sums, unit conversions,
  telemetry, security level, service restart), then apps and Settings rows by name, words or
  typo (Fuse.js 7.4.2, threshold 0.30, behind a letter-pair index). Measured with 398 entries
  on the development PC: median 0.006 ms, slowest 0.34 ms. Settings rows come from the pages'
  own `SEARCH` lists at build time (`scripts/settings-panels.mjs`).
- **Policy:** every tool goes policy → switches → question → policy again → action → log.
  A policy file that can't be read turns Iris off. At level 5 Pulse, router and models stop.
- **Router** on 127.0.0.1:11434: LitheOS's own, one `llama-server` process per tier (unload =
  end the process), `iris-active`, pre-warm on selection, Iris Spark pinned in RAM on 16 GB+ with
  a dedicated card, 10-minute idle unload, Gaming Mode flush and restore
  (`lithe-ctl iris vram enter|exit`). Inference paths only; needs the key; refuses web pages.
- **Tiers:** Qwen2.5 1.5B, Qwen3 8B, 14B and 32B (Q4_K_M, Apache-2.0), pinned by revision, size
  and SHA-256. Without a suitable card nothing above Iris Core is recommended.
- **Installer:** Stage 04 has separate Pulse and Iris AI switches with the edition defaults;
  step 4 downloads the runtime and model, resumes, verifies, and never fails the install.
  Levels 4 and 5 download nothing.
- **Settings → Iris AI:** switches, a box to try Pulse, models (download, pause, resume, use,
  delete), context preset, Continue setup, permission switches capped by the level, activity
  log. Gaming's "Free video memory for games" works.

**Where this differs from the specification, and why**
- No separate `lithe-irisd` daemon: Iris is a service in LitheOS's system process. The policy
  file is root-owned; the permission switches and the log are the user's own files. Iris's file
  tools refuse to touch them (an approved shell command, or any command at level 0, could). The
  log is hash-chained: tamper-evident, not immutable. Admin actions use LitheOS's password
  dialog, not Polkit.
- Debian trixie has neither `llama.cpp` nor Ollama: LitheOS downloads llama.cpp's own build
  (b12833, Vulkan, pinned SHA-256) with the first model. No Ollama wrapper.
- Continue gets `config.yaml` (it ignores `config.json` once a YAML file exists).
- New policy category `ui_toggle` (theme, night light, do not disturb, gaming mode): allowed
  without asking at level 2, where radios and services ask. Not allowed at 3–4.
- The policy file is followed where the spec's table differs: level 4 allows volume, brightness
  and media besides opening apps. (Level 3 was offline in Part 1; Part 2 lets it download.)
- Above level 0, every shell command, and replacing a file or writing a start-up file, is asked
  about even where the policy doesn't require it.
- Settings' rows for the quick search bar and "Short answers" were removed (Part 2).

**Left from Part 1:** AppArmor/auditd/network blocking around `llama-server`; timers don't
survive a restart of LitheOS; the Continue extension itself isn't installed.

**VM check**
1. Rebuild the ISO. Use a VM with 8 GB of RAM (Iris Spark's floor).
2. At level 2 or lower: Settings → Iris AI → turn on Iris AI, download Iris Spark. Check that it
   verifies, then run:
   `curl -H 'Authorization: Bearer lithe-local' -d '{"model":"iris-active","messages":[{"role":"user","content":"Hi"}]}' http://127.0.0.1:11434/v1/chat/completions`
   (first run of the real `llama-server`; errors go to `~/.lithe.log`).
3. `lithe-ctl iris vram enter`: the `llama-server` process is gone; `exit`: it comes back.
4. Install Lithe Max with Iris on: step 4 shows a percentage; in the installed system the model
   is listed in Settings and `/var/lib/lithe/iris` belongs to the user. Repeat once with the
   network unplugged at step 4: the install must finish.
5. In "Try a command": volume, dark mode, "open terminal", a timer (a notification appears).
6. Apply level 5: everything in Iris AI greys out and port 11434 closes.
7. Pro or Studio with a real graphics card, if there is one: layers go to the card (Vulkan),
   and a full-screen game frees its memory.

---

## Iris AI — Part 2: IrisAI, LITHE+Space, "Hey Iris", own permissions

> **Status:** built. `typecheck`, `build`, `scripts/test-iris.sh` (168 service tests, 45 checks),
> `scripts/test-security.sh` (259) and a headless X11 run with fake services pass.
> **Never run for real: `llama-server`, `whisper.cpp`, the microphone (`parec`/`pw-record`),
> `espeak-ng`, Piper, the chime, opening VS Code, and `lithe-security iris-custom` as root.**
> Chat answers, tool calls, downloads and speech in the tests are stand-ins. The pinned
> whisper.cpp build and `ggml-tiny` were downloaded once and their SHA-256 sums matched; the
> program was not executed. **Needs an ISO rebuild** (`lithe-security`, `lithe-ctl`,
> `rc.xml`, `espeak-ng`).

- **IrisAI** (`apps/iris/`, shared pieces in `shared/ui/iris/`, also used by Settings):
  - Chat: model pill (compatibility badges, download, pre-warm on selection), `@file`,
    `@folder`, `@terminal` (the last Terminal tab's output, else the system log), push-to-talk
    (hold, or click to latch), a badge while the wake call listens, approval cards with the exact
    command or a diff, and a code drawer (highlighting, copy, Send to VS Code → a new file in
    Documents/IrisAI).
  - Models: video memory, memory, format, Pulse entries, tokens/s; storage; context presets;
    Whisper tiny and base.
  - Permissions: the permission card, the wake call, the activity log (filters).
- **Conversations** (`services/iris/chat.ts`): Pulse first, then the model through the router,
  streamed, with up to four rounds of tool calls. Saved in `~/.local/share/lithe/iris/chats.json`
  (0600). Attached text stays in memory only. A model's actions ask even where the level
  wouldn't (above level 0, and always when spoken). A card is answered by id against the stored
  call, over `iris:execute-tool`, and only IrisAI and the quick search may answer.
- **LITHE+Space** (`shell/spotlight/`, `lithe-ctl spotlight`; Super+Space no longer opens the
  launcher, a lone tap of Super still does): Pulse previews as you type (a dry run), apps, then
  "Ask Iris" (smallest downloaded model; one-click download without one) and Continue in IrisAI.
  Measured in the X11 run: routing about 0.1 ms, page → system → page 0.5–0.7 ms.
- **Wake call** (`services/iris/voice/`): off by default; phrase "Hey Iris" / "Oye Iris" /
  "Ei Iris" or your own; recorder → loudness-based speech detection → whisper.cpp (pinned build
  `b5907`, models pinned by revision and SHA-256) → the phrase at the start of the utterance
  (one letter in five forgiven) → chime → IrisAI if open, else the quick search. The microphone
  closes when the screen locks. Spoken replies: espeak-ng, or Piper (`piper-tts` + a voice).
- **Part 1 polish:** level 3 may download (level 4 stays offline for Iris); the installer's
  "saved but not applied" sentence and its "Coming later" pill are gone.
- **"Iris follows security level"** (Settings → Iris AI and IrisAI → Permissions; default on).
  Off: eight permissions, each Allow / Ask / Block (`read_files`, `write_files`,
  `run_commands`, `network_access`, `ui_toggles`, `system_settings`, `voice_wake`,
  `model_downloads`), at any level including 5. Stored in the root-owned
  `/etc/lithe/iris-custom-policy.json`, written only by `lithe-security iris-custom`; no level
  change touches it. Giving Iris more always asks for the password. The choices start from what
  was in force, so the switch alone gives nothing more below level 5. Every ledger line says
  `security-level` or `custom-policy`. An unreadable or damaged file turns Iris off.

**Where this differs from the requests, and why**
- No Web Speech fallback: in Chromium it sends audio to an online service and Electron has no
  key for it. It would break "all on this computer" and level 4.
- The switch is not in `settings.json`: any program running as you can write that file,
  including a command Iris runs.
- Own permissions lift only Iris's limits. The firewall (level 5 blocks outgoing connections, so
  downloads fail unless allowed), restricted sudo and read-only system folders stay, and the
  level still masks `lithe-iris.service`/`ollama.service` (LitheOS's Iris doesn't use them).
- With own permissions: volume, brightness, media and opening apps are always allowed; file
  tools stay confined as above level 0; writing a file that runs by itself later also needs
  `run_commands`; `network_access` and `model_downloads` combine to the stricter; a model's
  spoken actions still ask. `run_commands: Allow` is as strong as your account: such a command
  can use the network whatever `network_access` says, and where sudo asks no password
  (level 0) it can become root.
- Debian trixie has no whisper.cpp package; Debian's `piper` package is a mouse tool, so only
  `piper-tts` (or `LITHE_PIPER`) counts. Piper isn't installed by LitheOS.

**Not yet:** drag-and-drop and screen context in the chat; a top-bar microphone indicator (the
badge shows in IrisAI and the quick search only); attaching files outside the home folder above
level 0; AppArmor/auditd around the model processes; Whisper builds for ARM. Each utterance the
wake call hears is transcribed, which costs processor time on a weak computer.

**VM check** (after the ISO rebuild; 8 GB of RAM)
1. Level 3 (a Home install): IrisAI → Models: download Iris Spark and Whisper tiny.
2. Chat with Iris Spark (first real `llama-server`); ask it to set the volume and, at level 2, to
   run a command: a card must appear. Errors go to `~/.lithe.log`.
3. Hold the microphone, speak, let go: the words appear (first real recorder and whisper.cpp).
4. Turn on the wake call; say "Hey Iris, turn on dark mode" with IrisAI open and closed. Check
   the chime, spoken replies, that Super+L stops listening, and CPU use while people talk.
5. Super+Space over a full-screen app; a tap of Super still opens the launcher.
6. Turn off "Iris follows security level" (a wrong password must change nothing), go to level 5,
   restart: Iris still follows your choices; `ls -l /etc/lithe/iris-custom-policy.json` is
   root's. Turn it back on: Iris is off.
7. Install VSCodium and try "Send to VS Code".

## Install empty, tier names, DNS and install fixes (pending Dexter's VM check; needs an ISO rebuild)

Built: tiers are **Iris Spark** (1.5B), **Iris Core** (8B), **Iris Prism** (14B), **Iris Nova**
(32B) beside **Iris Pulse** (ids `iris-1b`…`iris-27b` unchanged; every page reads
`irisTierInfo().name`, the picker also shows the model underneath). `llama-server` gets
`--threads` (logical cores) and `--ctx-size` 8192 (4096 only on a computer with 4 GB or less;
2048 cut answers off mid-sentence once a few tool calls filled it). On the card it gets
`--n-gpu-layers -1`, on the processor `--n-gpu-layers 0 --device none`.

**Iris GPU switch, desktop tool, queued cards (bare-metal RTX 3070 Ti report; pending VM/hardware
check):** setting `iris.compute` (`auto|gpu|cpu`), a CPU / GPU switch beside the model picker
(GPU disabled with a tooltip when no card with its own memory is found; changing it restarts the
models). The card is looked for again on every reconcile while none is found (≤ once per 30 s),
so a driver installed after the first start is picked up. Settings → Graphics' NVIDIA install now
names `nvidia-smi libcuda1 nvidia-vulkan-icd libvulkan1` (Debian only recommends them; the
pinned llama.cpp build is already the Vulkan one and ships `libggml-vulkan.so`). New model tool
`set_desktop_setting` (accent, keyboard layout, text size, power profile) goes through the
settings and power services: no `gsettings`, no root. When a model asks for several steps, every
card shows at once as "Next up" and is updated in place. The system prompt and the `run_command` /
`write_file` descriptions say: no sudo (no terminal), no `$(...)` in files. Editions are split into `systemPackages` + `systemProfile` (sysctl, `llm.light`)
and `recommendedApps`; the installer's "Install empty" switch (Edition screen, en/es/ca) skips
only the apps. The base ISO no longer carries Firefox, GParted or xterm and is built with
`--apt-recommends false`. `/etc/resolv.conf` is NetworkManager's link; `lithe-install`'s final
unmount no longer fails with exit 32.

Tested: typecheck, build, `test-iris.sh` (names, threads/context, `installEmpty` keeps
`llm.light = false`, dry-run plan parsing), `test-security.sh`. **Not run:** shellcheck (not
installed), `test-x11.sh`, an ISO build, a real install.

**VM check** (after the ISO rebuild)
1. Build the ISO: confirm the build still works without recommends (missing fonts, NetworkManager
   plug-ins, Xorg drivers would show up here) and that Firefox, GParted and xterm are gone.
2. Install Gaming with and without "Install empty": with it, no Steam/Lutris/Firefox, but
   gamemode, Vulkan, `/etc/sysctl.d/90-lithe-edition.conf`, and IrisAI still offers the models.
3. After an install: `ls -l /etc/resolv.conf` is a link to `/run/NetworkManager/resolv.conf`,
   DNS works, and the installer ends with `@@DONE` (no exit 32).
4. `sudo -l` at levels 0–2 lists `ALL`; at level 3+ only the LitheOS helpers (by design).

**Fix: automatic login after `--apt-recommends false`.** live-config only *recommends*
`user-setup`, so the build lost the "lithe" user ("Authentication failure"). The package list now
names `user-setup`, `live-boot`, `live-config(-systemd)`, `live-tools`, `dbus`, `systemd-sysv`
and `sudo`; `scripts/test-distro.sh` fails if one is missing while recommends are off. Needs an
ISO rebuild; check that the live session logs in on its own. If anything else the build used to
get through a recommend is missing, add it to the list the same way.

**IrisAI unload, LitheOS updates (pending hardware check):** IrisAI has an "Unload models" button
(`iris:unload` → `core.unload()`: ends llama-server so RAM and VRAM are free; the router keeps
listening) and closing the IrisAI window unloads too (`setAppLifecycle` in
`system/apps/appWindow.ts`; also when "keep running" only hides it; an answer being written
finishes first). Nothing reloads a model by itself: only a message, a new pick, or the window
opening again (`core.reopen()`). Settings → Maintenance → Updates has a "LitheOS software" section
(`services/litheupdate`, `apps/settings/pages/maintenance/LitheUpdates.tsx`): version and commit
installed (`/opt/litheos/app/version.json`), check (git fetch), install (git pull --ff-only,
npm install if the lock changed, npm run build as the user; then `lithe-admin update-deploy SRC
COMMIT` as root, which copies only package.json, dist/ and dist-system/ to /opt/litheos/app, stages
and swaps, refuses links and folders not owned by the caller; then a restart), a live log, and the
checkout folder and remote address (settings `litheUpdate.repo|remote`). Root-run scripts are never
copied from the checkout: an install whose lithe-admin predates the verb needs
`bash scripts/deploy-live.sh` once (it installs the new lithe-admin, builds and deploys).
`scripts/test-update.sh` tests the verb in test mode. Needs git, nodejs (20.19+) and npm on the
computer: the first update installs them with apt. Not run for real: git against a real remote, npm
on the installed system, the real sudo path.
