# **Lithe OS — Complete Features & Quality-of-Life (QoL) Specification**

Lithe OS is designed to bridge the gap between Linux's raw power and the cohesive, effortless polish of a modern consumer operating system. Built on a rock-solid Debian foundation with a custom Electron and TypeScript desktop shell, Lithe eliminates manual terminal tinkering through intelligent, hardware-aware Quality-of-Life (QoL) features that adapt automatically to what you are doing—whether you are gaming at 240Hz, editing audio, writing code, or locking down your laptop on public Wi-Fi.

## **1\. Lithe Gaming Mode (Smart Performance & Display Automation)**

Inspired by Apple's Game Mode and SteamOS—but engineered for full desktop PCs—**Lithe Gaming Mode** automatically activates the instant any Steam, Proton, Lutris, Heroic, or native Linux game launches, and cleanly restores your desktop state the moment the game exits.

### **A. Dynamic Refresh Rate Switching (Max Hz in Game, Baseline Hz on Desktop)**

> * **Automatic Boost on Launch:** When a game starts, Lithe automatically switches your primary gaming monitor (or all connected high-refresh displays, per your preference) to its maximum supported refresh rate (e.g., 144Hz, 165Hz, 240Hz, or 360Hz).  
> * **Configurable Desktop Return Rate:** The moment the game closes, Lithe drops the display back down to **60Hz** (or a user-selected desktop baseline such as **90Hz** or **120Hz**) to cut idle GPU power draw, reduce coil whine, keep multi-monitor idle clocks low on NVIDIA/AMD cards, and extend laptop battery life.  
> * **Per-Monitor & Per-Game Overrides:** Users can set global rules in *Settings → Gaming Mode* (e.g., *"Boost Primary Monitor Only"* so a secondary Discord/YouTube monitor stays at 60Hz) or pin specific refresh rates for older games with physics tied to frame rate.

### **B. Zero-Lag Compositor, VRR & HDR Pipeline**

> * **Automatic Adaptive Sync (FreeSync / G-SYNC):** Lithe's Wayland compositor (labwc) automatically engages Variable Refresh Rate (adaptiveSync="fullscreen") only when a fullscreen game is active, preventing desktop brightness flicker while eliminating screen tearing in-game.  
> * **Competitive Low-Latency Tearing Toggle:** Optional toggle allowing immediate fullscreen scanout (allowTearing="fullscreen") for competitive shooters like Overwatch so frames hit the display with near-zero compositor latency.  
> * **One-Click Gamescope Upscaling & HDR:** Built-in launch wrapper support for Valve's gamescope microcompositor, enabling integer scaling, AMD FSR upscaling, frame-rate caps, and HDR output on games that normally struggle with multi-monitor Linux setups.

### **C. Automatic VRAM Handoff & Resource Prioritization**

> * **Iris AI VRAM Eviction:** If Iris AI is enabled, Gaming Mode immediately signals ollama/llama.cpp to unload active LLM weights from GPU VRAM when a game launches—freeing 100% of your graphics memory (vital on 8GB cards like the RTX 3070 Ti) and reloading Iris only after you exit the game.  
> * **CPU & I/O Priority Boost:** Automatically switches CPU governors to performance, applies thread priority renicing (renice \-10 via gamemoded), disables screen blanking/sleep timers, and pauses background Flatpak updates or local file indexing until gameplay finishes.  
> * **Automatic Do Not Disturb & Peripheral Profiles:** Mutes non-critical desktop notification pop-ups during fullscreen play and automatically switches steering wheel force-feedback profiles (Oversteer) or controller button mappings (input-remapper) per game.

\# Under the Hood: /etc/gamemode.ini \+ Lithe Display & VRAM Hook  
\[general\]  
renice=10  
ioprio=0  
inhibit\_screensaver=1

\[custom\]  
\# Triggered automatically when any Steam/Proton/Lutris game opens  
start=/usr/lib/lithe/gaming-mode-hook \--enter  
\# Triggered automatically when the game process exits  
end=/usr/lib/lithe/gaming-mode-hook \--exit

 

## **2\. The Lithe Desktop Shell & Visual Polish**

Instead of shipping a heavy legacy desktop environment, Lithe's custom Electron \+ TypeScript shell sits directly atop a lightweight compositor, delivering responsive animations and 24 live customization tokens.

