# **Lithe OS — Installer UX & Flow Architecture Specification**

This document audits the current 5-stage installer prototype (originally built under the working name *Axis OS*) and defines the complete **7-stage production installer flow for Lithe OS**. It resolves the missing physical disk partitioning controls, integrates Edition/Add-On/Iris AI selection, aligns security and user account settings with Debian, and eliminates premature disk writes during setup.

## **1\. Audit of Current Prototype & Key Architectural Fixes**

The visual design system (dark dot-matrix canvas, clean pill steppers, live geolocation map, interactive keyboard tester, and real-time 24-token desktop preview) is strong and cohesive. However, moving from a virtual/mock root prototype to a real bare-metal and dual-boot Debian installer requires five critical structural fixes:

> 1. **Real Physical Disk & Partition Management (Fixing Stage 03):** The current *03 Volume* screen only lets users type a volume label for a virtual root (MockOS/System\_Root) and pick between two placeholder app bundles. It must be replaced with real physical drive detection (/dev/nvme0n1, /dev/sda), three partitioning modes (**Erase Disk**, **Install Alongside Windows**, and **Manual Partitioning**), and a **LUKS2 Full-Disk Encryption** option.  
> 2. **Dedicated Edition, Add-Ons & Iris AI Stage:** Choosing between *Lithe Light, Home, Gaming, Studio, Pro,* and *Max*, checking optional hardware packs (VR, Sim Wheels, Emulation, etc.), and toggling *Iris AI* with automatic RAM/VRAM model sizing should be separated from disk partitioning into its own dedicated stage.  
> 3. **Non-Destructive Staged Commits:** Currently, Stage 03 requires clicking *"Format & Write Virtual Root"* and Stage 04 requires clicking *"Create User & Write Preferences"* before the user even reaches the Final Review screen. In a real OS installer, **zero changes may be written to disk until the user clicks "Install Lithe OS" on the Final Review screen**.  
> 4. **Early Network Connection & GPU/UEFI Diagnostics:** Connecting to Wi-Fi or Ethernet must happen in Stage 01 so the installer can download the hardware-matched Iris AI model and optional add-on packages during installation. Stage 01 diagnostics must also detect dedicated GPU VRAM and UEFI/Secure Boot status.  
> 5. **Branding, Font & Linux Path Alignment:**  
   * Replace all remaining Axis OS labels, the AXIS keycap on the keyboard tester, and Axis Pills window controls with **Lithe OS**, **LITHE**, and **Lithe Pills**.  
   * Bundle fonts-noto-cjk in the live ISO environment (Japanese currently renders as missing-glyph tofu boxes on the language screen).  
   * Update macOS-style preview paths (/Users/user, /System, /Applications) to real Linux FHS paths (/home/user, /, /boot/efi).

 

## **2\. Recommended 7-Stage Installer Sequence**

| Stage | Screen Title | Sub-Tabs | Purpose & Status   |
| :---- | :---- | :---- | :---- |
| **01** | **Welcome & System Check** | None (Single view \+ Wi-Fi drawer) | *Updated from 01 Overview.* Probes CPU, RAM, GPU VRAM, storage drives, UEFI/Secure Boot, and connects Wi-Fi/Ethernet. |
| **02** | **Region & Input** | 02.1 Language · 02.2 Region & Formats · 02.3 Keyboard | *Retained & polished.* Live locale switch, dot-matrix timezone map, 24h/date/unit formats, and interactive keyboard tester. |
| **03** | **Disks & Partitioning** | 03.1 Guided Setup · 03.2 Manual Partitions | *Replaces mock 03 Volume.* Target drive selector, Erase Disk, Dual-Boot Alongside Windows slider, full partition editor, and LUKS2 encryption. |
| **04** | **Edition & Iris AI** | 04.1 Edition · 04.2 Optional Extras · 04.3 Iris AI | *New Stage.* Pick Light/Home/Gaming/Studio/Pro/Max, check modular add-on packs, and configure hardware-aware Iris AI. |
| **05** | **Identity & Workspace** | 05.1 Account & Security · 05.2 Aesthetics · 05.3 Shell | *Updated from 04 Identity.* Adds UNIX password, device hostname, Security Level (0–5) default posture, and Timeshift backup toggle. |
| **06** | **Final Review & Commit** | None (6-card summary \+ confirmation modal) | *Updated from 05 Install.* Summarizes disk operations, edition, Iris model, security level, user, and theme before committing to disk. |
| **07** | **Installing Lithe OS** | None (Live progress \+ collapsible console log) | *New Stage.* Real-time progress bar for partitioning, base install, metapackages, Iris model download, GRUB setup, and Reboot button. |

 

