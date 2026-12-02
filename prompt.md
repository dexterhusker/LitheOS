Implement Batch 1 of the LitheOS native app suite and App Store based on the Personal Graph and App Store architecture specifications:

1. Shared Personal Graph & App Intents Layer (`shared/` & `system/`)
- Create a shared local SQLite + FTS5 indexing and query layer backed by `~/.local/share/lithe/personal-graph.db` so native apps can index structured entities (`Note`, `Task`, `TelemetrySnapshot`, `PreviewItem`, etc.) on save and query them quickly (<10 ms) without background indexing daemons or unnecessary GPU VRAM usage.
- Add standardized App Intent IPC handlers (`open`, `search`, `create`, `summarize`) and an active window / onscreen awareness snapshot (focused app ID, open document/item path or selection) so IrisAI can chain cross-app actions and context-aware commands cleanly.
- Wire each app/intent namespace into IrisAI's per-app permission system (`Allow` / `Ask` / `Block`) and audit ledger, independent of OS security level when decoupled.

2. LitheOS App Store (`apps/store/`, package `lithe-store`)
- Build the zero-idle-daemon App Store desktop app with navigation across Discover, LitheOS Apps, Edition Bundles, Linux Catalog, Updates, and Installed, plus search (`Ctrl+F`), active progress streaming, and full `en`, `es`, and `ca` localization.
- Support the unified package sources and IPC contract (`store:list`, `store:search`, `store:install`, `store:remove`, `store:update-all` and `StoreAppEntry` / `StoreProgressEvent` types): local `.deb` pool (`/usr/share/lithe/repo/`) + remote APT, Edition Bundles (`shared/editions.ts`), Debian `apt` + AppStream, and Flatpak.
- Enforce privilege separation via a Polkit-authorized helper (`lithe-pkg-helper`), protect core system packages (`lithe-shell`, `lithe-settings`, `lithe-store`, `lithe-files`, `lithe-terminal`, `lithe-iris`, etc.) from removal, preserve user data on normal uninstall with an explicit purge option, and expose `iris:store-search`, `iris:store-install`, and `iris:store-remove` tools governed by Iris permissions.
- Automatically activate a newly installed native app's Personal Graph namespace and IrisAI per-app permission controls.

3. Native App: Notes (`apps/notes/`, package `lithe-notes`)
- Build a fast Markdown scratchpad storing plain `.md` files and indexing them into the Personal Graph FTS5 database so IrisAI can search and read notes as long-term personal memory.
- Register App Intents for creating, searching, opening, and summarizing notes.

4. Native App: Tasks (`apps/tasks/`, package `lithe-tasks`)
- Build a local task and reminder app with smart views (`Today`, `Scheduled`, `Flagged`), completion/due-date management, and Personal Graph sync.
- Support creating/extracting tasks from notes or IrisAI commands and chaining actions across apps.

5. Native App: Monitor (`apps/monitor/`, package `lithe-monitor`)
- Build an Activity Monitor and system telemetry view reading `/proc`, `systemd`, and `nvidia-smi` for live CPU, RAM, process, and GPU/VRAM usage (including per-process GPU memory visibility).
- Expose IrisAI telemetry/diagnostic queries (such as checking processes and VRAM usage).

6. Native App: Preview (`apps/preview/`, package `lithe-preview`)
- Build a lightweight instant file viewer and PDF reader/annotator designed for quick inspection (including spacebar/Files integration) that reports active document context to the Personal Graph / IrisAI.

7. Packaging & Verification
- Structure modular app packaging metadata (`.desktop` entries, AppStream metainfo, and standalone `.deb` / build scripts where applicable) and add verification coverage/scripts.
- Run `npm run typecheck` and `npm run build` and ensure all checks pass cleanly.