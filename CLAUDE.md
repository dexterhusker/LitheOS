# LitheOS — instructions for Claude Code

Read this whole file and `docs/ARCHITECTURE.md` before changing anything. They are the rules of
this project. If a request conflicts with them, say so before writing code.

## 1. What this is

LitheOS is a Debian 13 (trixie) based Linux distro with its own Apple-inspired desktop, built by
Dexter. The desktop (shell + apps + system services) is one Electron + React + TypeScript project
in this folder. It runs on X11 with openbox (window manager) and picom (compositor). Targets:
modest PCs (4 GB RAM, Intel iGPU, legacy BIOS or UEFI) and VirtualBox.

A previous attempt (AxisOS) drew the whole desktop inside one invisible full-screen window and
cut holes in it. That design caused most of its bugs and is **banned** here.

## 2. Working with Dexter

- Answer in English. Be direct and honest; disagree when something is a bad idea, once, with the
  reason, then do what he decides.
- He is not watching every step: work through a milestone on your own, then report briefly
  (what was built, what was tested and how, what he must test in the VM).
- **Do not use git** unless he asks.
- Never claim something works unless you ran it. Say what you tested and what you couldn't.
- Filenames: exactly as written in code, **lowercase where the import says lowercase**. Linux is
  case-sensitive; a `Main.tsx` vs `main.tsx` mix-up already caused a blank window once.

## 3. Environment

| Where | Path | Used for |
|---|---|---|
| Windows | `F:\LitheOS` | the source of truth; you edit files here |
| WSL (Debian) | `/mnt/f/LitheOS` | same folder seen from Linux |
| WSL | `~/lithe-dev` | Linux copy with its own `node_modules` (scripts sync it from F:) |
| WSL | `~/lithe-iso` | live-build work folder |

Run Linux commands from Windows with `wsl bash -lc "<command>"`. Node 24 on both sides.

Scripts (all in `scripts/`):
- `npm run typecheck`, `npm run build` — must pass after every change.
- `dev-x11.sh` — runs LitheOS in a nested X screen (Xephyr) with openbox inside WSL. No
  compositor there: shell surfaces are square, that is expected.
- `dev-vm.sh` — serves LitheOS to the VirtualBox VM (host = `10.0.2.2` inside the VM): UI live
  from Vite (port 5173), system code + picom/openbox settings over HTTP (port 8787). In the VM,
  Ctrl+Alt+R restarts LitheOS and reloads the newest code.
- `test-x11.sh` — headless test screen for §6: `start [--picom]` builds and runs LitheOS in
  Xvfb + openbox with fake hardware services and a private home/D-Bus under `/tmp/lithe-test`;
  `source /tmp/lithe-test/env` to drive it with xdotool/xprop; `stop` cleans up. Without sudo,
  Xvfb/picom can live in `~/.local/lithe-tools` (`apt-get download` + `dpkg -x`).