## **3\. Detailed Screen-by-Screen Specifications**

### **Stage 01 — Welcome, Hardware Probe & Network**

> * **Header & Hero Copy:** Rebrand to **Welcome to Lithe OS** with subtitle: *"A clean, Debian-powered workspace built around speed, security, and local intelligence. Let's check your hardware and configure your system."*  
> * **Pre-Boot Diagnostics Cards (4 Cards instead of 3):**  
  * **Compute & Memory:** CPU model, core count, and total RAM (e.g., 8 Cores · 16 GB RAM · x86\_64).  
  * **Graphics & VRAM:** Detected discrete/integrated GPU and VRAM (e.g., NVIDIA RTX 4070 · 12 GB VRAM) — feeds directly into Stage 04's Iris AI model recommender.  
  * **Storage & Boot Mode:** Detected physical drives and firmware mode (e.g., 2 Drives Detected · UEFI \+ Secure Boot).  
  * **Network Status (Interactive Card):** Displays Ethernet/Wi-Fi status (Connected · Ethernet or Not Connected) with a **"Configure Wi-Fi"** button that opens a clean SSID \+ password slide-over drawer so users can connect before installing.

### **Stage 02 — Region & Input**

> * **02.1 Language:** Keep the live interface translation and 2-column language grid. Bundle fonts-noto-cjk so Japanese, Korean, and Chinese scripts render cleanly.  
> * **02.2 Region & Formats:** Keep the city/timezone filter, dot-matrix world map, and bottom format toggles (24h/12h, DD/MM/YYYY vs MM/DD/YYYY, °C · km vs °F · mi).  
> * **02.3 Keyboard Input:** Keep the quick-preset pills, interactive keystroke test box, and visual keymap. Add a **"More Layouts..."** modal for full XKB layout/variant selection and rename the Super keycap from AXIS to LITHE.

### **Stage 03 — Disks & Partitioning (Full Specification)**

Replaces the current mock *03 Volume* screen. Nothing is formatted on this screen; instead, user choices generate a staged PartitionPlan executed during Stage 07\.

#### **Top Bar — Target Drive Selector**

> * Dropdown listing physical block devices via lsblk \-J (e.g., Samsung 980 PRO 1TB (/dev/nvme0n1) — Contains Windows 11\) plus a **Refresh Drives** button.  
> * Visual horizontal bar showing the drive's current partition map (Windows NTFS, EFI System Partition, Free Space, etc.).

#### **Sub-Tab 03.1 — Guided Partitioning (3 Mode Cards)**

> * **Option 1: Erase Disk & Install Lithe OS**  
  * Automatically creates a clean GPT layout: 512 MB FAT32 EFI partition (/boot/efi) \+ remaining space formatted as ext4 (or optional btrfs) mounted at /, with compressed zram swap configured automatically.  
  * Includes an optional **Volume Label** input (default: LitheOS).  
> * **Option 2: Install Alongside Windows / Existing OS (Dual-Boot)** *(Shown automatically when another OS is detected on the selected drive)*  
  * Displays an interactive drag-handle split bar showing **Existing Windows Partition** on the left and **New Lithe OS Partition** on the right, enforcing safe minimum free space limits on both sides.  
  * Reuses the existing EFI System Partition (/boot/efi) without formatting it, and configures GRUB with os-prober so users can easily switch to Windows for kernel-level anti-cheat games (such as Fortnite).  
