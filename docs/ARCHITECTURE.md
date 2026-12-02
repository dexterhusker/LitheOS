# LitheOS — Architecture

The rulebook. If code and this file disagree, one of them gets fixed before anything else is built.

## 1. What LitheOS is

A Debian-based distro with its own Apple-inspired desktop: calm, light/dark, rounded, glassy, few
settings that matter instead of many that don't. Target hardware: modest PCs (4 GB RAM, Intel iGPU,
legacy BIOS or UEFI) and VirtualBox.

**Not goals (for now):** Wayland, our own window manager, mobile/touch, an app store backend
(apps come from apt; a store UI comes later).

## 2. Platform

| Layer | Choice |
|---|---|
| Base | Debian 13 (trixie), built with live-build |
| Display | X11 (Xorg) |
| Window manager | openbox (stacking, struts, full screen, keybinds) |
| Compositor | picom (transparency, shadows, rounded app corners) |
| UI | Electron + React + TypeScript, built with Vite |
| Styling | Tailwind + CSS variables (design tokens) |

## 3. The core rule: every surface is a real window

The old shell drew everything in one invisible full-screen window and cut holes in it. That is
banned. Each part of the desktop is its own window, with the X11 window type that tells openbox
what it is:

| Surface | Window type | Behaviour openbox gives us for free |
|---|---|---|
| Top bar | `dock` | Never movable, always above apps, reserves its strip (strut) |
| Dock | `dock` | Same; the window is resized to fit its icons, nothing invisible around it. Hovering never resizes it (icons magnify inside it); it only grows while an icon bounces |
| Tooltips (every page; dock names) | `notification`, not focusable | One shared window, can reach outside its owner |
| Dock window previews | `notification`, not focusable | Above/beside the dock; clickable, never takes focus |
| File dialogs (open/save) | normal, modal to the window that asked | Our own, themed (no GTK dialogs) |
| Desktop (wallpaper + icons) | `desktop` | Always at the bottom, never covers apps |
| Popups (control centre, Wi-Fi, calendar, menus) | normal, frameless, always-on-top | Opens next to its button, closes when it loses focus |
| Launcher | normal, frameless, always-on-top | Gets keyboard focus for search |
| Quick search (LITHE+Space) | normal, frameless, always-on-top | A popup in the upper middle: content-sized, closes on blur |
| Notifications | `notification` | Corner toasts, never steal focus |
| Lock screen | full-screen, above everything | Covers the whole session; holds the keyboard (Keyboard Lock) |
| Apps (Settings, Files, Terminal...) | normal | Movable, resizable, full screen, like any app |

Rules that follow from this:
- **No `setShape`, no click-through tricks, no "keep on screen" timers.** If a surface needs those,
  the design is wrong.
- **Full screen** is openbox's job: a full-screen app covers the bars by itself. The top bar
  reveal on hover is a small separate trigger, not a focus trick.
- **Shell surfaces are sized to their content.** Transparency (picom) only adds polish; with no
  compositor everything still works, just with square edges.

### Window behaviour (macOS rules)

| Action | Result |
|---|---|
| Push a window against the top bar and let go | Fills the screen **between** top bar and dock |
| Drag the title bar of such a window | Shrinks back to its previous size, under the pointer, and moves |
| Title bar left under the top bar | Moved back just below the top bar on release |
| Full-screen button in our app header | Covers **everything** (top bar and dock included) |
| While full screen | Header can't be dragged; the same button is the only way out |

The first three are done by openbox (`distro/openbox/rc.xml`) and the window guard
(`system/services/windowGuard.ts`); full screen belongs to our app header (M3).

## 4. Processes and responsibilities

One Electron **main process** (`system/`) owns everything that touches the OS. Renderers (the
windows) only draw UI and ask main for things.

- Each area of the OS is a **service**: `network` (Wi-Fi, NetworkManager), `bluetooth`, `audio`,
  `power`, `apps` (installed .desktop entries), `windows` (open windows, via X11 events), `files`,
  `notifications` (the org.freedesktop.Notifications server), `control` (local socket for
  `lithe-ctl`), `pty` (terminal), `settings`, `admin` (sudo with our password dialog), `system`
  (display, time zone, About), `account` (AccountsService), `packages` (uninstall, default apps),
  `editor` (text files), `session` (login, lock), `installer`. Our apps' windows: `system/apps/`.
  X11 and D-Bus connections are shared (`system/x11client.ts`, `system/dbus.ts`).
