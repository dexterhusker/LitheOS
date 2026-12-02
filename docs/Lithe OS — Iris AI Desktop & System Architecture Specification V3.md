# **Lithe OS — Iris AI Desktop & System Architecture Specification (V3)**

This document defines the complete product, user interface, deterministic fast-path router, local LLM inference backend, IDE integration, and privilege-separation architecture for **Iris AI** on Lithe OS. It introduces **Iris Pulse**—an ultra-lightweight, zero-LLM deterministic command engine for instant Siri-style OS control—alongside a multi-model LLM switcher (**Iris1B**, **Iris5B**, **Iris13B**, and **Iris27B+**), defines edition-specific opt-in/opt-out defaults across the Lithe OS family, aligns OS-level tool permissions with Lithe OS Security Levels (0–5), and integrates seamlessly with VS Code/VSCodium and Lithe Gaming Mode without bloating the base ISO.

## **1\. System Vision & Architectural Pillars**

Iris AI is designed as a 100% local, privacy-first system assistant bound strictly to loopback (127.0.0.1). Rather than forcing users to load heavy neural networks for simple desktop actions—or manage raw model weights, CLI flags, and separate IDE endpoints—Iris splits intelligence into a deterministic non-LLM reflex layer and an optional on-demand LLM reasoning layer, governed by six core architectural principles:

> 1. **Two-Tier Hybrid Intelligence (Iris Pulse \+ Local LLMs):** Routine device toggles, volume/brightness sliders, and application launches are handled in under 1 millisecond by **Iris Pulse**—a deterministic, non-LLM command router using \~50 KB of RAM and 0 MB of VRAM. Conversational Q\&A, document analysis, and code generation escalate cleanly to local GGUF models when installed.  
> 2. **Edition-Tailored Opt-In & Opt-Out Packaging:** No LLM weights are bundled on the live Lithe OS installation ISO. **Iris Pulse** (the non-LLM fast-path engine) is included by default (**opt-out**) across every Lithe OS edition except **Lithe Light** (where it is **opt-in**). Full LLM-backed **Iris AI** is **opt-out** in **Lithe Max**, **opt-in** in every other standard edition (Pro, Home, Studio, Gaming), and **disabled** in **Lithe Light**.  
> 3. **Branded Tiered Model Picker:** Inside the IrisAI desktop application, users switch effortlessly between **Iris1B**, **Iris5B**, **Iris13B**, and workstation-class **Iris27B+** tiers using a top-bar model selector pill modeled after modern cloud AI interfaces.  
> 4. **Unified OpenAI-Compatible Local Endpoint:** A single local inference router listening on http\://127.0.0.1:11434/v1 serves both the IrisAI desktop app and external developer tools (VS Code, VSCodium, terminal helpers) through stable virtual aliases.  
> 5. **Hardware-Aware Routing & VRAM Handoff:** At boot and during Stage 01 hardware probing, Iris reads total system RAM and discrete GPU VRAM to label models dynamically, pre-warm active selections, and automatically evict GPU weights the instant Lithe Gaming Mode launches a fullscreen game.  
> 6. **Privilege Separation via lithe-irisd:** Following the same security boundary as lithe-securityd, the desktop UI runs unprivileged while all OS actions, file mutations, and model lifecycle operations pass through a policy-enforced daemon governed by /etc/lithe/iris-policy.json.

## **2\. Lithe Edition Availability & Installer Defaults**

During Stage 04 (Feature & Component Selection) of the Lithe OS installer, Iris availability is configured automatically based on the target edition's hardware profile and bloat targets:

| Lithe OS Edition | Iris Pulse (Non-LLM Fast Path) | Full Iris AI (LLM Runtime & Tiers) | Installer Stage 04 / Stage 07 Behavior   |
| :---- | :---- | :---- | :---- |
| **Lithe Max** | **Opt-Out** (Enabled by default) | **Opt-Out** (Enabled by default) | Both Iris Pulse and the LLM inference runtime are pre-selected in Stage 04; Stage 07 downloads the recommended hardware-matched GGUF tier unless unchecked. |
| **Standard Editions** (Lithe Pro, Home, Studio, Gaming) | **Opt-Out** (Enabled by default) | **Opt-In** (Unchecked by default) | Iris Pulse ships active out of the box with zero weight downloads; users may opt into the LLM runtime during Stage 04 or later via the in-app Model Manager. |
| **Lithe Light** | **Opt-In** (Unchecked by default) | **Disabled** | LLM components are disabled to preserve ultra-low RAM/disk budgets; users may optionally enable Iris Pulse in Stage 04 or Settings for zero-overhead command routing. |