> * **Option 3: Manual Partitioning (Switch to Sub-Tab 03.2)**  
  * Opens the full interactive partition table editor for power users who want custom /home, /var, multi-drive, or custom RAID/LVM layouts.  
> * **Bottom Security Card — Full-Disk Encryption (LUKS2):**  
  * Toggle: **Encrypt Lithe OS partition with LUKS2** (Recommended for laptops; optional on desktops).  
  * When enabled, reveals a **Disk Encryption Passphrase** \+ **Confirm Passphrase** input (with an option: *"Use same password as my user account"*).

#### **Sub-Tab 03.2 — Manual Partition Editor**

> * **Interactive Partition Table:** Columns for Device (e.g., /dev/nvme0n1p3), Type/Filesystem (ext4, btrfs, fat32, ntfs, linux-swap, unallocated), Mount Point (/, /boot/efi, /home, none), Size, Format? checkbox, and Flags (boot, esp).  
> * **Action Toolbar:** \+ Create Partition (enabled on unallocated space), Edit / Mount, Resize, Delete, New GPT Partition Table (with confirmation warning), and Undo All Changes.  
> * **Live Validation Footer:** Blocks clicking *Continue* until three mandatory rules pass: (1) a root / partition of at least 15 GB is assigned, (2) a FAT32 /boot/efi partition exists (on UEFI systems), and (3) the selected edition's estimated disk requirement fits comfortably.

### **Stage 04 — Edition, Optional Add-Ons & Iris AI (New Stage)**

> * **04.1 Edition Selection:** 6 selectable cards (**Light, Home, Gaming, Studio, Pro, Max**) displaying target audience, estimated install size, default Security Level pill (e.g., Level 3 · Protected on Light/Home, Level 1 · Permissive on Gaming/Studio, Level 2 · Standard on Pro/Max), and key pre-installed apps.  
> * **04.2 Optional Add-On Checkboxes:** Dynamically displays the modular add-on checkboxes matching the selected edition (all unchecked by default):  
  * *Light:* Printing & Scanning, Lightweight File Transfer, Lightweight Coding Tools.  
  * *Home:* Cloud Sync & Local Backup, E-Books & Sheet Music, Home Theater Client, Remote Desktop.  
  * *Gaming:* VR Headset & OpenXR (WiVRn/Envision), Sim Racing Wheels & HOTAS (Oversteer/new-lg4ff), Retro Emulation Suite, Local Game Streaming (Sunshine/Moonlight), Modding Managers.  
  * *Studio:* Synths/MIDI/Virtual Guitar, 3D CAD/VFX/Game Dev, Print Publishing & Photo Cataloging.  
  * *Pro:* Cloud & Kubernetes, Database & API GUIs, Network Security Auditing, Local Data Science Notebooks.  
  * *Max:* Categorized accordion containing all optional packs from Home, Gaming, Studio, and Pro.  
> * **04.3 Iris AI Assistant:**  
  * Master toggle: **"Include Iris?"** — disabled/locked off on *Lithe Light*, off by default (opt-in) on *Home, Gaming, Studio, & Pro*, and on by default (opt-out) on *Max*.  
  * Reassurance caption directly beneath the toggle: *"Runs locally • Can be uninstalled anytime"*.  
  * **Hardware-Aware Model Card:** Displays the RAM and GPU VRAM detected in Stage 01 alongside the automatically selected local model tier (**Entry 1B–3B**, **Mid-Range 7B–9B**, or **Workstation 14B–32B+**), with a dropdown override for power users and an offline notice if no network was connected in Stage 01\.

### **Stage 05 — Identity, Security & Workspace**

> * **05.1 Account & Security:**  
  * Keep the Geometric Glyph avatar picker, **Display Name**, and auto-generated Linux username (/home/\<username\>).  
  * Add a **Device Hostname** input (e.g., lithe-pc).  
  * **System Password \+ Lock-Screen Mode:** Always collect a real UNIX account password (required for sudo and Polkit), and let users choose whether their lock screen uses that **Password**, a quick **Numeric PIN**, or **Instant Unlock**.  
  * **Security Posture & Backups Card:** Displays the edition's default Security Level (Levels 1, 2, or 3\) with a button to customize Levels 0–5, plus a toggle for **Automatic Timeshift System Snapshots** (recommended).  
