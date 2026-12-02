# LitheOS Native App Suite & Personal Graph Architecture

This document defines the first-party application ecosystem for **LitheOS** and the shared **Personal Graph & App Intents** layer that enables **IrisAI** to act as a deeply integrated, local-first personal assistant across all native apps.

---

## 1. Core Architectural Layer: Personal Graph & App Intents

Rather than having IrisAI scrape raw files on disk for every app, native LitheOS applications donate structured metadata into a single local SQLite + FTS5 database (`~/.local/share/lithe/personal-graph.db`) and expose standardized IPC action hooks.

### Key Components
1. **App Entities (Structured Read Context):**
   - Native apps write lightweight entity records (`Email`, `Event`, `Task`, `Note`, `Contact`, `Snippet`, `Transcript`, `ScreenshotOCR`, `FeedItem`) into SQLite FTS5 on save.
   - Iris queries this index on demand in `<10 ms` on CPU before invoking any local LLM (`llama-server`), preserving GPU VRAM and avoiding background indexing overhead.
2. **App Intents (Cross-App Actions):**
   - Each app registers typed IPC handlers (`open`, `search`, `create`, `summarize`, `draft`) so Iris can chain actions across apps in a single turn (e.g., *"Find my flight confirmation in Mail and add it to Calendar"*).
3. **Onscreen Awareness:**
   - The active window broadcasts a minimal context snapshot (focused app ID, open document path, active thread/URL, or selected text) over IPC so commands like *"Summarize this"* or *"Reply saying Thursday works"* require zero copy-pasting.
4. **Decoupled Per-App Permissions:**
   - Each app namespace maps to a dedicated toggle in **IrisAI → Permissions** and **Settings → Iris AI** (`Allow` / `Ask` / `Block`), completely independent of the OS Security Level (`0–5`) when *"Iris follows security level"* is switched off.

---

## 2. Complete Native App Catalog

### Core System (Essential / Protected)
| App Name | Package ID | Purpose & IrisAI Integration |
| :--- | :--- | :--- |
| **IrisAI** | `lithe-iris` | Local AI assistant, `<1 ms` deterministic **Iris Pulse** command router, `LITHE + Space` Spotlight integration, `"Hey Iris"` voice wake (`whisper.cpp`), and daily **IrisSummary** briefing engine. |
| **App Store** | `lithe-store` | Unified software manager bridging local offline `.deb` packages, Edition Bundles, Debian `apt`, and Flatpak (`flathub`). Responds to Iris install/remove commands. |
| **Settings** | `lithe-settings` | System configuration, OS Security Levels (`0–5`), hardware toggles, and synced IrisAI permission controls. |
| **Files** | `lithe-files` | Native file manager with `@` context attachment hooks for IrisAI and spacebar **Preview** integration. |
| **Terminal** | `lithe-terminal` | Hardware-accelerated native terminal emulator (`xterm.js`), registered as `x-terminal-emulator` so legacy `xterm` is never needed. |
| **Installer** | `lithe-installer` | First-boot setup wizard with edition selection (`Light`, `Gaming`, `Pro`, `Max`) and the **"Install empty"** toggle. |

---

### Personal & Communication (Modular `.deb` Suite)
| App Name | Package ID | Purpose & IrisAI Integration |
| :--- | :--- | :--- |
| **Mail** | `lithe-mail` | Unified IMAP/Gmail/Outlook client with local SQLite FTS5 indexing. Automatically extracts receipts, tracking numbers, and dates so Iris can answer questions like *"Did my Gamersupps order ship?"* |
| **Calendar** | `lithe-calendar` | Local-first calendar supporting CalDAV, Google, and iCloud sync. Cross-references schedules with Mail deliveries and Tasks. |
| **Contacts** | `lithe-contacts` | Local vCard address book synced with Mail senders so Iris resolves names and nicknames automatically. |
| **Notes** | `lithe-notes` | Fast Markdown scratchpad stored as plain `.md` files + FTS5 index, serving as Iris's searchable long-term personal memory. |
| **Tasks** | `lithe-tasks` | Smart reminder lists (`Today`, `Scheduled`, `Flagged`) with automatic action-item extraction from Mail and Notes. |
| **Passwords** | `lithe-passwords` | Encrypted vault (`Argon2id + XChaCha20-Poly1305`) and Passkey manager integrated with Secret Service D-Bus. **Security Boundary:** Only entry metadata (site/username) is exposed to Iris; plaintext passwords and private passkeys are strictly isolated. |