> * **Dynamic Surface Polarity & 24-Token Live Theme Engine:** Switch instantly between **Obsidian** (deep OLED-friendly dark mode), **Alabaster** (crisp light mode), or **Auto** (shifts smoothly at local sunrise/sunset). Customize signature accent colors, 5 procedural wallpaper textures (*Matrix, Radial, Grid, Grain, Matte*), glass blur intensity, and window corner radius (4px sharp to 18px soft) with zero logouts or restarts.  
> * **Familiar Window Controls & Behavior:** Choose between **Lithe Pills**, macOS-style **Traffic Dots**, or minimal **Hairline** window buttons, and toggle between macOS-style (*Keep App Running in Dock*) or Windows-style (*Quit App on Close*) window behavior.  
> * **Universal Command Palette (LITHE / Super Key):** Press a single key anywhere to launch apps, search local files, convert currencies/units, run quick math, toggle system settings (Wi-Fi, Bluetooth, Security Level, Gaming Mode), or send a prompt directly to Iris.  
> * **Smart App Launcher Categorization:** On **Lithe Max** (which bundles Home, Gaming, Studio, and Pro apps together), the launcher automatically groups applications into clean category tabs so your app grid never feels bloated.  
> * **Multi-Monitor Workspace Memory:** Remembers which monitor and workspace each app belongs to—automatically restoring your window layout whenever you plug a laptop into an external desk dock.  
> * **Built-In Phone Continuity (KDE Connect Integration):** Displays your phone's battery percentage and notifications in the Lithe top bar, shares clipboard text bidirectionally between phone and PC, pauses media automatically during incoming phone calls, and lets you AirDrop-style send files over local Wi-Fi.

 

## **3\. Iris AI Assistant (Local, Private & Hardware-Aware)**

Iris is an optional, 100% local AI assistant bound strictly to 127.0.0.1. No voice recordings, screenshots, or prompts ever leave your machine—and Iris can be toggled off or completely uninstalled at any time.

> * **Hardware-Aware Automatic Model Sizing:** During installation, Lithe probes your RAM and GPU VRAM and selects the optimal quantized model:  
  * *Entry (1B–3B):* Sub-second OS commands, voice dictation, and quick text lookups on 8GB/CPU-only systems.  
  * *Mid-Range (7B–9B):* Multi-step routines, local document search, and active-window reasoning on 16GB RAM / 6GB–8GB VRAM systems.  
  * *Workstation (14B–32B+):* Live screen vision, deep code/log debugging, and edition co-piloting on 32GB+ RAM / 12GB+ VRAM rigs.  
> * **Multi-Monitor & Multi-App Voice Routines:** Say *"Hey Iris, open Overwatch on my main screen and Discord and YouTube on Chrome on my second screen"*—Iris decomposes the request into typed JSON tool calls, launches each app, and instructs the compositor to place each window on the exact target monitor.  
> * **System-Wide Offline Voice Dictation:** Hold a hotkey in any text field (browser, Discord, code editor, terminal) to dictate locally via whisper.cpp with instant punctuation and zero cloud latency.  
> * **Private Local File Search (Offline RAG):** Opt-in background indexing of \~/Documents, PDFs, and Markdown notes so you can ask natural questions about your own receipts, manuals, and notes completely offline.  
> * **"Ask About This Screen" & Crash Auto-Debugger:** On Mid-Range and Workstation tiers, highlight text or inspect the active window to summarize articles, extract tables to CSV, or automatically diagnose Steam Proton and journalctl errors with a one-click fix suggestion.

 

## **4\. Security Levels (0–5) & Consumer Protected Mode**

Lithe replaces complex Linux security administration with a single, transparent **Security Level Slider (Levels 0 through 5\)** in Settings, backed by a privilege-separated root daemon (lithe-securityd).

> * **Protected Mode by Default on Everyday Editions (Level 3):** On *Lithe Light* and *Lithe Home*, critical system directories (/usr, /boot) are mounted read-only and root privileges are restricted via scoped Polkit rules—making it virtually impossible for everyday users or malicious scripts to break the OS. Power users can flip the **"Unlock Full OS Access"** toggle in Settings anytime.  
> * **Tailored Defaults per Edition:** *Gaming* and *Studio* default to **Level 1 (Permissive)** so Proton, VR headsets, DKMS sim-wheel drivers, and real-time audio work seamlessly; *Pro* and *Max* default to **Level 2 (Standard)** with full AppArmor enforcement and hardened kernel flags.  
> * **Zero-Trust & Panic Lockdown Modes (Levels 4 & 5):**  
  * *Level 4 (High Security):* Enables **USBGuard** pop-up approval prompts whenever an unknown USB device is plugged in, enforces Linux Kernel Lockdown (integrity mode), enables DNS-over-TLS, and locks Iris into 100% offline mode.  
  * *Level 5 (Maximum Lockdown):* Blocks all new USB/Thunderbolt ports at the kernel level, unloads Bluetooth/webcam/mic drivers, locks kernel memory (confidentiality mode), switches the firewall to default-deny outbound, and unloads Iris completely.

 

