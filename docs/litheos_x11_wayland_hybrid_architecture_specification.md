# LitheOS — X11 & Wayland Hybrid Architecture Specification

**Target Codebase:** LitheOS v0.3.0+ (`Debian 13 trixie` · `shell/` · `system/` · `distro/` · `apps/` · `scripts/`)  
**Execution Model:** 4 Sequential, Independently Verifiable Stages

---

## 0. CRITICAL DIRECTIVE — PROTECT THE ISO AT ALL COSTS

> **TOP PRIORITY RULE:** **NEVER break the bootable ISO or the working X11 desktop session.**  
> If any Wayland package, `labwc` configuration, Wayland protocol binding, or GPU mode causes a build failure, boot hang, black screen, or shell crash, **abort or gate that Wayland path and keep X11 intact**. An ISO that boots cleanly into X11 with Wayland deferred is a success; an ISO that fails to build or fails to boot into a graphical desktop is an unacceptable failure.

### Mandatory Safety Guardrails Across All 4 Stages

1. **X11 Remains the Immutable Baseline:**
   - Never delete, overwrite, or destabilize existing `openbox`, `picom`, `xorg`, `node-x11`, or `xrandr` code paths.
   - All new Wayland logic must live in isolated modules (`*Wayland.ts` / `wayland/`) behind runtime `XDG_SESSION_TYPE === 'wayland'` checks.
   - If `XDG_SESSION_TYPE` is unset, `"x11"`, or anything other than `"wayland"`, LitheOS **must** execute the exact existing X11 code path with zero behavioral changes.

