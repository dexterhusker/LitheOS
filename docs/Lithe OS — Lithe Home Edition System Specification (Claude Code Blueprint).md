# **Lithe OS — Lithe Home Edition System Specification (Claude Code Blueprint)**

This specification defines the complete package manifest, system configuration, Protected Mode security posture, phone continuity, Iris assistant defaults, and installer contract for **Lithe Home** (lithe-home-meta). It is designed as a direct, deterministic reference for Claude Code when implementing Lithe Home across the installer, desktop shell, settings backend, and system daemons.

## **1\. Edition Identity & Declarative Runtime Contract**

**Lithe Home** is the flagship consumer daily-driver edition for everyday productivity, web browsing, media playback, printing/scanning, and smartphone integration. It ships with the full 24-token glassmorphic Lithe desktop shell, **Security Level 3 (Protected Mode)** by default to prevent accidental OS breakage, **Iris Pulse** enabled by default (opt-out), and full LLM-backed **Iris AI** available as an opt-in feature.

| Property | Canonical Value | Consuming Subsystem   |
| :---- | :---- | :---- |
| **Edition ID** | home | /etc/lithe/edition.json, Installer, Settings |
| **Root Metapackage** | lithe-home-meta (depends on lithe-base-meta) | APT / Stage 07 package installation |
| **Default Security Level** | Level 3 — Protected Mode (Unlockable) | lithe-securityd, Polkit, read-only /usr & /boot |
| **Iris Pulse (Non-LLM)** | opt-out (Enabled by default) | lithe-irisd (iris-pulse deterministic router) |
| **Full Iris AI (LLM Runtime)** | opt-in (Unchecked by default in Stage 04.3) | lithe-iris-meta, hardware-aware GGUF selector |
| **Shell Visual Defaults** | glassTransparency: "frosted", launcherGrouping: "flat" | lithe-shell 24-token theme engine |

### **Canonical /etc/lithe/edition.json Manifest**

`{`  
  `"edition": "home",`  
  `"displayName": "Lithe Home",`  
  `"metapackage": "lithe-home-meta",`  
  `"defaultSecurityLevel": 3,`  
  `"protectedMode": true,`  
  `"iris": {`  
    `"pulseDefault": "opt-out",`  
    `"llmPolicy": "opt-in",`  
    `"maxTier": "iris-27b"`  
  `},`  
  `"shell": {`  
    `"profile": "standard",`  
    `"defaultTransparency": "frosted",`  
    `"launcherGrouping": "flat",`  
    `"gamingModeAuto": false`  
  `},`  
  `"installedAddons": []`  
`}`

## **2\. Package Manifest (lithe-home-meta)**

lithe-home-meta extends lithe-base-meta with modern consumer applications across Debian APT and pre-installed Flathub Flatpaks:

| Functional Slot | Debian APT / Flatpak Packages | Integration & Default Behavior   |
| :---- | :---- | :---- |
| **Web & Email** | firefox (or org.mozilla.firefox), thunderbird | Registered as default x-scheme-handler/http(s) and mailto handlers |
| **Office & PDFs** | org.onlyoffice.desktopeditors (Flatpak), okular | Mapped to .docx/.xlsx/.pptx and .pdf MIME types |
| **Media Suite** | vlc (or io.github.celluloid\_player.Celluloid), rhythmbox, loupe | Integrates with Top Bar MPRIS media controls and Iris Pulse media commands |
| **Printing & Scanning** | cups, sane, simple-scan, system-config-printer, avahi-daemon | Driverless IPP Everywhere / AirPrint and eSCL network scanner discovery active out of the box |
| **Phone & Security** | kdeconnect, keepassxc (or com.bitwarden.desktop) | kdeconnectd bridges battery, notifications, clipboard sync, and file transfer into lithe-shell Top Bar |

## **3\. Optional Installer Add-On Metapackages (Stage 04.2)**

| Add-On Metapackage | Installer Checkbox Label | Included Packages & Post-Install Hooks   |
| :---- | :---- | :---- |
| lithe-addon-home-sync | Cloud Sync & Local Folder Backup | nextcloud-desktop, syncthing; enables user-level syncthing.service and opens local LAN discovery port 22000/tcp. |
| lithe-addon-home-books | E-Books & Sheet Music | calibre, musescore3 (or org.musescore.MuseScore Flatpak) |
| lithe-addon-home-media | Home Theater & Media Server Client | com.github.iwalton3.jellyfin-media-player (Flatpak) or kodi |
| lithe-addon-home-remote | Remote Desktop & Screen Support | com.rustdesk.RustDesk (Flatpak), remmina |

## **4\. Security Level 3, Phone Continuity & Iris Governance**

> * **Protected Mode Default (Level 3):** Like Lithe Light, Lithe Home mounts /usr and /boot read-only, restricts root escalation via Polkit rules (/etc/polkit-1/rules.d/10-lithe-security.rules), and enforces AppArmor profiles on browsers, Electron, and Iris. Users can install additional GUI applications cleanly via Flathub without root passwords, or flip *"Unlock Full OS Access"* in Settings to transition to Level 2 (Standard).  
> * **KDE Connect Firewall & Shell Bridge:** While Level 3 blocks unsolicited incoming WAN traffic, lithe-securityd permits RFC1918 local subnet traffic on ports 1714:1764/tcp and 1714:1764/udp so KDE Connect phone pairing, clipboard sync, incoming call media pause, and AirDrop-style file sharing work out of the box.  
> * **Iris Pulse (Opt-Out) & Iris AI (Opt-In):** **Iris Pulse** ships active out of the box for instant Spotlight toggles, app launches, timers, and system lookups. If the user checks *"Include Iris AI"* in Stage 04.3 (or enables it later in Settings), Stage 07 installs lithe-iris-meta and downloads the hardware-matched GGUF tier (Iris1B, Iris5B, Iris13B, or Iris27B+). Under Level 3, Iris tools are restricted to pre-approved UI/media controls and user-space document Q\&A.

## **5\. Automated Acceptance Criteria for Claude Code**

> 1. jq \-r '.edition' /etc/lithe/edition.json returns home, .iris.pulseDefault returns opt-out, and .iris.llmPolicy returns opt-in.  
> 2. lithe-securityctl get-level returns 3 and ufw status allows 1714:1764/udp and 1714:1764/tcp on RFC1918 LAN interfaces.  
> 3. systemctl is-active cups.service avahi-daemon.service returns active and flatpak list confirms org.onlyoffice.desktopeditors is installed.  
> 4. Sending "turn on night light" via IPC iris:route-fast succeeds in \< 1 ms via iris-pulse even when no GGUF weights are downloaded.