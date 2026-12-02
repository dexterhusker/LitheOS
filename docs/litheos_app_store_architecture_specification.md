# LitheOS App Store (`lithe-store`) Architecture & Specification

**App Store** (`apps/store/`, binary/package `lithe-store`) is the unified native software manager for **LitheOS**. It provides a fast, zero-background-daemon desktop interface for installing, updating, and removing software across four unified sources—without forcing users into a terminal or bundling heavy upstream stores like GNOME Software or KDE Discover.

---

## 1. Design Principles

1. **Zero Idle Daemon Overhead:** Unlike `gnome-software` or `packagekitd`, **App Store** runs on demand when opened (or briefly during a user-triggered update check) and exits cleanly, consuming **0 MB RAM** at idle.
2. **Offline-First Native Suite:** Every optional first-party LitheOS app ships as a lightweight standalone `.deb` inside `/usr/share/lithe/repo/`, allowing instant offline installation and removal right after boot.
3. **Edition-Aware Cherry-Picking:** Users who select **"Install empty"** during setup can install individual third-party tools from **Gaming**, **Pro**, or **Max** manifests at any time without switching editions.
4. **Core Desktop Protection:** Essential system components (`lithe-shell`, `lithe-settings`, `lithe-store`, `lithe-files`, `lithe-terminal`, `lithe-iris`) are marked protected so users cannot accidentally uninstall their desktop environment.
5. **IrisAI Native Integration:** Exposes clean IPC actions so **IrisAI** can search, install, update, or remove apps on command while respecting the user's decoupled Iris permission policy.

---

## 2. Four Unified Package Sources

| Tab / Source | Backing Mechanism | Scope & Behavior |
| :--- | :--- | :--- |
| **LitheOS Apps** | Local pool (`/usr/share/lithe/repo/`) + remote APT (`https://repo.litheos.org/debian trixie main`) | Installs, updates, or purges optional first-party apps (**Mail**, **Calendar**, **Contacts**, **Notes**, **Tasks**, **Passwords**, **Focus**, **Voice**, **Reader**, **Preview**, **Browser**, **Clipboard**, **Monitor**, **LitheDrop**, **ScreenSnap**, **Vault**, **Lithe Shortcuts**). Works 100% offline using the local `.deb` cache. |
| **Edition Bundles** | Shared edition manifests (`shared/editions.ts`) | Displays curated collections (`Gaming`, `Pro`, `Max`) with one-click **Install All** or per-app toggles (e.g., Steam, Lutris, GameMode, VS Code, Docker, Blender, OBS). |
| **Linux Catalog** | Debian 13 `trixie` (`apt` + AppStream) & `flatpak` (`flathub`) | Searchable catalog powered by local AppStream metadata (`/var/cache/swcatalog/` & Flathub AppStream XML/YAML). Shows source badge (`LitheOS`, `Debian APT`, or `Flatpak`), download size, and sandbox/permission summary. |
| **Updates & Installed** | `apt` + `flatpak` + local Lithe `.deb` index | Unified view of all installed apps, pending updates, available disk space, and optional **Purge app data** toggle when uninstalling. |

---

## 3. Repository & Packaging Plumbing

### A. Modular Native `.deb` Layout
Each optional native LitheOS app is built into a standalone Debian package (`lithe-<app>_<version>_amd64.deb`) that depends on the shared `lithe-runtime` (Electron/Vite shell + `@shared/ui`), keeping each individual app package between **50 KB and 300 KB**:
- `/usr/lib/lithe/apps/<app>/` — Compiled app bundle and assets.
- `/usr/share/applications/lithe-<app>.desktop` — Desktop launcher entry (picked up automatically by Spotlight and **Iris Pulse**).
- `/usr/share/metainfo/org.litheos.<app>.metainfo.xml` — AppStream metadata (icon, summary, screenshots, category) rendered by **App Store**.

### B. Local Offline Pool (`/usr/share/lithe/repo/`)
- Populated during ISO build (`distro/`) with all optional native LitheOS `.deb` packages (~5 MB total) and indexed via `apt-ftparchive packages . | gzip -9c > Packages.gz`.
- Registered via `/etc/apt/sources.list.d/lithe-local.sources`:
  ```text
  Types: deb
  URIs: file:/usr/share/lithe/repo
  Suites: ./
  Trusted: yes
  ```
- Gives offline and **"Install empty"** users immediate access to the full native app suite with zero internet connection.

### C. Remote Signed APT Mirror
- Registered via `/etc/apt/sources.list.d/lithe-remote.sources` with `Signed-By: /etc/apt/keyrings/lithe-archive-keyring.gpg` so `apt update` and **App Store** seamlessly pull newer versions of native apps when online.

---

## 4. Privilege Execution & Security Guardrails