## **3\. Iris Pulse: Non-LLM Deterministic Fast-Path Engine**

**Iris Pulse** (iris-pulse) is a pure TypeScript/native deterministic command router embedded directly inside lithe-irisd. It executes high-frequency, "classic Siri-style" desktop operations without invoking a neural network, consuming \~50 KB of memory, 0 MB of VRAM, and resolving commands in **\< 1 ms** with zero hallucination risk.

### **3.1 Three-Stage Deterministic Routing Pipeline**

> 1. **Stage 1 — Compiled Regex Slot Extraction (\~0.05 ms):** Matches natural verb-noun-value commands using compiled regular expressions to extract strongly typed parameters for D-Bus and shared/ipc.ts handlers:  
   * **System Toggles:** Wi-Fi, Bluetooth, Dark/Light theme polarity, Night Light, Do Not Disturb, and Gaming Mode (e.g., "turn off bluetooth", "switch to light mode").  
   * **Numeric Sliders & Presets:** Display brightness, audio volume, refresh rate, and Security Level queries (e.g., "set volume to 65%", "brightness 40").  
   * **Utilities & Quick Lookups:** Local timers/alarms, arithmetic expressions, unit conversions, and real-time hardware telemetry readouts (CPU/GPU temp, VRAM free, battery percentage).  
> 2. **Stage 2 — Dynamic Fuse.js Application & Settings Registry (\~0.3 ms):** At daemon startup—and live via inotify watches on /usr/share/applications and \~/.local/share/applications—Iris Pulse indexes every installed .desktop entry alongside all toggleable Lithe OS Settings panels and synonym keywords (e.g., mapping "wallpaper", "accent", or "browser"). Using bit-parallel fuzzy matching (threshold: 0.3), it resolves misspellings and partial names (such as "opn termnal" or "display refresh") instantly.  
> 3. **Stage 3 — Escalation Gate & Graceful No-LLM Fallback (0 ms):** If an input does not match a deterministic rule or scores above the fuzzy confidence threshold (score \> 0.30), Iris Pulse routes the prompt to the active local LLM tier on 127.0.0.1:11434. On systems where the LLM runtime is not installed (such as default Standard editions or Lithe Light), Iris Pulse returns a crisp status message offering one-click installation of the LLM engine and a model tier.

### **3.2 Deterministic Siri-Style Response Templates**

When Iris Pulse handles an action, it bypasses token generation entirely and returns a concise, consistent confirmation string (e.g., *"Volume set to 65%."*, *"Switched to Dark Mode."*, or *"Opened Terminal."*). All Iris Pulse actions remain subject to the active Lithe OS Security Level (Levels 0–5) and are recorded in the lithe-irisd audit ledger.

## **4\. Branded Model Tier Matrix & Hot-Swap Lifecycle**

Above the deterministic **Iris Pulse** layer, the local inference engine (llama-server in router mode or Ollama with custom Modelfile aliases) maps branded LLM identifiers to quantized open-weight GGUF models downloaded on demand:

| Branded Tier | API / Router Alias | Engine & Footprint | Hardware Floor | Primary Workload & Latency   |
| :---- | :---- | :---- | :---- | :---- |
| **Iris Pulse** *(Non-LLM)* | iris-pulse | Regex \+ Fuse.js (\~50 KB RAM, 0 VRAM) | Any CPU (All Editions) | \< 1 ms deterministic OS settings toggles, sliders, app launches, timers, and system status queries. |
| **Iris1B** | iris-1b | 1B–3B (Q4\_K\_M, \~0.8–1.8 GB) | 8 GB RAM (CPU or iGPU) | Sub-second natural phrasing, Spotlight follow-ups, inline code ghost-text, and lightweight local tasks. |
| **Iris5B** | iris-5b | 5B–8B (Q4\_K\_M, \~3.5–4.9 GB) | 6 GB VRAM or 12 GB+ RAM | Balanced daily driver for multi-step desktop workflows, document summarization, and single-file coding. |
| **Iris13B** | iris-13b | 13B–14B (Q4\_K\_M, \~8.2–9.0 GB) | 10 GB+ VRAM or 16 GB+ System RAM | Deep reasoning, VS Code refactoring, unit test generation, and structured shell scripting. |
| **Iris27B+** | iris-27b | 27B–32B (Q4\_K\_M, \~16.5–19.8 GB) | 20 GB+ VRAM or 32 GB+ RAM | Workstation-grade multi-file architecture planning, complex debugging, and deep technical analysis. |

### **Dynamic Memory Management & Hot-Swapping Rules**

