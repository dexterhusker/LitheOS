# **Lithe OS — Lithe Max Edition System Specification (Claude Code Blueprint)**

This specification defines the complete metapackage composition, categorized App Launcher architecture, opt-out Iris AI default behavior, combined Gaming/Studio/Pro/Home runtime hooks, and installer accordion layout for **Lithe Max** (lithe-max-meta). It is structured as an authoritative engineering reference for Claude Code.

## **1\. Edition Identity & Declarative Runtime Contract**

**Lithe Max** is the complete, all-in-one flagship edition for high-spec workstations and power users. It combines the core packages and capabilities of **Lithe Home \+ Lithe Gaming \+ Lithe Studio \+ Lithe Pro** into a single unified metapackage (explicitly excluding lithe-light-meta stripped-down packages), ships with **Full OS Access** under **Security Level 2 (Standard)**, enables both **Iris Pulse** and full LLM-backed **Iris AI** by default (**opt-out**), and activates Smart App Launcher Category Tabs in lithe-shell.

| Property | Canonical Value | Consuming Subsystem   |
| :---- | :---- | :---- |
| **Edition ID** | max | /etc/lithe/edition.json, Installer, Settings |
| **Root Metapackage** | lithe-max-meta (composes Home \+ Gaming \+ Studio \+ Pro) | APT / Stage 07 package installation |
| **Default Security Level** | Level 2 — Standard (Full OS Access \+ AppArmor enforce) | lithe-securityd (sudo, rtkit, docker, kvm, i386 enabled) |
| **Iris Pulse (Non-LLM)** | opt-out (Enabled by default) | lithe-irisd (iris-pulse deterministic router) |
| **Full Iris AI (LLM Runtime)** | opt-out (**Checked ON by default** in Stage 04.3) | lithe-iris-meta, Stage 07 hardware-matched GGUF download |
| **App Launcher Mode** | categorized (All \| Home \| Gaming \| Studio \| Dev \| System) | lithe-shell App Launcher component |

### **Canonical /etc/lithe/edition.json Manifest**

{  
  "edition": "max",  
  "displayName": "Lithe Max",  
  "metapackage": "lithe-max-meta",  
  "defaultSecurityLevel": 2,  
  "protectedMode": false,  
  "audioProfile": "pro-rt-jack",  
  "iris": {  
    "pulseDefault": "opt-out",  
    "llmPolicy": "opt-out",  
    "vramHandoffOnGameLaunch": true,  
    "ideAutoConfig": true,  
    "maxTier": "iris-27b"  
  },  
  "shell": {  
    "profile": "standard",  
    "defaultTransparency": "frosted",  
    "launcherGrouping": "categorized",  
    "gamingModeAuto": true,  
    "quakeTerminalHotkey": "Super+Grave"  
  },  
  "installedAddons": \[\]  
}

## **2\. Metapackage Composition & Deduplication Rules (lithe-max-meta)**

lithe-max-meta declares Debian Depends: on lithe-home-meta, lithe-gaming-meta, lithe-studio-meta, and lithe-pro-meta, while declaring Conflicts: lithe-light-meta so lightweight substitutes (abiword, gnumeric, mousepad) are never installed alongside OnlyOffice and VSCodium:

| Inherited Domain | Included Application & Runtime Stack | Launcher Category Tab   |
| :---- | :---- | :---- |
| **Home & Office** | firefox, thunderbird, OnlyOffice (Flatpak), okular, vlc, rhythmbox, loupe, cups, sane, kdeconnect, keepassxc | Home |
| **Gaming & Streaming** | Steam, ProtonUp-Qt, umu-launcher, wine \+ winetricks, Heroic, lutris, gamemode, gamescope, mangohud, goverlay, lact, Vesktop, obs-studio | Gaming |
| **Studio & Creation** | kdenlive, handbrake, pipewire-jack, qpwgraph, ardour, audacity, lsp-plugins, rtkit, blender, krita, gimp, inkscape, darktable, font-manager, argyll / displaycal | Studio |
| **Pro & Engineering** | VSCodium, git, build-essential, neovim, nodejs/npm, python3-pip/venv, kitty, zsh, tmux, btop, jq, ripgrep, fzf, docker.io, podman, distrobox, qemu-kvm, libvirt-daemon-system, virt-manager, wireguard, openvpn | Dev |

## **3\. Optional Installer Add-On Accordion (Stage 04.2)**

In Stage 04.2, selecting **Lithe Max** renders a four-section collapsible accordion containing all optional add-on metapackages from Home, Gaming, Studio, and Pro (all unchecked by default):

> * **Home Add-Ons:** lithe-addon-home-sync, lithe-addon-home-books, lithe-addon-home-media, lithe-addon-home-remote.  
> * **Gaming Add-Ons:** lithe-addon-gaming-vr, lithe-addon-gaming-simwheel, lithe-addon-gaming-emu, lithe-addon-gaming-stream, lithe-addon-gaming-mods.  
> * **Studio Add-Ons:** lithe-addon-studio-audio, lithe-addon-studio-cad, lithe-addon-studio-publish.  
> * **Pro Add-Ons:** lithe-addon-pro-cloud, lithe-addon-pro-db, lithe-addon-pro-netsec, lithe-addon-pro-datasci.

## **4\. Smart App Launcher Categorization & Opt-Out Iris AI**

> * **Categorized App Launcher (launcherGrouping: "categorized"):** When lithe-shell detects edition \=== "max" (or more than 35 installed GUI .desktop apps), the App Launcher renders a top pill bar (All, Home, Gaming, Studio, Dev, System) mapped via /etc/lithe/launcher-categories.json so the app grid remains clean and scannable.  
> * **Opt-Out Iris AI & Iris Pulse:** In Stage 04.3, both **Iris Pulse** and full LLM-backed **Iris AI** default to **ON (opt-out)** with the reassurance caption *"Runs locally • Can be uninstalled anytime"*. Unless unchecked by the user, Stage 07 installs lithe-iris-meta, downloads the hardware-matched GGUF tier (Iris1B, Iris5B, Iris13B, or Iris27B+), enables automatic VRAM eviction when Gaming Mode enters fullscreen, and pre-wires VSCodium's Continue extension to http\://127.0.0.1:11434/v1.  
> * **Unified User Group & Kernel Hooks:** Stage 07 configures i386 multiarch, adds the primary user to audio, video, docker, libvirt, and kvm, installs /etc/security/limits.d/99-lithe-realtime.conf, and enables gamemode \+ rtkit \+ libvirtd.

## **5\. Automated Acceptance Criteria for Claude Code**

> 1. jq \-r '.edition' /etc/lithe/edition.json returns max, .iris.llmPolicy returns opt-out, and .shell.launcherGrouping returns categorized.  
> 2. lithe-securityctl get-level returns 2 and id \-nG "\$USER" contains audio, video, docker, libvirt, and kvm.  
> 3. dpkg \-s lithe-max-meta succeeds while dpkg \-s lithe-light-meta fails (not installed).  
> 4. Both Gaming Mode VRAM handoff (/usr/lib/lithe/gaming-mode-hook) and IDE local AI config (\~/.continue/config.json) are active and verified.