- Each service owns its own IPC channels, declared in one typed contract (`shared/ipc.ts`).
  Renderers never build shell commands or touch the file system directly.
- Watch, don't poll: use X11 property events, D-Bus signals (NetworkManager, BlueZ, PipeWire) and
  file watchers. Polling only where nothing else exists, and documented where it's used.
- External apps (Firefox...) are tracked by the `windows` service; the dock shows them like ours.

## 5. Folder structure

```
LitheOS/
├─ docs/          this file, decisions, test checklists
├─ distro/        live-build config, openbox + picom configs, installer script, ISO scripts
├─ system/        Electron main: app entry, window creation, services/
│  └─ services/   one folder per service (wifi/, audio/, apps/, windows/ ...)
├─ shell/         one folder per surface: topbar/, dock/, desktop/, launcher/, popups/, lock/
├─ apps/          one folder per app: settings/, files/, terminal/, editor/ ...
└─ shared/
   ├─ ui/         the component kit (buttons, toggles, lists, sheets, icons)
   ├─ theme/      design tokens: colours, radii, blur, motion (light + dark)
   ├─ i18n/       translations: en, es, ca first; one file per language
   └─ ipc.ts      the typed contract between windows and system/
```

One `package.json` at the root. Vite builds one HTML page per surface/app; esbuild builds `system/`.

## 6. Design rules (from day one)

- **No hard-coded colours or text.** Colours come from theme tokens, text from `t('key')`.
  Light and dark are tested together, every time.
- **One component kit.** A toggle looks and behaves the same in the Wi-Fi popup and in Settings.
- **Accent colour** is a token; selections, focus rings and highlights use it.
- **Window controls** (our apps): right side, minimise | full screen | close.

## 7. Development loop

- Apps and UI components: run on Windows in a normal browser/Electron window with fake services.
- Shell surfaces (top bar, dock, popups): need X11 + openbox, so they run in WSL (Xephyr) or the VM.
- Every service has a fake version, so the UI can be built without a real Linux machine.

## 8. Milestones

Each milestone ends with a test in the VM. Nothing starts until the previous one passes.

| | Milestone | Done when |
|---|---|---|
| M0 | Scaffold | Project builds; one empty window opens on Windows and in WSL |
| M1 | Top bar + dock + desktop | Real windows in the VM; can't be dragged; maximised apps stop at the dock |
| M2 | Launcher + popups | Launcher search starts apps; Wi-Fi/sound/power/calendar popups work |
| M3 | Core apps | Terminal, Files, Settings as normal windows |
| M4 | Setup + installer | Language, keyboard, city, account, disk; installs to disk |
| M5 | ISO | Build script produces a bootable ISO; real-PC test |

## 9. Carried over from AxisOS (as knowledge, not code)

- live-build setup, legacy BIOS/MBR install via the installer script, apt sources fix.
- picom must start before the shell (otherwise windows can't be transparent).
- openbox rule positions are relative to the work area (never use `position force` 0,0).
- `.desktop` parsing rules (Exec field codes, icons, OnlyShowIn, TryExec).
- Terminal via a real PTY (`script` + xterm.js).
## Editions, "Install empty" and DNS

- `shared/editions.ts`: each edition has `systemPackages` + `systemProfile` (kernel sysctl,
  `llm.light`) = the system part, and `recommendedApps` = third-party GUI apps. `editionPackages(id,
  addons, installEmpty)` returns the system part only when `installEmpty`; add-ons split the same way
  (`ADDON_SYSTEM` stays, `ADDON_PACKAGES` goes). Iris eligibility comes from `systemProfile.llm.light`
  (only Light) and never depends on `installEmpty`. The plan carries `installEmpty` (IPC `InstallPlan`,
  `INSTALL_EMPTY` in the plan file); `lithe-install` writes the sysctl lines it gets from the package
  list (`sysctl k=v`) and records `installEmpty` in `/etc/lithe/edition.json`.
- Firefox, GParted and xterm are edition apps, not in the base ISO (live-build: `--apt-recommends false`).
- `/etc/resolv.conf` is always the link to `/run/NetworkManager/resolv.conf`
  (`NetworkManager/conf.d/10-dns-symlink.conf`, the build hook, the end of `lithe-install`,
  `lithe-admin resolved_off`). Never write an empty file there.
- Model tier names live only in `IRIS_TIERS[].name`; `llamaArgs` adds `--threads` and caps the
  context at 2048 on the processor or with ≤ 4 GB.