1. **Privilege Separation (`pkexec` / `lithe-pkg-helper`):**
   - The `lithe-store` Electron renderer runs unprivileged as the normal user.
   - Package mutations (`install`, `remove`, `purge`, `update`, `upgrade`) execute through a narrow root helper (`/usr/libexec/lithe/lithe-pkg-helper`) authorized via Polkit (`org.litheos.store.manage-packages`) so users authenticate once per session rather than typing `sudo` repeatedly.
2. **Protected Core Packages:**
   - The helper maintains a hardcoded allow/deny guard rejecting removal of core system packages (`lithe-shell`, `lithe-settings`, `lithe-store`, `lithe-files`, `lithe-terminal`, `lithe-iris`, `xorg`, `openbox`, `network-manager`, `pipewire`).
   - Core apps appear in **Installed** with a `"Core System"` badge and their Uninstall button disabled.
3. **Safe Data Handling on Uninstall:**
   - Default **Uninstall** runs `apt-get remove -y <pkg>` (or `flatpak uninstall`), preserving user databases in `~/.local/share/lithe/<app>/` (e.g., local Mail, Notes, or Calendar data).
   - An explicit secondary **"Uninstall & Delete Data"** option runs `apt-get purge -y <pkg>` and removes the app's user data directory after confirmation.

---

## 5. IPC Contract & IrisAI Integration

### IPC Channels (`shared/ipc.ts` & `system/preload.ts`)
```ts
export type PackageSource = 'lithe' | 'edition' | 'apt' | 'flatpak';

export interface StoreAppEntry {
  id: string;
  packageName: string;
  name: string;
  summary: string;
  category: string;
  source: PackageSource;
  version: string;
  installedVersion?: string;
  installed: boolean;
  updateAvailable: boolean;
  coreProtected: boolean;
  downloadSizeBytes?: number;
  iconPath?: string;
}

export interface StoreProgressEvent {
  jobId: string;
  packageName: string;
  stage: 'resolving' | 'downloading' | 'installing' | 'removing' | 'done' | 'error';
  percent: number;
  message: string;
}
```
- `store:list` — Returns catalog entries merged across local `.deb` pool, Edition Bundles, `apt` AppStream, and `flatpak`.
- `store:search(query, filters)` — Fast indexed search across names, summaries, and keywords (`<25 ms`).
- `store:install(packageName, source)` — Queues installation and streams `StoreProgressEvent` updates.
- `store:remove(packageName, source, purgeData)` — Removes an unprotected package with optional data cleanup.
- `store:update-all()` — Updates all outdated `lithe`, `apt`, and `flatpak` packages.

### IrisAI Tools (`system/iris/`)
- **`iris:store-search` / `iris:store-install` / `iris:store-remove`:**
  - Allows natural requests such as *"Hey Iris, install Mail and FreeTube"* or *"Uninstall Calendar"*.
  - Governed by the user's decoupled Iris permission policy (`system_settings` / `install_apps`: `Allow`, `Ask`, or `Block`) and logged to the Iris audit ledger.
  - When set to `Ask` (default), Iris renders an inline confirmation card showing package name, source (`LitheOS`, `Debian APT`, or `Flatpak`), and download size before starting installation.

---

## 6. UI Layout & Localization

- **Layout:** Left sidebar navigation (**Discover**, **LitheOS Apps**, **Edition Bundles**, **Linux Catalog**, **Updates** with badge count, **Installed**) paired with a top search bar (`Ctrl+F`) and active download/install progress drawer.
- **Localization:** Full `en` (English), `es` (Spanish), and `ca` (Catalan) UI translations plus localized AppStream descriptions where available.
- **Personal Graph Hook:** Whenever a native LitheOS app is installed via **App Store**, its Personal Graph entity namespace and **IrisAI** per-app permission row automatically activate in **IrisAI → Permissions** and **Settings → Iris AI**.

---

## 7. Verification Checklist (`scripts/test-store.sh`)

- Verify `/usr/share/lithe/repo/Packages.gz` is valid and `apt-cache policy lithe-mail` resolves offline.
- Verify `lithe-pkg-helper` blocks removal of all protected Core System packages (`lithe-shell`, `lithe-settings`, `lithe-store`, `lithe-files`, `lithe-terminal`, `lithe-iris`).
- Verify installing and removing a modular native app (`lithe-notes` or `lithe-mail`) registers/unregisters its `.desktop` file cleanly without touching user data unless `purgeData` is passed.
- Verify `store:search` and `store:install` IPC handlers enforce Iris permission policy (`Allow` / `Ask` / `Block`) and write entries to the audit ledger.
- Verify `npm run typecheck` and `npm run build` pass cleanly with zero stray background processes after closing **App Store**.