> * **Zero-Wake Fast-Path Execution:** Commands matched by **Iris Pulse** execute directly in lithe-irisd without waking llama-server or paging GGUF weights from disk into VRAM.  
> * **Pre-Warm on Dropdown Selection:** The moment a user clicks a different downloaded LLM tier in the IrisAI model picker, the frontend dispatches a zero-token warmup request (max\_tokens: 1\) so weights begin streaming from NVMe into VRAM/RAM while the user is still typing their prompt.  
> * **Immediate Eviction on Downgrade:** Switching from **Iris13B** down to **Iris1B** sends an explicit unload signal (keep\_alive: 0\) for the heavier model so graphics memory is freed immediately rather than waiting for an idle timeout.  
> * **Split-Residency Option (llama-swap):** On systems with 16 GB+ system RAM and a discrete GPU where multiple tiers are installed, **Iris1B** can remain pinned in system RAM for instant Spotlight natural-language queries while **Iris13B** loads on demand into GPU VRAM.  
> * **Gaming Mode VRAM Handshake:** When /usr/lib/lithe/gaming-mode-hook \--enter triggers on game launch, lithe-irisd suspends active GPU inference and flushes all LLM weights from VRAM while keeping **Iris Pulse** active for zero-VRAM overlay commands, restoring the previous LLM tier cleanly upon game exit.

## **5\. IrisAI Desktop Application & UI Views**

Built using Lithe OS's design token system (supporting Obsidian/Alabaster polarity, signature accent colors, native Lithe window chrome, and adjustable glass transparency), the IrisAI application consists of four primary views:

### **5.1 Main Chat Workspace & Model Picker Pill**

> * **Top-Bar Model Picker Pill:** Positioned prominently above the composer, displaying the active engine (e.g., Iris13B • GPU Ready, or Iris Pulse • Fast Path Only when no LLM weights are installed). Clicking opens a clean popover listing **Iris Pulse** alongside all LLM tiers with hardware compatibility badges (*Zero-VRAM*, *Instant*, *Balanced*, *Heavy — Uses 9.2 GB VRAM*, or *Exceeds Hardware*) and one-click **Download** buttons for tiers not yet stored locally.  
> * **Context & Workspace Attachments:** Drag-and-drop or @file / @folder / @terminal mentions allow users to attach local files, active window screenshots, or recent journalctl logs directly into the prompt context.  
> * **Interactive Tool Approval Cards:** Whenever Iris proposes a state-changing OS action (e.g., modifying a sysctl parameter, editing a config file, or installing a Flatpak), an inline confirmation card displays the exact command/diff with **Approve Once**, **Allow for Session**, and **Deny** controls.  
> * **Code & Artifact Drawer:** Multi-file code outputs, shell scripts, and system diagnostic reports open in a split-pane drawer with syntax highlighting, one-click copy, and a **Send to VS Code** action.

### **5.2 Global Quick Spotlight Overlay (LITHE \+ Space)**

> * **Iris-Pulse-First Command Routing:** Invoking Iris from the Universal Command Palette evaluates **Iris Pulse** first for sub-millisecond deterministic execution on system toggles (Wi-Fi, Bluetooth, Night Light, Theme, Security Level), app launches, timers, and quick math. Unmatched open-ended queries escalate automatically to the smallest installed LLM tier (such as **Iris1B**).  
> * **Seamless Escalation:** A single **Continue in IrisAI** button promotes any quick Spotlight query into a full persistent conversation thread with a heavier model tier.

### **5.3 Local Model & Hardware Manager**

> * **Live Telemetry Header:** Displays real-time GPU VRAM usage, system RAM headroom, active quantization format, Iris Pulse registry count, and tokens-per-second throughput.  
> * **Storage & Cache Management:** Shows disk space consumed in /var/lib/lithe/iris/models with resumable downloads, SHA-256 checksum verification, and one-click deletion of unused model tiers (returning seamlessly to Iris-Pulse-only mode without breaking desktop shortcuts).  
> * **Context Window & Offload Tuning:** Provides simple presets (*Default*, *Long Context 16k/32k*, *CPU-Only Safe Mode*) without exposing overwhelming raw GGUF flags.

### **5.4 OS Permissions & Audit Log**

> * **Capability Toggles:** Granular switches for File System Read, File System Write (scoped to \~/), System Settings D-Bus Control, Terminal Execution, and Screen Context, capped automatically by the active Lithe Security Level.  
> * **Immutable Action Ledger:** Chronological audit log of every tool call executed by either **Iris Pulse** or an LLM tier, including timestamp, engine/tier name, target path/service, and user approval status.

## **6\. IDE & Developer Integration (VS Code & VSCodium)**

