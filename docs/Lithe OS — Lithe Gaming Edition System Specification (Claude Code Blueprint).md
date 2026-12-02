# **Lithe OS — Lithe Gaming Edition System Specification (Claude Code Blueprint)**

This specification defines the complete package manifest, Proton/Wine runtime environment, compositor VRR/tearing pipeline, dynamic refresh-rate Gaming Mode daemon hooks, VRAM handoff contract for Iris AI, and installer options for **Lithe Gaming** (lithe-gaming-meta). It is structured as an implementation-ready blueprint for Claude Code.

## **1\. Edition Identity & Declarative Runtime Contract**

**Lithe Gaming** is engineered for native Linux games, Steam Proton, Windows launchers, VR headsets, and game streaming. It ships with **Full OS Access** under **Security Level 1 (Permissive)** so Wine/Proton ptrace debugging, DKMS peripheral kernel modules, GPU fan/power tuning, and LAN game streaming work with zero friction.

| Property | Canonical Value | Consuming Subsystem   |
| :---- | :---- | :---- |
| **Edition ID** | gaming | /etc/lithe/edition.json, Installer, Settings |
| **Root Metapackage** | lithe-gaming-meta (depends on lithe-base-meta \+ i386 multiarch) | APT / Stage 07 package installation |
| **Default Security Level** | Level 1 — Permissive (Full OS Access) | lithe-securityd (yama.ptrace\_scope=1, DKMS allowed, LAN gaming ports open) |
| **Iris Pulse (Non-LLM)** | opt-out (Enabled by default) | lithe-irisd (zero-VRAM overlay toggles during gameplay) |
| **Full Iris AI (LLM Runtime)** | opt-in (Unchecked by default; auto VRAM handoff enabled) | gaming-mode-hook → iris:vram-handoff |
| **Lithe Gaming Mode** | built-in (Active automatically on game launch) | gamemoded, labwc adaptiveSync, /usr/lib/lithe/gaming-mode-hook |

### **Canonical /etc/lithe/edition.json Manifest**

{  
  "edition": "gaming",  
  "displayName": "Lithe Gaming",  
  "metapackage": "lithe-gaming-meta",  
  "defaultSecurityLevel": 1,  
  "protectedMode": false,  
  "iris": {  
    "pulseDefault": "opt-out",  
    "llmPolicy": "opt-in",  
    "vramHandoffOnGameLaunch": true,  
    "maxTier": "iris-27b"  
  },  
  "shell": {  
    "profile": "standard",  
    "defaultTransparency": "frosted",  
    "launcherGrouping": "flat",  
    "gamingModeAuto": true  
  },  
  "installedAddons": \[\]  
}

## **2\. Package Manifest (lithe-gaming-meta)**

During Stage 07, before installing lithe-gaming-meta, the installer MUST execute dpkg \--add-architecture i386 && apt-get update so 32-bit Vulkan/Mesa and Steam runtime dependencies resolve cleanly:

| Functional Slot | Debian APT / Flatpak Packages | Integration & Default Behavior   |
| :---- | :---- | :---- |
| **Proton & Compatibility** | steam-installer (or com.valvesoftware.Steam), wine, winetricks, umu-launcher, net.davidotek.pupgui2 (ProtonUp-Qt) | Enables Steam Play compatibility across all titles; ProtonUp-Qt manages custom GE-Proton builds |
| **Game Launchers** | com.heroicgameslauncher.hgl (Heroic Flatpak), lutris | Configured to auto-wrap launches with gamemoderun |
| **Graphics & Performance** | gamemode, gamescope, mangohud, goverlay, vulkan-tools, mesa-vulkan-drivers, mesa-vulkan-drivers:i386, lact (or corectrl) | /etc/gamemode.ini invokes /usr/lib/lithe/gaming-mode-hook on start/exit |
| **Social & Streaming** | dev.vencord.Vesktop (Flatpak), obs-studio | Vesktop provides Wayland screen-share with per-app PipeWire audio |
| **Everyday Baseline** | firefox, kitty, thunar, loupe, vlc | Clean browser, terminal, file manager, and media defaults |

## **3\. Optional Installer Add-On Metapackages (Stage 04.2)**

| Add-On Metapackage | Installer Checkbox Label | Included Packages & Post-Install Hooks   |
| :---- | :---- | :---- |
| lithe-addon-gaming-vr | VR Headset & OpenXR Support | io.github.wivrn.wivrn (Flatpak), Envision (OpenXR/Monado), avahi-daemon, steam-devices; opens UDP/TCP port 9757 in UFW. |
| lithe-addon-gaming-simwheel | Sim Racing Wheels & HOTAS Peripherals | io.github.berarma.Oversteer (Flatpak), new-lg4ff-dkms, input-remapper; installs udev wheel rules and adds user to input group. |
| lithe-addon-gaming-emu | Retro Console Emulation Suite | org.libretro.RetroArch, org.DolphinEmu.dolphin-emu, net.pcsx2.PCSX2, net.rpcs3.RPCS3 (Flatpaks) |
| lithe-addon-gaming-stream | Local Game Streaming (Host & Client) | dev.lizardbyte.app.Sunshine (Flatpak), com.moonlight\_stream.Moonlight (Flatpak); allows LAN ports 47984:48010 in UFW. |
| lithe-addon-gaming-mods | Modding Managers | r2modman, io.github.limo\_app.limo (Flatpak) |

## **4\. Lithe Gaming Mode Pipeline & VRAM Handoff Contract**

Whenever any Steam, Proton, Lutris, Heroic, or native game launches, gamemoded invokes /usr/lib/lithe/gaming-mode-hook \--enter, which executes four deterministic actions and reverses them cleanly upon \--exit:

> 1. **Dynamic Display Refresh Boost:** Queries connected outputs via wlr-randr / D-Bus and switches the primary display (or all configured displays) from the desktop baseline (60 Hz / 90 Hz / 120 Hz) to its maximum EDID refresh rate (e.g., 144 Hz, 240 Hz, 360 Hz).  
> 2. **Compositor VRR & Tearing Handshake:** Configures labwc with adaptiveSync="fullscreen" (and optional allowTearing="fullscreen" when enabled in Settings → Gaming Mode).  
> 3. **Iris AI VRAM Eviction (iris:vram-handoff):** Emits D-Bus signal org.lithe.Iris1.VramHandoff(true) to lithe-irisd. If any local LLM tier (Iris1B–Iris27B+) is loaded in GPU VRAM, lithe-irisd immediately unloads it (keep\_alive: 0\) to free 100% of VRAM while keeping zero-VRAM **Iris Pulse** active for overlay commands. On game exit, the prior LLM tier is restored.  
> 4. **Focus & Background Throttling:** Engages Do Not Disturb notifications, sets CPU governor to performance, applies renice \-10 and ioprio 0, and pauses unattended APT/Flatpak background updates until gameplay ends.

## **5\. Automated Acceptance Criteria for Claude Code**

> 1. jq \-r '.edition' /etc/lithe/edition.json returns gaming and .shell.gamingModeAuto returns true.  
> 2. lithe-securityctl get-level returns 1 and sysctl \-n kernel.yama.ptrace\_scope returns 1\.  
> 3. dpkg \--print-foreign-architectures includes i386 and vulkaninfo \--summary succeeds.  
> 4. Running /usr/lib/lithe/gaming-mode-hook \--enter emits the VRAM handoff D-Bus signal and transitions active refresh rate to maximum display Hz.