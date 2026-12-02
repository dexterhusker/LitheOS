# **Lithe OS — Edition Lineup & Package Specification**

Lithe is a multi-purpose, Debian-based operating system featuring a custom Electron and TypeScript desktop shell. Rather than maintaining six separate system images, every edition shares the same core Debian foundation and differs only by its base metapackage, system access level, and optional installer add-on checkboxes. Every edition except **Lithe Light** also includes an optional **"Include Iris?"** toggle during setup to install the integrated AI assistant.

## **Edition Overview**

| Edition | Best For | System Access | Iris Toggle | Optional Installer Add-Ons   |
| :---- | :---- | :---- | :---- | :---- |
| **Lithe Light** | Older or low-RAM PCs | Protected (Unlockable) | Disabled | Printing/Scanning, File Transfer, Lightweight Dev |
| **Lithe Home** | Everyday users | Protected (Unlockable) | Off by default (Opt-in) | Cloud Sync, E-Books/Music, Home Media, Remote Desktop |
| **Lithe Gaming** | PC gamers & streamers | Full Access | Off by default (Opt-in) | VR/OpenXR, Sim Wheels/HOTAS, Emulation, Game Streaming, Mod Managers |
| **Lithe Studio** | Creators & artists | Full Access | Off by default (Opt-in) | Synth/MIDI/Guitar, CAD/VFX/Game Dev, Publishing & Photo Cataloging |
| **Lithe Pro** | Developers & sysadmins | Full Access | Off by default (Opt-in) | Cloud/Kubernetes, Database/API GUIs, Network Security, Data Science |
| **Lithe Max** | All-in-one power users | Full Access | On by default (Opt-out) | All optional checkboxes from Home, Gaming, Studio, & Pro |

 

## **Shared Base (Included in Every Edition)**

Because the Electron \+ TypeScript UI acts as the desktop shell, no traditional desktop environment (like GNOME or KDE) is required. Every edition includes the following core Debian layer:

> * **Display & Compositor:** Minimal window manager/compositor (labwc or sway for Wayland; openbox \+ xorg for X11), mesa-utils, and base GPU drivers.  
> * **Audio & Networking:** pipewire, pipewire-pulse, wireplumber, network-manager, bluez, and blueman.  
> * **App Delivery & Media Codecs:** flatpak (with Flathub pre-enabled), unzip, p7zip-full, ffmpeg, and clean system fonts (fonts-inter, fonts-noto).  
> * **System Plumbing:** dbus (for Electron shell and Iris system controls), timeshift (system backups), gparted, curl, and wget.

 

## **Detailed Edition Breakdown & Optional Add-Ons**

Each edition installs its **Included Core** packages automatically, followed by an **Optional Extras** checklist during installation (all unchecked by default so users only install hardware drivers and niche tools they actually need).

### **1\. Lithe Light (Low-Spec & Minimal)**

Built for older hardware and low-RAM machines. Because Electron uses a baseline amount of memory, all bundled apps are intentionally featherweight. Ships in **Protected Mode** by default, and **Iris is disabled** to preserve RAM and CPU.

> * **Included — Memory Optimization:** zram-tools (compressed RAM swap for 4GB–8GB systems).  
> * **Included — Web:** firefox-esr (or a minimal Chromium build).  
> * **Included — Office & Text:** abiword (word processor), gnumeric (spreadsheets), mousepad (text editor), and evince (PDF viewer).  
> * **Included — Media:** mpv (video), audacious (music), and ristretto or imv (images).  
> * **Optional Add-On Checkboxes:**  
  * **\[ \] Printing & Scanning:** cups, system-config-printer, and simple-scan (kept out of the base image to save background RAM).  
  * **\[ \] Lightweight File Transfer & Torrents:** transmission-gtk and filezilla.  
  * **\[ \] Lightweight Coding Tools:** geany (fast, low-memory IDE) and git.

### **2\. Lithe Home (Flagship Daily Driver)**

The clean, out-of-the-box experience for everyday tasks, office work, and home use. Apps are chosen for modern interfaces that match Lithe's minimalist aesthetic, and the system ships in **Protected Mode** by default to prevent accidental breakage.

> * **Included — Web & Communication:** firefox and thunderbird (email and calendar).  
> * **Included — Office & Documents:** **OnlyOffice** (Flatpak — clean, modern UI) or libreoffice, plus okular (PDF reader/annotator).  
> * **Included — Media:** vlc or celluloid (video), rhythmbox (music), and loupe (image viewer).  
> * **Included — Home Utilities:** cups and sane (plug-and-play printing and scanning), kdeconnect (phone integration), and keepassxc or **Bitwarden** (password management).  
> * **Optional Add-On Checkboxes:**  
  * **\[ \] Cloud Sync & Local Folder Backup:** nextcloud-desktop and syncthing (peer-to-peer device sync).  
  * **\[ \] E-Books & Sheet Music:** calibre (e-book library manager) and musescore (sheet music reader/editor).  
  * **\[ \] Home Theater & Media Server Client:** **Jellyfin Media Player** (Flatpak) or kodi.  
  * **\[ \] Remote Desktop & Screen Support:** **RustDesk** (Flatpak) or remmina (RDP/VNC client).