- `test-iris.sh` — Iris AI in WSL: the policy files the real `lithe-security` writes (every
  level, plus the user's own permissions surviving level changes), the service's modules
  (Pulse and its speed, policy, tools, ledger, downloads, router, chat, voice with stand-in
  programs, translations) and the installer's Iris plan and downloads. No real model,
  `llama-server` or `whisper.cpp` runs. Run it after any change to `services/iris`,
  `shared/iris.ts`, Iris's pages or strings, or `iris_part`/`iris-custom`. `IRIS_VERBOSE=1`
  lists every test.
- `test-security.sh` — runs the real `lithe-security` in test mode (no root) for every level and
  checks its files and commands. Run it after any change to that helper.
- `test-store.sh` — the App Store's root side, in WSL: `build-debs.sh` makes the `.deb` files and the
  offline repository (apt reads it with private folders), the packages' contents, `lithe-pkg-helper` with
  stand-in `apt-get`/`flatpak` (every protected package refused, names, purge, progress), `lithe-admin
  store`, and that `shared/store.ts` and the helper protect the same packages. Run it after any change to
  those files. The Store's service code and the Iris tools are in `test-iris.sh`.
- `build-iso.sh` — builds `out/LitheOS.iso`. Only needed when packages, the session script, or
  files baked into the ISO change. Prefer dev mode; say explicitly when a rebuild is required.

## 4. Architecture rules (summary of docs/ARCHITECTURE.md)

- **Every surface is a real X11 window** with the right type: top bar and dock = `type: 'dock'`
  (never movable, above apps, struts reserve their strip); desktop = `type: 'desktop'`;
  popups/launcher = frameless always-on-top normal windows that close on blur; notifications =
  `type: 'notification'`; apps = normal windows. **No `setShape`, no click-through, no
  keep-on-screen timers.** Surfaces are sized to their content.
- **system/** (Electron main) owns everything that touches the OS, split into services in
  `system/services/`. Renderers never run commands or touch the file system; they use
  `window.lithe` (typed in `shared/ipc.ts`, implemented in `system/preload.ts`).
- **Watch, don't poll**: X11 events (node-x11, see `system/services/windowGuard.ts`), D-Bus
  signals, file watchers. Polling only if nothing else exists, with a comment saying why.
- **One page per window**: add every new surface/app to `vite.config.ts` (`pages`) and
  `system/pages.ts` (`PAGES`).
- **Design**: no hard-coded colours (tokens in `shared/theme/tokens.css`), no hard-coded text
  (`t('key')` from `shared/i18n`, with en/es/ca for every key — Dexter speaks all three natively,
  write real translations), one component kit in `shared/ui/`, icons in `shared/ui/icons.tsx`.
  Light and dark must both look right. Accent colour is a token.
- **Window behaviour (macOS rules, already implemented for the first three):**

  | Action | Result |
  |---|---|
  | Push a window against the top bar, let go | Fills the screen between top bar and dock |
  | Drag the title bar of a filled window | Shrinks back to its previous size under the pointer |
  | Title bar left under the top bar | Moved back just below the top bar on release |
  | Full-screen button in our app header | Covers everything (top bar and dock too) |
  | While full screen | Header can't be dragged; only the same button exits |

  Our app headers: controls on the **right**, order **minimise | full screen | close**.

## 5. Lessons already paid for (don't relearn them)

**Where things live**
- Services: `system/services/<name>/` (apps, windows, settings, network, audio, bluetooth,
  power, notifications, files, control, admin, system, account, packages, editor, pty,
  graphics, installer, security) +
  `windowGuard.ts`. Each hardware service has a fake
  (`LITHE_FAKE=1`; always on Windows). Fakes answer late like the real system (stale echoes).
- One X11 connection (`system/x11client.ts`, handles WSLg's abstract socket); one D-Bus
  connection per bus (`system/dbus.ts`). dbus-next's native `usocket` is replaced by
  `system/shims/usocket.cjs` at bundle time (Node sockets do abstract sockets).
- IPC: live values are *topics* (`system/hub.ts` ↔ `system/preload.ts`), contract in
  `shared/ipc.ts`. Every page starts with `mount()` (`shared/app/mount.tsx`): theme, accent and
  language are applied before the first paint (sync IPC) and live after (mount re-renders the
  page with a *copy* of its root element — React skips the same element, and the language
  then only changed in components that read the settings).
- Icons and pictures reach pages only as `lithe://` tokens (`system/icons.ts`), never as paths.
- Popups, menus, dialogs: `system/surfaces/popups.ts` (created on first use, then hidden/shown),
  sized to content through `Panel`/`useContentSize` + `onContentSize`.
- Keybinds → `lithe-ctl` → `$XDG_RUNTIME_DIR/lithe.sock`. A lone tap of Super becomes Alt+F1
  through `xcape` (started by lithe-session).
- Settings: `~/.config/lithe/settings.json`, watched (hand edits apply live). The keyboard
  setting is applied with `setxkbmap` (layout + variant, e.g. `es` + `cat`).
- Our apps (M3): `system/apps/` (defs in `index.ts`, windows in `appWindow.ts`), pages in
  `apps/<name>/`, frame in `shared/ui/AppFrame.tsx`. Window sizes: `~/.config/lithe/windows.json`.
  They run in the LitheOS process: a restart (graphics acceleration) asks first and refuses
  while Text Editor has unsaved changes (`frame.setEdited`). `lithe-ctl app <id> [paths |
  settings page]`. They refit into the work area when the screen or work area shrinks.
- UI scale is live (`system/scale.ts`): every page is zoomed (`webContents.setZoomFactor`),
  the system works in screen pixels. preload.ts multiplies every size/rect a page sends by its
  zoom; screen-pixel constants in system code go through `px()`; the `display` topic is in page
  units; drags read `screen.getCursorScreenPoint()`. Never pass page coordinates through raw.
- File dialogs: our own (`surfaces/filePicker.ts`, page `shell/filepicker`), never GTK's
  (foreign look, ignores dark mode). `pickFiles(req, parent)` validates the answer.
- Tooltips: one shared window (`surfaces/tip.ts`); `mount()` shows `data-tip` on hover and turns
  any `title` into `data-tip`, so Chromium's tooltip never shows.
- Lock screen (`surfaces/lock.ts`): HTML full screen + `navigator.keyboard.lock()` (Chromium
  grabs the X keyboard for its own window; a grab from our node-x11 connection would steal the
  typing). Password check: `unix_chkpwd <user> nullok`, password + NUL on stdin. The window
  must be resizable or the WM won't make it full screen.
- Installer (`apps/installer`, `services/installer`): the 7-stage UI; installing = "erase the
  whole disk" only, by the root helper `/usr/local/sbin/lithe-install` (BIOS: MBR + grub-pc;
  UEFI: GPT + ESP + grub-efi + shim, also the removable path). LitheOS writes a KEY=value plan
  (0600, password base64, deleted at once), runs it via `streamAsAdmin` and streams `@@STEP`/
  `@@PROGRESS`/`@@ERROR`/`@@DONE` lines. Fake mode runs the real helper's `--dry-run`
  (`LITHE_INSTALL_HELPER` points to it in tests). The installed system: tty1 autologin →
  `startx` → LitheOS starts *locked* (lock screen = login), `/etc/lithe/installed` marks it.
  The helper runs with `set -Eeuo pipefail` + an ERR trap naming the failed command: never
  end a loop/pipeline with `[[ … ]] && x` (a false test fails the loop and stops the install —
  the first VM install died that way); use `if`. Copy = `unsquashfs -info` (one line per file,
  `@@COPY pct path`), total from `unsquashfs -s`. Full log: /var/log/lithe-install.log.
- Menus/dialogs opened by an app window are its transient children (`Surface.setOwner`):
  openbox keeps a full-screen window above the dock/top bar only while it or a transient of it
  has focus. Select: a click within 300 ms of its list closing doesn't reopen it.
- Admin actions: `system/services/admin` (`sudo -n`, else our password dialog → `sudo -S`, the
  password only on stdin). No polkit agent. Fake mode accepts the password `password`.
- Terminal: util-linux `script` gives the PTY (no native module); resize = `stty -F <pts>`.
  `script` ignores SIGHUP: closing a tab sends SIGHUP to the shell's process group.
  `Terminal=true` apps (htop) open in our Terminal (`runInNextSession`), not x-terminal-emulator;
  a program that fails keeps its tab open with a note.
- Dock: the window never resizes on hover (that made it jump under the pointer): icons magnify
  inside its padding; names are the shared tooltip window, window previews (2+ windows) their
  own window (`surfaces/previews.ts`, desktopCapturer thumbnails). It grows only while an icon
  bounces. Auto-hide = slide out, then a 2 px strip; it comes back when the pointer rests where
  the dock sits, watched with XI2 raw motion (`x11client.onPointerMotion`, only while hidden).
  xdotool `mousemove` warps and makes no raw motion: test with `mousemove_relative`.
- Top bar: the app name opens the app menu (New Window, Minimise, Close, Keep in Dock, Quit,
  Force Quit — never kills LitheOS's own process).
- Default apps: one rule (`effectiveDefault` in `services/files/open.ts`): xdg-mime default,
  else our app, else the first candidate. Sidebar folders (home, XDG dirs) can't be moved,
  renamed or trashed (`isProtectedPath`).

**X11 / openbox**
- openbox places even a `desktop`-type window inside the work area: `surfaces/desktop.ts`
  re-applies its bounds on `move`. `setVisibleOnAllWorkspaces(true)` only sticks after show.
- rc.xml: 1 desktop, no edge-flipping, edge resistance 0 — keep. `_NET_WM_MOVERESIZE` move start
  is measured from the client area (pointer y minus title height, see `windowGuard.ts`).
- openbox reports `_NET_ACTIVE_WINDOW` = 0 between focus changes, and clicking a dock window
  focuses it. "Active app" ignores both, our shell windows, and other windows of our own process
  (e.g. the GTK file chooser).
- picom must run before see-through windows are created (`compositor.ts` waits). lithe-session
  picks picom's backend: `glx` if `glxinfo -B` says accelerated, else `xrender`; `use-damage`
  false in VMs (VMSVGA damage bug). Settings → System → Graphics can force one: LitheOS then
  restarts picom itself from `$LITHE_PICOM_CONF` (falls back to xrender if glx won't start).
  Chromium's GPU status goes to `~/.lithe.log` (`[gpu]`), input devices too (`[input]`).
  Popups get picom's corners/shadow; dock and top bar draw their own.
- Other apps' title bars: openbox theme `LitheOS`, written to `~/.themes/LitheOS` by
  `services/wmtheme` from the top bar's token colours, `openbox --reconfigure` on change.
  rc.xml: `LIMC`, the M button = ToggleFullscreen, Super+F toggles full screen (full-screen
  windows have no title bar). Firefox drops its own title bar (`/etc/firefox-esr/lithe.js`).
- VM guest tools: VirtualBox's come from Debian fasttrack (HTTPS only). The ISO build's chroot
  can't do HTTPS (its cached base system has no CA certificates), so build-iso.sh downloads
  them in WSL (signature-checked with `distro/live-build/fasttrack/fasttrack.asc`) into
  `config/packages.chroot`. build-iso.sh fails loudly on any `E:` and deletes old ISOs first
  (a failed build once left the previous ISO looking new). VMware/QEMU tools from Debian. LitheOS starts their session
  parts (`VBoxClient --vmsvga/--clipboard/...`) itself — we don't run XDG autostart.
- Our frameless app windows move/resize themselves (`frame.drag` → `appWindow.ts`), not with
  `-webkit-app-region`; the window guard skips them for drag-out. Electron's `getNormalBounds()`
  is wrong after openbox fills a window, so `appWindow.ts` keeps its own normal bounds.
- Struts are in physical pixels: multiply by the scale factor (`x11.ts`).

**Electron / Chromium**
- `fullscreen: true` in the constructor maps the window even with `show: false`: call
  `setFullScreen` after `show` (launcher).
- A hidden window gets no `ResizeObserver` callbacks: surfaces whose content changes while
  hidden report their size from a layout effect. Observe `border-box` (padding counts).
- Drags: never rely on pointer capture alone. Follow the drag on `window` and set
  `touch-action: none` (M2's slider took clicks but not drags in the VM; touch input reproduces
  it). While dragging, show the local value, not the system's late echoes.
- Menus highlight on mouse *move* (they open under a still pointer). A popup closed by blur
  ignores a reopen for 300 ms (that click was on its own button). The launcher must not hide
  when its own context menu takes focus.
- Electron rewrites `XDG_CURRENT_DESKTOP`; `system/env.ts` restores it for apps we start.
- Base CSS stays in `@layer base`, otherwise it beats Tailwind utilities.
- Vite must pre-bundle deps for every page (`optimizeDeps.entries`), or first windows stay blank.
- tsconfig: no `baseUrl` (VS Code's TypeScript 6 reports it as an error); `paths` are relative.
- A popup re-shown right after hiding can get the old blur late: blur is ignored for 300 ms after
  `reveal()` and re-checked with `isFocused()` (the admin retry dialog vanished without it).
- Every `screen.on(...)` handler checks `win.isDestroyed()` (they fire while quitting). Main has
  `uncaughtException` logging: Electron's default error box blocks the session's restart.
- Electron 45's clipboard has no raw formats: copied files are kept in-process (+ paths as text).
- Keyboard shortcuts in apps listen on `window` (focus is often on a button or nowhere).
- Graphics acceleration (`app.disableHardwareAcceleration` / `ignore-gpu-blocklist`) is read
  from settings.json before "ready" (`storedGraphics()`), so it needs a LitheOS restart.
- Chromium sends no pointer events to disabled buttons: no tooltips on them.

**Settings (Pass 1)**
- The schema is declarative (`shared/settingsSchema.ts`): types, defaults and `sanitize()` all
  come from it. A new setting = one line there (+ a migration in `settings/index.ts` and a
  `REVISION` bump in `settings/file.ts` if old files need a different default).
- Pages: `apps/settings/pages/<category>/`, listed in `registry.ts`. Each page exports `SEARCH`
  entries (label + synonyms `settings.kw.*`, comma lists per language) and rows carry an
  `anchor` — that is what search and `lithe-ctl app settings <page>#<anchor>` jump to.
- A control that can't work yet gets `ComingLaterPill`; a missing package gets
  `<FeatureGate feature="…">` (catalogue in `shared/features.ts`). Never a fake toggle.
- Root work goes through `lithe-admin` (fixed verbs, content on stdin). The build embeds a copy
  (`__LITHE_ADMIN_HELPER__`) so older installs and dev-vm work before an ISO rebuild.
- Keys built from templates are cast to `TranslationKey`, so typecheck can't see a missing one:
  check those families by hand. Counts use `tn()` with a `.one` key.
- Editions are data (`shared/editions.ts`): the ISO has the shared base; edition packages are
  downloaded during install (apt + Flathub). Failures are non-fatal and recorded in
  `/etc/lithe/edition.json` as `pending` → Settings offers "Finish setting up".
- Anything the live session sets must reach the installed system: settings and the pictures
  they use via `installer/home.ts` (paths rewritten to the new home), Wi-Fi profiles copied by
  `lithe-install` (user/interface/MAC bindings stripped, root 0600). Never hide a copy failure
  with `|| true` (that hid the lost-settings bug).
- openbox's rc.xml is generated by `services/wmconfig` into `~/.config/lithe/openbox/`;
  LitheOS runs XDG autostart itself (`services/startup`, with a skip list for what it already
  starts).
- Some source files are CRLF: scripted multi-line replacements must normalise line endings.

**Security Levels**
- One enforcer: the root helper `/usr/local/sbin/lithe-security` (`apply|install|boot N`, plus
  camera, usb, allow-out, unlock/relock, apt hooks). It replaces the guide's D-Bus daemon (we
  have no polkit agent). It writes `/var/lib/lithe/security-level` (the target) and
  `security-status.json` (one `id state why` per part); `services/security` watches that folder.
  It also writes its own boot unit and apt hook. Build embeds a copy
  (`__LITHE_SECURITY_HELPER__`). Fake mode on Linux runs it in test mode into
  `~/.config/lithe/security-sim`; a LitheOS restart stands for a reboot.
- A new part = a `*_part` function (report with `part id state why`, never `set -e`), its id in
  `shared/security.ts`, and `settings.sec.part.*` / `settings.sec.why.*` in en/es/ca (template
  keys: check by hand). `install` mode (installer's chroot) must never touch the running kernel,
  services or `/run` mounts.
- Never lock the user out. Level 3+ sudo is a `sudoers.d` override that keeps `lithe-admin` and
  `lithe-security` (level 5: only the latter), installed only after `visudo -cf`. Users stay in
  the sudo group. **So any new root command must be a `lithe-admin` verb** (or use
  `sudoRestricted()` to pick one): a bare `runAsAdmin` is refused at level 3+.
- Level 0 is `NOPASSWD: ALL`; `drop_nopasswd` removes it first thing when any other level is
  applied. Every sudoers write goes through `put_sudoers` (visudo check, none on failure).
- `systemd-resolved` is in the ISO but **off**. Its package links `/etc/resolv.conf` to itself
  and ships a tmpfiles rule that recreates that link: with the service off, either one means no
  DNS, so the build hook undoes both. On = service + link + `nmcli general reload`
  (`resolved_on` in lithe-admin, `network_parts` in lithe-security). Feature `dot` means
  "turned on", not "installed".
- Level 5 domain names: ufw only knows addresses (`sync_names`; state in
  `security.d/allow-names`). The DNS rule goes in before any look-up, only to the level's fixed
  DoT servers (never the network's DNS: users can change that without a password). The 5-minute
  timer is justified polling (nothing signals a DNS change). Starting never waits for a look-up.
  The entry patterns exist twice (`SPEC_RE`, `shared/security.ts`): change both.
- Anti-downgrade: lowering asks the password even where sudo wouldn't (`askAlways`). Leaving
  level 5 only writes boot-read files; `boot` refuses until the boot id changed, `install`
  refuses outside a chroot (sudo allows every verb, so the verbs must enforce this).
- USBGuard's Debian package enables itself with the *installing* machine's device list: the ISO
  hook disables it and empties rules.conf. The helper never starts it with an empty list, and
  allows devices present at start (the way back for a blocked new keyboard).
- Debian's AppArmor ships ~76 `flags=(unconfined)` placeholders: never `enforce` those. Don't
  confine LitheOS's Electron (Terminal and Files would inherit it); we confine Firefox with
  our own `lithe-firefox` profile. Never write UI text promising more than the helper does.
- Read-only `/usr`, `/boot` = `mount --rbind` onto itself, then `remount,bind,ro` (they aren't
  partitions). `hidepid` only at boot (logind must start with the group).

**Iris AI** (`system/services/iris/`; status and limits in `docs/MILESTONES.md`)
- Electron-free on purpose: `core.ts`, `chat.ts`, `tools.ts`, `policy.ts` and `voice/` take
  their dependencies in, so `scripts/test-iris.sh` drives the real code with the policy files
  the real `lithe-security` writes. Only `index.ts`, `host.ts` and `artifacts.ts` touch the
  desktop. New logic goes where the tests can reach it.
- One path for every action: `ToolRunner` (check → ask → check again → do → ledger), for
  Pulse, models, cards and voice. A card answers a call **stored in main**, by id; pages never
  send the call back. Only IrisAI and Spotlight windows may chat, attach or approve.
- Two policy files, both root-owned, written only by `lithe-security`: `iris-policy.json` (per
  level) and `iris-custom-policy.json` (the user's own, "Iris follows security level" off).
  Never store that switch in settings.json (any program, or Iris's own shell, could lift the
  ceiling). Level changes must never touch the second file (both test scripts check it). Giving
  Iris more asks the password (`widens()`). Unreadable or damaged = Iris off. A default
  parameter once turned an unreadable file (`undefined`) into "no file", which fell back to
  the level: keep `loadPolicy`'s arguments required.
- The level table exists twice (`iris_part`, `defaultPolicy`): change both. A new policy field
  must fail closed when missing (`allowVoiceWake`), and 4–5 are forced offline and deaf when
  parsing, whatever the file says. Level 3 downloads; level 4 has no Iris egress (its firewall
  does not block the system's).
- Show the whole of what is being approved (command, content or every changed line). A model
  asks more than the level requires (attached text can steer it).
- Downloads: pinned URL, size and SHA-256; `curl --continue-at`; the manifest is written only
  after the checksum. llama.cpp unpacks to `llama-<v>/`, whisper.cpp to
  `whisper-bin-ubuntu-x64/`; whisper.cpp's binaries hang off its `b<number>` releases.
- Voice is local only: no Web Speech (Chromium sends the audio online). Debian's `piper` is a
  mouse tool. Transcripts without the wake phrase are never stored or logged; recordings are
  0600 files in the runtime folder, deleted after transcription. Where the policy forbids
  listening, the wake switch is turned **off** (lowering the level must not reopen the mic).
- Pulse: whole-sentence regexes only (when in doubt, no match). `routeFast(text, true)` is a
  dry run: no action, no ledger line. Settings rows come from the pages' `SEARCH` literals.
- The model's system prompt ends with `permissionsPrompt()` (`modeltools.ts`): the live policy as Allow/Ask/Block per
  permission, rebuilt every round with the `tools` list (`modelTools`). Never put a static "you can only..." list in the prompt.
- Fakes (`LITHE_FAKE=1`): downloads and models are pretend (`fakeReply`: "try: <cmd>" and
  "save: <text>" propose tools, "code" returns a code block); `lithe-ctl iris voice say <words>`
  speaks into the pretend microphone; `LITHE_FAKE_MIC=none` removes it. Real-mode overrides:
  `LITHE_LLAMA_SERVER`, `LITHE_WHISPER`, `LITHE_PIPER`, `LITHE_IRIS_DIR`, `LITHE_IRIS_PORT`.
- A test that fails with a model server still open keeps `node --test` running for ever:
  register every core/chat for an `after()` hook.
- The audit line's hash covers `source` and `policy` only when present, so old lines verify.

**App suite** (Notes, Tasks, Monitor, Preview, App Store, Personal Graph; status in `docs/MILESTONES.md`)
- Every app is a page + a service: `apps/<id>/`, `system/services/<id>/` (Notes: `notes`, Tasks: `tasks`,
  Monitor: `activity`, Preview: `preview`, Store: `store`), started by `services/suite`, which also keeps
  "installed" (`store/native.ts`) and "active" (graph namespace + intents + Iris permission row) together.
  An app's IPC answers only its own windows (`fromApp(e, 'notes')`). Pure parts (parsers, `db.ts`, `store.ts`
  of tasks, `kinds.ts`, `procfs.ts`) import no Electron, so `test-iris.sh` drives them: keep it that way.
- Optional apps are registered only when installed (`optional: true` in `system/apps/index.ts`;
  `syncLitheApp` after a change). A new optional app = its def, icon, page (vite + pages.ts), a `NATIVE_APPS`
  row, packaging metadata in `distro/packaging/apps/<id>/`, the id in `scripts/build-debs.sh` and the hook's
  `dpkg -i` line. Without `/usr/lib/lithe/apps/.managed` every built app is on (development, old installs).
- The Personal Graph is `node:sqlite` (Electron's Node has it with FTS5): never string-build SQL, never pass
  typed text to `MATCH` (`ftsQuery`). A new entity kind goes in `shared/graph.ts` with its owner app.
- Anything an app lets Iris do is an intent (`graph/intents.ts`) reached only through `ToolRunner` (`app.intent`):
  never a second path. `app_read`/`app_write`/`app_install` are decided in `policy.ts` (not in lithe-security).
  `settings.iris.apps` only narrows. A denied tool must learn nothing about the file system (no candidate lists).
- File tools: moving is `file_delete` for the policy, never overwrites, and goes through `locateExisting` for
  the source. Work on files/apps is routed to `reliableTools` tiers (`wantsTools` in `shared/irisWork.ts`).
- Store: all root work is `lithe-admin store …` → `lithe-pkg-helper` (its protected list must equal
  `shared/store.ts`; `test-store.sh` checks). The helper never touches a home folder; "delete data" is done by
  LitheOS as the user. Never offer an install/remove path that skips the helper. `lithe-remote.sources` stays
  disabled until the mirror and key exist.
- Dev on Windows: `LITHE_OPEN_APP=<id> LITHE_OPEN_ARGS="path|path"`; `LITHE_NOTES_DIR`, `LITHE_GRAPH_DB`,
  `LITHE_TASKS_FILE` point the data elsewhere; fake mode keeps "installed" in `~/.config/lithe/store-sim.json`.
- Shell/Bash tools in this environment can drop backslashes in heredocs and inline code: write scripts with
  the editor tools, and regexes with `String.raw`.

**Lessons from VM testing**
- windowGuard: a "drag" is an *app* window whose position changes with a button held. X also
  reports restacked windows and our popups; and several frames are watched at once (the snap
  preview itself moves), so only the dragged window's watch may show or hide the preview.
- "Keep it running" hides the window: `WindowsState.frontApp` keeps the app in the top bar and
  `.background` keeps it in the Dock. openbox gives the keyboard to another window when one is
  hidden or a focused popup unmaps: focus the desktop first (`handBackFocus`).
- Absolute pointers (touchscreens, VM tablets) don't follow RandR rotation:
  `services/display/pointers.ts` sets and resets their matrix. Pass `--transform` only to
  outputs that have underscan.
- `systemd-timesyncd` is not in a minimal image (without it `CanNTP=no`).
- External title bars (Dexter's call: one LitheOS header on every app): openbox draws them
  (`services/wmtheme`; bar height = `HEADER_HEIGHT` via `titlePadding`; round "pills" are 14 px
  discs with the symbol cut out: openbox pictures are one colour, button-sized; rounded corners
  are picom's). What makes apps use it, in `env.ts frameEnv` (apps LitheOS starts, so dev-vm
  delivers it) and in lithe-session:
  - Firefox/Thunderbird: `MOZ_GTK_TITLEBAR_DECORATION=none` ("no client-side title bars
    here"). Tested: it is the only switch that also beats a profile pref and a missing system
    pref file. The pref files in the ISO stay as a second layer.
  - GTK 3: `gtk3-nocsd` preload (replaces the old "no gtk3-nocsd" rule). Never preload it into
    LitheOS itself (lithe-session starts Electron with `env -u LD_PRELOAD`).
  - ONLYOFFICE (Flatpak): `--system-title-bar` (`wmconfig/frames.ts`).
  - `services/framing`: a normal window asking for no title bar gets one, only if it has no
    `_GTK_FRAME_EXTENTS` and isn't splash/dialog/utility/fixed-size/full-screen (`rule.ts`).
    openbox doesn't reliably undecorate a window that changes its hints after appearing: test
    with windows that set them before mapping.
  - GTK 4/libadwaita and apps that paint their own header inside the window (frameless
    Electron) can't be changed from outside.
- Root GUI apps (GParted, Timeshift): their launchers use pkexec, which fails silently without
  a polkit agent. `services/rootapps` runs them from a fixed table (`table.ts`: only fixed
  system paths) with our password dialog + sudo and `xhost +SI:localuser:root`; blocked at
  security level 3+. Debian's PATH lacks sbin: `env.ts` adds it.
- Testing: rotation needs Xephyr (≤1600×1200) inside Xvfb; Xvfb can't rotate. A shell opened
  in LitheOS's Terminal during a CDP test inherits port 9222 and blocks the next run.

**Distro**
- live-config starts its own `startx`: LitheOS is the `x-session-manager` alternative (hook in
  `distro/live-build/config/hooks/live/`). lithe-session makes sure a session D-Bus exists.
- The old AxisOS installer is a useful reference for M4:
  `~/axisos/config/includes.chroot/usr/local/sbin/axis-install` (in WSL). Its known bug: the
  installed system kept the live medium (`file:/run/live/medium`) in `/etc/apt/sources.list`,
  which breaks `apt update`. Don't repeat it.

**Testing and tooling**
- WSL sudo needs a password: Xvfb/picom live in `~/.local/lithe-tools`; screenshots with `scrot`.
- `openbox --config-file` needs an absolute path (else silent defaults). Background processes
  started from `wsl bash -lc` need `setsid` (the call's SIGHUP resets Xvfb). xdotool/wmctrl
  report positions 20px off under openbox — use `xwininfo`.
- Pen/touch input: start with `LITHE_TEST_ARGS=--remote-debugging-port=9222` and send CDP
  `Input.dispatchMouseEvent` (pointerType pen) / `Input.dispatchTouchEvent`.
- Write file contents with the editor tools, never inside a double-quoted shell string: Git
  Bash runs every `backtick` in it as a command.
- Close test windows with `wmctrl -c` (a real close). `xdotool windowclose` destroys the X window
  behind Electron's back, and LitheOS then thinks it is still open.
- Wait for `$XDG_RUNTIME_DIR/lithe.sock` before `lithe-ctl`; the test home persists between runs.
  After `source /tmp/lithe-test/env`, `$HOME` is the test home (expand real paths before it).
- `LITHE_FAKE_NET=ethernet` makes the fake network a cable with no Wi-Fi (like the VM). Xvfb
  takes `xrandr --fb WxH` to test resolution changes. htop for tests: `~/.local/lithe-tools`.

## 6. How to verify (every milestone)

1. `npm run typecheck` and `npm run build` pass, and VS Code shows no errors in tsconfig.json.
2. Headless tests in WSL for anything window-related: `scripts/test-x11.sh start [--picom]`
   (Xvfb + openbox + LitheOS with fakes), `source /tmp/lithe-test/env`, then check with
   `xprop`, `xwininfo`, `wmctrl`, `xdotool` (drag, click, keys) and screenshots (`scrot`; look
   at them). `test-x11.sh stop` afterwards.
3. Write down what only the VM can show (real picom, real hardware) as a short checklist for
   Dexter at the end of the milestone.

## 7. Status

Done: **M0** (scaffold), **M1** (top bar, dock, desktop, window guard, ISO + VM dev mode),
**M2** (services, launcher, top bar menus, Control Centre, calendar, notifications, desktop),
**M3** (app frame, Terminal, Files, Settings, Text Editor).
**M4 (pending Dexter's VM check):** lock screen; installer (full UI of Dexter's 7-stage spec;
installs with "erase disk" on BIOS/UEFI; Iris, dual boot, manual partitions, encryption are UI
only); installed systems start locked (login). Still to do: first-boot setup,
the "Try / Install" choice on the live USB.
**Settings Pass 1 (pending Dexter's VM check):** the expanded Settings app (12 categories,
search, deep links), live settings carried through install, editions installing their packages.
**Security Levels (pending Dexter's VM check; needs an ISO rebuild):** levels 0–5 applied by the
installer, at every start and from Settings; Protected Mode; camera and USB-approval switches.
Tested in test mode and headless only: no level has run as root on a real system yet.
**Iris AI Parts 1 and 2 (pending Dexter's VM check; needs an ISO rebuild):** Iris Pulse,
the model router and installer; IrisAI, LITHE+Space, the "Hey Iris" wake call, and "Iris
follows security level" with the user's own permissions. Tested with fakes and stand-ins only:
no real model, `llama-server`, `whisper.cpp`, microphone or text-to-speech has run.
**Install empty, tier names, DNS fixes (pending Dexter's VM check; needs an ISO rebuild):** see
`docs/MILESTONES.md`. Rules: tiers are Iris Spark/Core/Prism/Nova (change `IRIS_TIERS` only);
editions = `systemPackages` + `recommendedApps` ("Install empty" skips only the apps; a new system
package never goes in the apps list); `/etc/resolv.conf` is always NetworkManager's link, never an
empty file; Firefox/GParted/xterm are not in the base ISO; the plan-file key whitelist in
`lithe-install` must list every new key.
**App suite batch 1 (pending Dexter's VM check; needs an ISO rebuild or `deploy-live.sh`):** Personal Graph,
App Intents, onscreen awareness, per-app Iris permissions, file tools with name lookup, Spotlight routing, App
Store (+ `lithe-pkg-helper`), Notes, Tasks, Monitor, Preview. Tested with fakes, stand-in apt/flatpak and the
built `.deb` files; no real package, `nvidia-smi`, catalogue or model has run. Checklist in `docs/MILESTONES.md`.
**Pass 2, still open:** system-wide microphone and location switches. Details in
`docs/MILESTONES.md`.
