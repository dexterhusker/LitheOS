# **Lithe OS — Lithe Light Edition System Specification (Claude Code Blueprint)**

This specification defines the complete package manifest, system configuration, privilege model, desktop shell defaults, Iris assistant integration, and installer contract for **Lithe Light** (lithe-light-meta). It is structured as an authoritative engineering reference for implementing the Lithe Light edition system across the Lithe OS installer, lithe-shell, lithe-securityd, and lithe-irisd.

## **1\. Edition Identity & Declarative Runtime Contract**

**Lithe Light** is the minimal, low-resource edition built for legacy PCs, low-RAM laptops (2 GB–8 GB RAM), and constrained hardware. Unlike the other five editions, it replaces heavy productivity suites with featherweight native GTK/Wayland apps, disables the LLM-backed Iris AI runtime entirely, makes **Iris Pulse** opt-in, and defaults the desktop shell to solid surfaces.

| Property | Canonical Value | Consuming Subsystem   |
| :---- | :---- | :---- |
| **Edition ID** | light | /etc/lithe/edition.json, Calamares/Installer, Settings |
| **Root Metapackage** | lithe-light-meta (depends on lithe-base-meta) | APT / Stage 07 package installation |
| **Default Security Level** | Level 3 — Protected Mode (Unlockable) | lithe-securityd, Polkit, read-only /usr & /boot |
| **Iris Pulse (Non-LLM)** | opt-in (Unchecked by default in Stage 04\) | lithe-irisd (iris-pulse deterministic router) |
| **Full Iris AI (LLM Runtime)** | disabled (Locked off in Stage 04 UI) | Installer Stage 04.3, /etc/lithe/iris-policy.json |
| **Shell Visual Defaults** | glassTransparency: "solid", animations: false | lithe-shell 24-token theme engine |

### **Canonical /etc/lithe/edition.json Manifest**

{  
  "edition": "light",  
  "displayName": "Lithe Light",  
  "metapackage": "lithe-light-meta",  
  "defaultSecurityLevel": 3,  
  "protectedMode": true,  
  "iris": {  
    "pulseDefault": "opt-in",  
    "llmPolicy": "disabled",  
    "maxTier": null  
  },  
  "shell": {  
    "profile": "light",  
    "defaultTransparency": "solid",  
    "launcherGrouping": "flat",  
    "gamingModeAuto": false  
  },  
  "installedAddons": \[\]  
}

## **2\. Package Manifest (lithe-light-meta)**

lithe-light-meta inherits lithe-base-meta (labwc, openbox, xorg, pipewire, pipewire-pulse, wireplumber, network-manager, bluez, blueman, flatpak, timeshift, gparted, fonts-inter, fonts-noto) and installs all packages with \--no-install-recommends:

| Functional Slot | Debian APT / Flatpak Packages | Notes & Default Configuration   |
| :---- | :---- | :---- |
| **Memory Swap** | systemd-zram-generator (or zram-tools) | Configured with zstd compression at /etc/systemd/zram-generator.conf |
| **Web Browser** | firefox-esr | Ships with /etc/firefox-esr/lithe-light.js low-RAM tab unloading policy |
| **File Manager** | pcmanfm | Registered as inode/directory default handler |
| **Terminal** | foot (Wayland), lxterminal (X11 fallback) | Bound to Command Palette and Super+Enter shortcut |
| **Office & Text** | abiword, gnumeric, mousepad, evince | Replaces LibreOffice/OnlyOffice to keep base ISO and RAM minimal |
| **Multimedia** | mpv, audacious, imv, ristretto | imv handles Wayland image viewing; ristretto handles X11 fallback |

## **3\. Optional Installer Add-On Metapackages (Stage 04.2)**

All optional add-ons are unchecked by default in Stage 04.2 and recorded into installedAddons inside /etc/lithe/edition.json when selected:

| Add-On Metapackage | Installer Checkbox Label | Included Packages & Post-Install Hooks   |
| :---- | :---- | :---- |
| lithe-addon-light-print | Printing & Scanning | cups, system-config-printer, simple-scan, avahi-daemon; enables cups.socket (socket-activated) and adds user to lpadmin & scanner groups. |
| lithe-addon-light-net | Lightweight File Transfer & Torrents | transmission-gtk, filezilla |
| lithe-addon-light-dev | Lightweight Coding Tools | geany, git |

## **4\. Security Level, Protected Mode & Iris Rules**

> * **Default Security Level 3 (Protected Mode):** lithe-securityd initializes /var/lib/lithe/security-level to 3\. Critical system paths (/usr, /boot) are mounted read-only, /proc uses hidepid=2, AppArmor enforces profiles on firefox-esr and lithe-shell, and standard users rely on Polkit rules in /etc/polkit-1/rules.d/10-lithe-security.rules for Wi-Fi, Bluetooth, Flatpak installs, and updates. Flipping *"Unlock Full OS Access"* in Settings transitions the system to Level 2 (Standard).  
> * **Iris Pulse vs. Iris AI LLM Policy:** Stage 04.3 renders the LLM toggle disabled with the tooltip *"Disabled on Lithe Light to preserve memory"*. A secondary checkbox allows opting into **Iris Pulse** (iris-pulse deterministic Regex \+ Fuse.js command router). If enabled, lithe-irisd runs strictly in fast-path mode and never exposes 127.0.0.1:11434 or model download controls.  
> * **Simplified Settings Visibility:** In Protected Mode, raw kernel/sysctl editors and heavy GPU overclocking panels are hidden behind the Unlock Full OS Access gate, while the zram status indicator and Timeshift rollback panel remain visible.

## **5\. Automated Acceptance Criteria for Claude Code**

> 1. jq \-r '.edition' /etc/lithe/edition.json returns light and .iris.llmPolicy returns disabled.  
> 2. lithe-securityctl get-level returns 3 and findmnt \-n \-o OPTIONS /usr includes ro.  
> 3. dpkg \-s lithe-light-meta is installed while heavy packages (libreoffice-core, steam-installer, blender, docker.io, ollama) are absent.  
> 4. zramctl reports an active zstd swap device with priority 100\.