### **3\. Lithe Gaming (Plug-and-Play Gaming)**

Configured to run both native Linux titles and Windows games seamlessly without manual tinkering. Ships with **Full OS Access**.

> * **Included — Proton & Windows Compatibility:** **Steam** (includes Valve's official Proton), **ProtonUp-Qt** or **ProtonPlus** (GUI for installing GE-Proton and custom builds), **umu-launcher** (runs non-Steam games through Proton with automatic fixes), and wine \+ winetricks.  
> * **Included — Game Launchers:** **Heroic Games Launcher** (Epic Games, GOG, Amazon) and **Lutris** (custom installs and emulators).  
> * **Included — Performance & Graphics:** gamemode, gamescope (microcompositor for scaling and HDR), mangohud \+ goverlay (performance overlay), vulkan-tools, mesa-vulkan-drivers (including 32-bit i386 multiarch libraries), and **LACT** or **CoreCtrl** (GPU fan/power control).  
> * **Included — Social & Streaming:** **Vesktop** (Discord client with working Linux screen-share audio) and **OBS Studio**.  
> * **Optional Add-On Checkboxes:**  
  * **\[ \] VR Headset & OpenXR Support:** **WiVRn** (Flatpak — wireless PCVR streaming for Meta Quest & Pico with built-in xrizer/OpenComposite), **Envision** (OpenXR/Monado session manager), avahi-daemon (headset discovery), and steam-devices (udev rules for Valve Index, Vive, and VR controllers).  
  * **\[ \] Sim Racing Wheels & HOTAS Peripherals:** **Oversteer** (Flatpak \+ udev rules for Logitech, Fanatec, and Thrustmaster wheels), new-lg4ff (DKMS kernel module for full Logitech G29/G27/DFGT force feedback), and input-remapper (button/axis remapping and macros for wheels, pedals, and flight sticks).  
  * **\[ \] Retro Console Emulation Suite:** **RetroArch** (all-in-one retro frontend), **Dolphin** (GameCube/Wii), **PCSX2** (PS2), and **RPCS3** (PS3).  
  * **\[ \] Local Game Streaming (Host & Client):** **Sunshine** (self-hosted low-latency game streaming server) and **Moonlight** (moonlight-qt client for streaming to laptops, TVs, or handhelds).  
  * **\[ \] Modding Managers:** **r2modman** (mod manager for Unity/Steam titles) and **Limo** (native Linux mod manager).

### **4\. Lithe Studio (Content Creation, Audio, Video & Design)**

Designed for video editors, musicians, photographers, and 3D artists. Includes low-latency audio tuning, industry-standard open-source creative suites, and **Full OS Access**.

> * **Included — Video & Streaming:** kdenlive (video editing), **OBS Studio** (recording and streaming), and handbrake (video transcoding).  
> * **Included — Audio Production:** pipewire-jack (JACK audio compatibility), qpwgraph (visual audio routing), ardour (DAW), audacity (quick audio editing), lsp-plugins (audio effects), and rtkit (real-time audio scheduling).  
> * **Included — Graphics, Photo & 3D:** blender (3D modeling and rendering), krita (digital painting), gimp (image manipulation), inkscape (vector graphics), and darktable (RAW photo editing).  
> * **Included — Creative Utilities:** font-manager and argyll / **DisplayCAL** (monitor color calibration).  
> * **Optional Add-On Checkboxes:**  
  * **\[ \] Synths, MIDI & Virtual Guitar Rig:** carla (LV2/VST plugin host), lmms (electronic beat/synth workstation), hydrogen (drum machine), guitarix (virtual guitar amp), and musescore (sheet music notation).  
  * **\[ \] 3D CAD, Node VFX & Game Dev:** freecad (parametric 3D CAD), natron (node-based VFX compositing), and **Godot Engine** (2D/3D game engine).  
  * **\[ \] Print Publishing & Photo Cataloging:** scribus (desktop publishing/layout), rawtherapee (alternative RAW processor), and digikam (large photo archive manager).

### **5\. Lithe Pro (Developers & Technical Workstations)**

Tailored for software engineers, system administrators, and technical workflows, with clean access to modern toolchains, containers, and **Full OS Access**.

> * **Included — Coding & Runtimes:** **VSCodium** (or VS Code), git, build-essential, neovim, nodejs / npm, and python3-pip \+ python3-venv.  
> * **Included — Terminal & CLI Tools:** kitty or alacritty, zsh, tmux, btop, jq, ripgrep, and fzf.  
> * **Included — Containers & Virtualization:** docker.io (or podman), distrobox (lets users run newer Arch/Fedora packages inside Debian), qemu-kvm, libvirt-daemon-system, and virt-manager.  
> * **Included — Networking & Security:** wireguard, openvpn, and openssh-client.  
> * **Optional Add-On Checkboxes:**  
  * **\[ \] Cloud, Infrastructure & Kubernetes:** ansible, podman-compose, kubectl, and helm.  
  * **\[ \] Database & API GUI Clients:** **DBeaver Community** (Flatpak — SQL/NoSQL database manager) and **Bruno** (Flatpak — offline-first API client).  
  * **\[ \] Network Analysis & Security Auditing:** wireshark (packet analyzer), nmap (network scanner), and tcpdump.  
  * **\[ \] Local Data Science & ML Notebooks:** python3-jupyterlab, python3-numpy, and python3-pandas.

### **6\. Lithe Max (Complete All-in-One)**

The heaviest, no-compromise edition for high-spec machines that do everything. It is a single metapackage combining **Home \+ Gaming \+ Studio \+ Pro** (excluding the stripped-down Light apps like AbiWord) with **Full OS Access**.

> * **Optional Add-On Checkboxes:** Displays the combined optional checkboxes from **Home, Gaming, Studio, and Pro** (grouped by category and unchecked by default so hardware-specific drivers like VR or sim wheels are only installed if needed).  
> * **UX Note:** Because Max installs a large number of apps, the Electron app launcher should automatically group them into clean categories (*Home, Gaming, Studio, Dev*) to keep the interface uncluttered.

 

## **System Access & Protected Mode**

To keep everyday editions safe from accidental breakage while giving power users complete control, Lithe divides system permissions into two tiers:

### **Protected Mode (Lithe Light & Lithe Home)**

Provides built-in guardrails similar to macOS SIP or SteamOS so everyday users cannot accidentally break core system configurations:

> * **Restricted sudo & Polkit Rules:** The default user account operates without root privileges. Custom Polkit rules allow safe, everyday actions (Wi-Fi, Bluetooth, system updates, Flatpak app installs) through the Electron UI while keeping core system configs (/etc) off-limits.  
> * **Read-Only System Core:** Critical system directories (/usr, /boot) are mounted read-only (using overlayfs or OSTree). Apps install safely in user-space via Flatpak.  
> * **Simplified Settings UI:** Advanced system flags, kernel tweaks, and raw configuration editors are hidden in the Electron settings panel.  
> * **Unlockable Anytime:** Protected Mode is never a permanent lock. An **"Unlock Full OS Access"** toggle sits inside Settings behind the user's password and a clear warning (*"Enables administrator/root access. Only use if you know what you're doing."*) for edge cases like installing niche hardware drivers.

### **Full OS Access (Lithe Gaming, Studio, Pro, & Max)**

Unlocked out of the box with standard sudo privileges and full system access, which these editions require for GPU fan/power tuning (LACT/CoreCtrl), real-time audio scheduling (rtkit), containers (docker.io), and virtualization (qemu-kvm).  
 

## **Optional Toggle: "Include Iris?"**

Iris is never forced on any edition. Its default toggle behavior respects user control while showcasing the assistant on flagship setups:

> * **Lithe Light:** Disabled (unavailable to protect low-spec performance).  
> * **Lithe Home, Gaming, Studio, & Pro:** Off by default (opt-in).  
> * **Lithe Max:** On by default (opt-out — users can uncheck it before installing).  
> * **Installer UX Detail:** Display a clean, one-line reassurance note directly beneath the Iris toggle — *"Runs locally • Can be uninstalled anytime"* — so hesitant users feel comfortable opting in.

### **Hardware-Aware AI Model Selection**

When Iris is enabled, the installer automatically probes the PC's hardware (total RAM, dedicated GPU VRAM, and CPU capabilities) and downloads an appropriately sized local AI model so Iris stays responsive without choking the system:

| Hardware Tier | Detected Specs | Iris Model Profile   |
| :---- | :---- | :---- |
| **Entry / CPU-Only** | 8GB RAM or integrated graphics | Compact model (1B–3B quantized) for fast OS commands and light Q\&A |
| **Mid-Range** | 16GB RAM and/or 6GB–8GB GPU VRAM | Balanced model (7B–9B quantized) for strong reasoning and daily tasks |
| **High-End / Workstation** | 32GB+ RAM and 12GB+ GPU VRAM | Full-capability model (14B–32B+ quantized) for deep local workflows |

 

### **Iris Runtime & System Hooks**

> * **Local AI & Voice Stack:** ollama or llama.cpp (local LLM), whisper.cpp (speech-to-text), and piper (text-to-speech).  
> * **OS Automation & Control Hooks:** xdotool or ydotool (UI/input automation), playerctl (media playback control), brightnessctl (display brightness), and libnotify-bin (system notifications).

 

## **Packaging Strategy (Keeping Maintenance Simple)**

Instead of building and testing six separate ISO files, package each edition as a base Debian metapackage (e.g., lithe-home-meta, lithe-gaming-meta, lithe-studio-meta, lithe-pro-meta, and lithe-iris-meta) and each optional checkbox as a modular add-on metapackage (e.g., lithe-addon-vr, lithe-addon-simwheel, lithe-addon-emulation). Ship one unified installer (such as Calamares) where users pick their edition, check any optional extras, toggle Iris, and let the hardware check handle model selection automatically.