## **5\. Edition-Specific Creator, Developer & Everyday QoL**

### **Lithe Studio (Creators, Musicians & 3D Artists)**

> * **Zero-Config Pro Audio Routing:** Pre-tuned pipewire-jack and real-time scheduling (rtkit) with a visual patchbay (qpwgraph) so MIDI controllers, audio interfaces, and DAWs work without buffer dropouts or manual limits.conf edits.  
> * **Per-App Audio Output Pinning:** Route browser audio to speakers while keeping Discord/OBS or your DAW pinned to studio headphones right from the top-bar audio mixer.  
> * **Color Management & Hardware Encoding:** Built-in ICC monitor profile loader (DisplayCAL/argyll) and pre-configured NVENC/VA-API hardware video acceleration in Kdenlive, OBS, and HandBrake.

### **Lithe Pro (Developers & Sysadmins)**

> * **Distrobox Instant Subsystems:** Run bleeding-edge Arch, Fedora, or Ubuntu containers seamlessly integrated into your home directory and app launcher without destabilizing Lithe's Debian base.  
> * **One-Click Containers & VMs:** Pre-configured Docker/Podman and QEMU-KVM \+ virt-manager virtualization stack with hardware IOMMU/passthrough readiness.  
> * **Quake-Style Drop-Down Terminal & SSH Key Agent:** Global hotkey to slide down a GPU-accelerated terminal (kitty/alacritty) over any window, with integrated SSH/GPG key unlocking on login.

### **Lithe Home & Lithe Light (Everyday & Low-Spec QoL)**

> * **Driverless Plug-and-Play Printing & Scanning:** Pre-configured CUPS and SANE discovery so network printers and scanners appear automatically without hunting for vendor drivers.  
> * **Automatic Compressed RAM (zram):** Doubles effective memory capacity on 4GB–8GB machines (especially on *Lithe Light*) using high-speed LZ4/Zstd in-memory compression rather than sluggish disk swap.

 

## **6\. System Reliability, Installer & Recovery QoL**

> * **Unified 7-Stage Installer with Guided Dual-Boot:** Features a drag-handle Windows/Lithe partition split slider, LUKS2 full-disk encryption, modular hardware add-on checkboxes (VR, Sim Wheels, Emulation, CAD, Kubernetes), and a live 24-token desktop preview before committing a single byte to disk.  
> * **Automatic Pre-Update Timeshift Snapshots:** Every time a system package update runs, an APT hook automatically creates a lightweight **Timeshift** snapshot—if an update or driver ever causes an issue, you can roll back to a working state in seconds from the desktop or GRUB boot menu.  
> * **Silent Security Patches & Sandboxed Apps:** Critical Debian security CVEs patch quietly in the background via unattended-upgrades, while everyday desktop apps update cleanly via Flathub without dependency conflicts.  
> * **Offline Built-In Documentation & One-Click Health Report:** Full Lithe OS documentation is bundled locally inside /usr/share/doc/lithe/ so troubleshooting guides remain accessible even when offline in Security Level 4 or 5, paired with a one-click anonymized diagnostic exporter in Settings.

 

## **7\. Feature Availability Matrix by Edition**

| Feature | Light | Home | Gaming | Studio | Pro | Max   |
| :---- | :---- | :---- | :---- | :---- | :---- | :---- |
| **24-Token Shell & Command Palette** | Included (Solid UI) | Included | Included | Included | Included | Included (+ Auto Groups) |
| **Dynamic Refresh Rate Gaming Mode** | Optional | Optional | **Built-In (Active)** | Optional | Optional | **Built-In (Active)** |
| **Iris Local AI Assistant** | Disabled | Opt-In | Opt-In (+ VRAM Handoff) | Opt-In | Opt-In | On by Default (Opt-Out) |
| **Default Security Level** | Level 3 (Protected) | Level 3 (Protected) | Level 1 (Permissive) | Level 1 (Permissive) | Level 2 (Standard) | Level 2 (Standard) |
| **Low-Latency PipeWire-JACK Audio** | Standard PipeWire | Standard PipeWire | Standard PipeWire | **Pro RT Audio** | Standard PipeWire | **Pro RT Audio** |
| **Distrobox, Containers & KVM VMs** | — | — | — | — | **Included** | **Included** |
| **Timeshift Auto-Snapshots & Offline Docs** | Included | Included | Included | Included | Included | Included |