---

### Productivity & Media (Modular `.deb` Suite)
| App Name | Package ID | Purpose & IrisAI Integration |
| :--- | :--- | :--- |
| **Focus** | `lithe-focus` | Native alarms, world clocks, timers, and Pomodoro sessions with optional Do Not Disturb and Gaming Mode triggers. |
| **Voice** | `lithe-voice` | PipeWire audio and meeting recorder using the local `whisper.cpp` model for offline transcription and automatic bullet summaries saved to **Notes**. |
| **Reader** | `lithe-reader` | Offline RSS/Atom and read-it-later client with a local **FreeTube** subscription bridge (`~/.config/FreeTube/profiles.db` + YouTube XML feeds) powering **IrisSummary**. |
| **Preview** | `lithe-preview` | Instant spacebar file viewer (`QuickLook`) and lightweight PDF reader/annotator with onscreen context hooks for Iris. |
| **Browser** | `lithe-browser` | Optional lightweight native Chromium/Electron web shell so minimal installs do not require Firefox to be preinstalled. |

---

### System & Power Utilities (Modular `.deb` Suite)
| App Name | Package ID | Under-the-Hood Engine & IrisAI Integration |
| :--- | :--- | :--- |
| **Clipboard** | `lithe-clipboard` | Encrypted clipboard history with optional text-only window-title recall and auto-pruning. |
| **Monitor** | `lithe-monitor` | Activity Monitor and real-time CPU/GPU/VRAM telemetry (`/proc`, `nvidia-smi`, `systemd`). Enables Iris diagnostics (*"Which app is using my VRAM?"*). |
| **LitheDrop** | `lithe-drop` | AirDrop-style local Wi-Fi file, text, and link sharing (`localsend` / mDNS + HTTP over LAN) controllable via Iris voice/text commands. |
| **ScreenSnap** | `lithe-screensnap` | Screenshot and screen recorder (`maim` / `ffmpeg` + `tesseract-ocr`) that auto-indexes screenshot text into the Personal Graph for visual search. |
| **Vault** | `lithe-vault` | Time Machine-style system snapshots and backups wrapping `timeshift` / `borgbackup`, triggered automatically by Iris before risky system changes. |
| **Lithe Shortcuts** | `lithe-shortcuts` | Visual workflow and automation builder chaining **Iris Pulse** actions, app intents, and scheduled triggers (e.g., *"Dev Mode"* or morning **IrisSummary**). |

---

## 3. Daily Briefing Engine (`IrisSummary`)

**IrisSummary** runs at login or on a user-defined daily schedule (configured in **Lithe Shortcuts** or **IrisAI**) without requiring cloud accounts:
1. **Subscriptions & Feeds:** Reads local **FreeTube** channel IDs and **Reader** RSS/Atom feeds, fetches recent XML entries and optional `.vtt` captions, and summarizes key updates.
2. **Schedule & Deadlines:** Pulls today's events from **Calendar** and due/overdue items from **Tasks**.
3. **Priority Inbox:** Surfaces unread receipts, tracking updates, and flagged messages from **Mail**.
4. **Delivery:** Renders a single interactive desktop briefing card with one-click deep links (**Open in FreeTube**, **Open Mail**, **Snooze**) and optional spoken readout when voice replies are enabled.