2. **Fail-Safe Session Fallback (Automatic Recovery on Wayland Crash):**
   - If the `lithe-wayland` session exits with a non-zero status or crashes within **10 seconds** of launch, the session wrapper script (`/usr/bin/lithe-session-wayland`) must automatically fall back to launching `lithe-session-x11` (or reset the display manager's default session back to `lithe-x11`) so the user is never stranded at a broken login loop or blank TTY.

3. **Zero Unverified Debian Package Names in `distro/`:**
   - Before adding any package to `distro/` manifests, verify its exact availability in Debian 13 (`trixie`) repositories (`apt-cache show <pkg>`). Never let `apt-get` fail during ISO rootfs construction due to a missing or renamed package.
   - Keep `xorg`, `openbox`, and `picom` unconditionally installed in the base image regardless of whether Wayland is selected.

4. **Stage-by-Stage Gate Verification:**
   - Complete **one stage at a time**. Run `npm run typecheck && npm run build` and verify the existing X11 test harness (`scripts/test-x11.sh`) after **every single stage** before starting the next.
   - If a specific Wayland sub-feature cannot be completed safely in time, disable or hide that specific control (or mark it with `<ComingLaterPill />` in Settings) rather than shipping broken Wayland code.

---

## 1. Architecture Overview: Single-ISO Dual-Session Design

LitheOS ships **one unified ISO** containing both session descriptors on the same root filesystem:

- **`/usr/share/xsessions/lithe-x11.desktop`** → Runs `/usr/bin/lithe-session-x11` (`Xorg` + `openbox` + `picom` + `lithe-shell`).
- **`/usr/share/wayland-sessions/lithe-wayland.desktop`** → Runs `/usr/bin/lithe-session-wayland` (`labwc` + `XWayland` + `lithe-shell`).

At runtime, `shell/` and `system/` inspect `process.env.XDG_SESSION_TYPE` once at startup and bind the matching platform backend driver (`X11Driver` vs. `WaylandDriver`) behind a single TypeScript interface.

---

## 2. Four-Stage Implementation Roadmap

### Stage 1 — Pure Refactor: Extract Platform Backend Interface (Zero Behavior Change)

**Goal:** Decouple `shell/` and `system/` from direct X11 calls without adding any Wayland dependencies or changing runtime behavior.

1. **Audit Direct X11 Couplings:**
   - Locate all direct usages of `node-x11`, `xrandr`, `picom`, `openbox`, `xset`, `xinput`, `setxkbmap`, and X11 root-window screenshot/clipboard calls across `shell/` and `system/`.
2. **Define Unified Session Backend Interfaces (`system/platform/types.ts`):**
   - `DisplayBackend`: `getDisplays()`, `setMode()`, `setRefreshRate()`, `setScale()`, `setRotation()`, `setHdr()`, `setVrr()`, `setNightLight()`.
   - `WindowTrackerBackend`: `listWindows()`, `getActiveWindow()`, `focusWindow()`, `minimizeWindow()`, `closeWindow()`, `onWindowsChanged()`.
   - `CompositorBackend`: `getCapabilities()`, `setBlur()`, `setBackend()`, `setVSync()`, `setUnredirectFullscreen()`, `restart()`.
   - `InputBackend`: `applyMouseSettings()`, `applyTouchpadSettings()`, `applyKeyboardSettings()`, `setLayouts()`.
   - `SessionBackend`: `getSessionType(): 'x11' | 'wayland'`, `getDefaultSession()`, `setDefaultSession()`.
3. **Move Existing X11 Logic into `system/platform/x11/`:**
   - Wrap the existing working X11 implementations cleanly inside `X11DisplayBackend`, `X11WindowTrackerBackend`, `X11CompositorBackend`, and `X11InputBackend`.
   - Wire a factory (`getPlatformBackends()`) that returns the X11 backends whenever `XDG_SESSION_TYPE !== 'wayland'`.
4. **Stage 1 Verification Gate:**
   - `npm run typecheck && npm run build` succeeds with zero errors.
   - `scripts/test-x11.sh` passes completely; dock window tracking, Settings → Display, Graphics, Input, and Personalisation work identically to before.

---

### Stage 2 — Base Image Packages & Fail-Safe Session Wrappers (`distro/`)

**Goal:** Install the Wayland compositor stack alongside X11 in the ISO build without changing the default boot session (`lithe-x11` remains default until Stage 4).

1. **Add Verified Debian 13 (`trixie`) Packages to `distro/`:**
   - Add `labwc`, `xwayland`, `wlr-randr`, `kanshi`, `xdg-desktop-portal`, `xdg-desktop-portal-wlr`, `wl-clipboard`, and `grim` (verify each package name against Trixie apt metadata before committing).
   - **Do NOT remove** any X11 package (`xserver-xorg`, `openbox`, `picom`, `x11-xserver-utils`, `xdotool`, `xcape`).
2. **Create Dual Session Desktop Entries & Safe Launchers:**
   - Ensure `/usr/share/xsessions/lithe-x11.desktop` remains intact and set as the initial default in the display manager configuration.
   - Add `/usr/share/wayland-sessions/lithe-wayland.desktop` invoking `/usr/bin/lithe-session-wayland`.
   - Implement `/usr/bin/lithe-session-wayland`:
     - Exports `XDG_SESSION_TYPE=wayland`, `XDG_CURRENT_DESKTOP=LitheOS`, `MOZ_ENABLE_WAYLAND=1`, `QT_QPA_PLATFORM=wayland;xcb`, and `ELECTRON_OZONE_PLATFORM_HINT=auto`.
     - Generates `~/.config/labwc/rc.xml` and `~/.config/labwc/autostart` from LitheOS templates on first launch if missing.
     - Launches `labwc -s /usr/bin/lithe-shell-wayland` and records start timestamp; if `labwc` exits with an error or dies within 10 seconds, automatically switches the display manager's saved session back to `lithe-x11` and re-execs or notifies the user cleanly.
3. **Stage 2 Verification Gate:**
   - ISO build completes cleanly with zero missing package errors.
   - Default ISO boot lands cleanly in `LitheOS (X11)` with zero regressions.
   - Display manager session switcher lists both `LitheOS (X11)` and `LitheOS (Wayland)`.

---

### Stage 3 — Implement the `labwc` Wayland Backend Driver (`system/platform/wayland/`)

**Goal:** Make logging into `LitheOS (Wayland)` render the native Electron shell, dock, top bar, and Settings controls cleanly.

1. **Electron Ozone Native Wayland Launch:**
   - Launch `lithe-shell` and Settings windows with `--enable-features=UseOzonePlatform,WaylandWindowDecorations --ozone-platform-hint=auto` so Electron renders natively on Wayland (falling back automatically to X11 on Xorg).
   - Anchor top bar and dock surfaces using `wlr-layer-shell` (or `labwc` window rules in `rc.xml` for undecorated, sticky, skip-taskbar top/bottom panels if native layer-shell bindings are unavailable).
2. **Implement `WaylandDisplayBackend` (`wlr-randr`):**
   - Parse `wlr-randr --json` (or text output) to populate `DisplayConfig` (outputs, resolutions, per-monitor refresh rates in Hz, scale factors, transforms/rotation, adaptive sync/VRR, and HDR capability flags when exposed by `labwc`/kernel).
   - Apply mode/Hz/scale/VRR changes via `wlr-randr` while keeping the **15-second revert countdown modal** active so unsupported modes auto-revert safely.
3. **Implement `WaylandWindowTrackerBackend` & `WaylandCompositorBackend`:**
   - Track open/focused/minimized windows for the Dock via `wlr-foreign-toplevel-management` (e.g., lightweight helper binary or D-Bus bridge) so clicking Dock icons focuses/minimizes Wayland and XWayland windows properly.
   - Map `WaylandCompositorBackend` to `labwc` configuration (`~/.config/labwc/rc.xml` + `labwc --reconfigure`), hiding X11-only `picom` (`GLX` vs `XRender`) toggles cleanly when running on Wayland.
4. **Implement `WaylandInputBackend`:**
   - Write libinput pointer/touchpad speed, acceleration profile (`flat` vs `adaptive`), natural scrolling, tap-to-click, and XKB keyboard layouts/repeat rates into `~/.config/labwc/rc.xml` (`<libinput>` and `<keyboard>` sections) and trigger `labwc --reconfigure`.
5. **Stage 3 Verification Gate:**
   - Logging into `LitheOS (Wayland)` opens the Top Bar, Dock, App Launcher, and Settings cleanly without crashing.
   - Opening a terminal, browser, and Settings updates Dock running indicators and focus states.
   - Switching back to `LitheOS (X11)` on the login screen still works 100% identically.

---

### Stage 4 — Installer & Settings Session Switcher + Hardware Auto-Default

**Goal:** Expose the Wayland/X11 choice to users in the Installer and Settings with smart GPU-aware defaults and persisted state.

1. **GPU-Aware Auto-Default Logic (`system/platform/detectDefaultSession.ts`):**
   - Inspect detected GPU vendor/driver (`lspci` / `/sys/class/drm`):
     - **Virtual Machines** (`vmwgfx`, `qxl`, `virtio_gpu`, `vboxvideo`) → Default to **`x11`** (best VM cursor/resize stability).
     - **Legacy / Nouveau NVIDIA** (`nouveau` or proprietary NVIDIA driver `< 555`) → Default to **`x11`**.
     - **AMD (`amdgpu`), Intel (`i915` / `xe`), or Modern NVIDIA (`>= 555`)** → Default to **`wayland`** (with X11 one click away).
2. **Installer Session Selector:**
   - Add a **Display Server** card in the installer (e.g., Workspace/System step) offering **Wayland (Modern — HDR, VRR, Per-Monitor Hz)** and **X11 (Classic — Maximum Legacy & VM Compatibility)**, pre-selected using `detectDefaultSession()`.
   - Persist the chosen session (`lithe-wayland` or `lithe-x11`) into the target system's display manager config during install commit so the user's first boot uses their chosen session (and preserve all installer appearance & Wi-Fi settings on first boot).
3. **Settings → System → Display Session Switcher:**
   - Add a **"Display Server (Session)"** row in `Settings → System → Display` showing the active protocol badge (`Running on Wayland` or `Running on X11`) and a selector for **Default session on next login** (`Wayland` / `X11`) with a **"Log Out Now to Switch"** button.
   - Conditionally enable **HDR** and **Per-Monitor VRR** toggles in `Settings → System → Display` when `sessionType === 'wayland'` and the display/driver reports support; on X11, show a clear `"Requires Wayland session"` note instead of a broken toggle.
4. **Stage 4 Verification Gate:**
   - Full ISO build succeeds cleanly.
   - Booting the ISO in a VM auto-selects `X11` by default, allows switching to `Wayland` in Installer or Settings, persists across reboot, and never bricks the graphical session if Wayland is unavailable.