When the user opts into the LLM-backed Iris AI runtime during installation (or enables it later) alongside coding tools, Lithe OS pre-configures open-source IDE extensions (such as Continue or Cline) to connect automatically to Iris without manual API key setup:

> * **Global Active-Model Sync (iris-active):** Alongside explicit aliases (iris-1b, iris-13b), the local router exposes a dynamic iris-active alias that always points to whichever LLM tier is currently selected in the IrisAI desktop app—or users can pin iris-1b for fast autocomplete while routing chat/refactoring to iris-13b.  
> * **Workspace-Scoped Tool Boundary:** IDE extensions connect to the inference endpoint only, keeping code-generation prompts isolated from lithe-irisd's privileged OS tools so coding sessions cannot accidentally modify system settings.

`{`  
  `"models": [`  
    `{`  
      `"title": "Iris Active (Synced with IrisAI)",`  
      `"provider": "openai",`  
      `"model": "iris-active",`  
      `"apiBase": "http://127.0.0.1:11434/v1",`  
      `"apiKey": "lithe-local"`  
    `},`  
    `{`  
      `"title": "Iris13B (Deep Code & Refactoring)",`  
      `"provider": "openai",`  
      `"model": "iris-13b",`  
      `"apiBase": "http://127.0.0.1:11434/v1",`  
      `"apiKey": "lithe-local"`  
    `}`  
  `],`  
  `"tabAutocompleteModel": {`  
    `"title": "Iris1B Fast Autocomplete",`  
    `"provider": "openai",`  
    `"model": "iris-1b",`  
    `"apiBase": "http://127.0.0.1:11434/v1",`  
    `"apiKey": "lithe-local"`  
  `}`  
`}`

## **7\. Security Level Governance (Levels 0–5) & Backend Contract**

Whenever the user changes the system Security Level in Settings, lithe-securityd atomically updates /etc/lithe/iris-policy.json and reloads lithe-iris.service. Neither **Iris Pulse** nor any LLM tier can escalate its permissions beyond the active level.

| Security Level | Iris Sandbox & AppArmor State | Permitted OS & Tool Actions (Iris Pulse \+ LLM Tiers)   |
| :---- | :---- | :---- |
| **Level 0 (Unrestricted)** | AppArmor complain mode; full local tool access | Unrestricted file, shell, and D-Bus tool execution without confirmation prompts. |
| **Level 1 (Permissive)** | Typed JSON tool schema enforced | Read/write in \~/, app launching, peripheral/display profiles; prompts on destructive deletes. |
| **Level 2 (Standard)** | Strict JSON allowlist; bound to 127.0.0.1 | Routine Iris Pulse UI toggles allowed; confirmation modal required before modifying system settings, running shell commands, or deleting files. |
| **Level 3 (Protected)** | AppArmor enforce; \~/.ssh & keyrings blocked | Pre-approved Iris Pulse UI and media controls only (brightness, volume, app launch); zero write access to system paths. |
| **Level 4 (High Security)** | AppArmor \+ auditd logging; zero network egress | 100% air-gapped local chat, document Q\&A, and offline Iris Pulse app launching only; model downloads and external lookups disabled. |
| **Level 5 (Lockdown)** | lithe-iris.service stopped and masked | All AI and Iris Pulse services, endpoints, and background daemons completely disabled until lowered from Level 5\. |

### **Desktop IPC & lithe-irisd Backend Contract**

| IPC Channel | Backend Tooling | Responsibility   |
| :---- | :---- | :---- |
| iris:route-fast | Iris Pulse (Regex \+ Fuse.js \+ inotify registry) | Evaluates deterministic OS toggles, sliders, and .desktop app launches in \< 1 ms before touching any LLM tier. |
| iris:list-models | /var/lib/lithe/iris/manifest.json \+ hardware probe | Returns Iris Pulse status, installed LLM tiers, download sizes, RAM/VRAM compatibility labels, and active model state. |
| iris:switch-model | llama-server / Ollama router \+ iris-active alias | Evicts previous heavy weights if needed, pre-warms selected tier, and updates global IDE alias. |
| iris:download-tier | curl / HF mirror \+ SHA-256 verifier | Streams quantized GGUF weights with pause/resume support and verifies cryptographic hashes. |
| iris:execute-tool | lithe-irisd \+ /etc/lithe/iris-policy.json \+ Polkit | Validates requested OS action against active Security Level, prompts for approval when required, and logs execution. |
| iris:vram-handoff | D-Bus signal from gaming-mode-hook | Immediately unloads GPU LLM weights upon game launch (leaving Iris Pulse active) and restores model state on exit. |