> * **05.2 Surface & Aesthetics:** Keep the existing 24-token live preview (Surface Polarity, Signature Accent, Wallpaper Texture, Pattern Opacity, Glass Transparency, Corner Geometry). On *Lithe Light*, default Glass Transparency to Solid to conserve RAM/GPU.  
> * **05.3 Workspace & Shell:** Keep Dock Alignment, Dock Scale, Dock Behavior, Window Chrome Controls (rename Axis Pills to Lithe Pills), App Close Behavior, Default Window Placement, and App Launcher layout. Remove the premature *"Create User & Write Preferences"* button so *Continue* advances directly to Final Review.

### **Stage 06 — Final Review & Commit**

> * **6-Card Summary Grid:**  
  1. **Storage & Partitions:** Target drive, partition actions (highlighting any partitions to be formatted/resized in amber/red), bootloader target, and LUKS2 encryption status.  
  2. **Edition & Add-Ons:** Selected edition (e.g., Lithe Gaming) and list of checked optional packs.  
  3. **Iris AI Assistant:** Enabled/Disabled status and selected local model tier (e.g., Balanced 8B · GPU Accelerated).  
  4. **Account & Security:** Username (/home/dexter), hostname, auth mode, Timeshift status, and default Security Level (Level 1 · Permissive).  
  5. **Region & Input:** Locale, timezone, formats, and keyboard layout.  
  6. **Compositor & Shell:** Theme polarity, accent color, dock alignment, and window controls.  
> * **Final Destructive Confirmation:** Clicking **"Install Lithe OS"** opens a concise confirmation dialog summarizing the exact partitions that will be modified before starting Stage 07\.

### **Stage 07 — Installing Lithe OS (New Progress Screen)**

> * **Milestone Stepper & Progress Bar:**  
  1. Partitioning drives & configuring LUKS2 / filesystems  
  2. Deploying Debian base system & hardware drivers  
  3. Installing edition metapackage & optional add-ons  
  4. Configuring Iris AI & downloading local model weights  
  5. Applying Security Level policies, user profile & theme tokens  
  6. Installing GRUB bootloader & updating initramfs  
> * **Collapsible Console Drawer:** Subtle toggle button (Show Install Logs) streaming live backend output for troubleshooting.  
> * **Completion State:** Displays **"Lithe OS is ready."** with two actions: **Restart Now** (prompts to remove installation USB) and **Continue Exploring Live Session**.

 

## **4\. Electron IPC & Privileged Installer Backend Contract**

Just like lithe-securityd on the installed OS, the live ISO installer should keep the Electron UI unprivileged and delegate disk and installation commands to a root helper daemon (lithe-installd) over D-Bus or a local root Unix socket:

| IPC Channel | Backend Tooling | Responsibility   |
| :---- | :---- | :---- |
| system:probe-hardware | lscpu, /proc/meminfo, nvidia-smi / glxinfo, /sys/firmware/efi | Returns CPU, RAM, GPU VRAM, UEFI/Secure Boot status, and recommended Iris model tier. |
| network:scan / connect | nmcli (NetworkManager D-Bus) | Lists Wi-Fi networks and connects inside the Stage 01 drawer. |
| disk:list-devices | lsblk \-J \-b \-o NAME,SIZE,MODEL,FSTYPE,MOUNTPOINT,PARTLABEL \+ os-prober | Populates Stage 03 drive list, partition bars, and detects existing Windows installations. |
| disk:validate-plan | Pure TypeScript / Python geometry validator | Verifies alignment, minimum sizes, mount points, and EFI requirements without touching disk. |
| install:commit | sgdisk, parted, cryptsetup, mkfs.\*, unsquashfs/debootstrap, apt, grub-install | Executes the staged partition plan and installs Lithe OS while streaming progress events to Stage 07\. |

