# Modular App Packaging, App Store & Edition Architecture

This document defines how **LitheOS** keeps the base ISO free of bloatware, lets users freely install or uninstall native LitheOS apps offline or online, and separates **Edition System Functionality** from **Third-Party App Bundles**.

---

## 1. Edition Split: System Functionality vs. Recommended Apps

Every LitheOS edition is defined by two independent layers in `shared/` and `distro/`:

1. **`systemProfile` & `systemPackages` (Always Installed for the Chosen Edition):**
   - Hardware drivers (NVIDIA, Mesa/Vulkan, firmware), kernel `sysctl` profiles, background daemons (`gamemode`, PipeWire low-latency config, container runtimes), `/etc/lithe/edition.json`, and IrisAI tier eligibility.
2. **`recommendedApps` (Optional Third-Party GUI Bundles):**
   - User-facing third-party applications (Steam, Lutris, VS Code, Blender, LibreOffice, Firefox, OBS, etc.).

### The "Install empty" Switch
- Available on **all editions** (`Light`, `Gaming`, `Pro`, `Max`) during setup in **Installer**.
- **When ON (`installEmpty: true`):** Installs the full `systemProfile`, drivers, daemons, native LitheOS apps, and full **IrisAI** capabilities for that edition (`llm.light = false` on Gaming, Pro, and Max), while skipping 100% of `recommendedApps`.
- **Base ISO Hygiene (`distro/`):** Built with `live-build` `--apt-recommends false` and zero third-party GUI bloat (`firefox`, `xterm`, and post-install `gparted` removed).

---

## 2. Modular Native App Distribution (`.deb` Pool)

Instead of bundling every native app into one monolithic `lithe-desktop` package, each optional native app is packaged as a standalone `.deb` that shares the preinstalled Electron/Vite runtime and `@shared/ui` library (keeping each app `.deb` around **50–300 KB**).

### Two-Tier Repository Layout
1. **Local Offline Pool (`/usr/share/lithe/repo/`):**
   - Shipped inside the ISO (~5 MB total for the entire native suite) and indexed with `apt-ftparchive` (`Packages.gz`).
   - Registered via `/etc/apt/sources.list.d/lithe-local.sources` (`Trusted: yes`) so users can install or uninstall any optional native app (`apt install lithe-mail`, `apt purge lithe-calendar`) completely offline.
   - Core desktop packages (`lithe-shell`, `lithe-settings`, `lithe-store`, `lithe-terminal`, `lithe-iris`) are marked protected so the desktop session cannot be broken accidentally.
2. **Online Mirror (`https://repo.litheos.org/debian trixie main`):**
   - Signed APT repository (`Signed-By: /etc/apt/keyrings/lithe-archive-keyring.gpg`) delivering new native apps and updates via standard `apt upgrade` and **App Store**.

---

## 3. Native App Store (`lithe-store`)

**App Store** provides a fast, zero-daemon native UI over three package sources:

1. **LitheOS Apps:**
   - Reads `/usr/share/lithe/repo/` and the online Lithe APT repo to install, update, or remove first-party apps (**Mail**, **Calendar**, **Contacts**, **Notes**, **Tasks**, **Passwords**, **Focus**, **Voice**, **Reader**, **Preview**, **Browser**, **Clipboard**, **Monitor**, **LitheDrop**, **ScreenSnap**, **Vault**, **Lithe Shortcuts**).
2. **Edition Bundles:**
   - Exposes the `recommendedApps` manifests from `Gaming`, `Pro`, and `Max` so users who checked **"Install empty"** during setup can cherry-pick individual tools (e.g., Steam + GameMode, or VS Code + Docker) later with one click.
3. **Linux Catalog (`apt` & `flatpak`):**
   - Queries local AppStream metadata (`appstreamcli` + Flathub AppStream index) to search, install, and update standard Debian `trixie` packages and Flatpaks without opening a terminal.

### IrisAI Store Integration
- Exposes `store:search`, `store:install`, `store:remove`, and `store:update-all` over IPC so Iris can install or uninstall native apps, Edition Bundle items, or third-party packages on request (respecting the user's decoupled Iris permission policy).