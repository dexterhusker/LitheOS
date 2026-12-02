# **Lithe OS — Security Levels Specification (Levels 0–5)**

Lithe OS features a user-adjustable **Security Level slider (Levels 0 through 5\)** directly inside the Electron Settings app. Instead of forcing every user into one rigid security posture, Lithe lets you choose the exact balance between freedom, compatibility, and lockdown—automatically reconfiguring Debian's firewall, kernel parameters, AppArmor policies, USB permissions, and Iris AI sandboxing behind the scenes.

## **Security Levels Overview**

| Level | Name | Default For | Posture & Trade-Offs   |
| :---- | :---- | :---- | :---- |
| **Level 0** | Unrestricted | None (Manual opt-in) | Zero guardrails. User assumes full responsibility for anything that happens to the PC. |
| **Level 1** | Permissive | Lithe Gaming, Lithe Studio | Low friction for games, Proton, low-latency audio, custom drivers, and peripheral tools. |
| **Level 2** | Standard | Lithe Pro, Lithe Max | Balanced daily-driver protection with full developer/admin access intact. |
| **Level 3** | Protected | Lithe Light, Lithe Home | Safe consumer mode: read-only core system, restricted root, and strict app sandboxing. |
| **Level 4** | High Security | None (Manual opt-in) | Zero-trust workstation: USB approval prompts, kernel integrity lock, and audit logging. |
| **Level 5** | Maximum Lockdown | None (Manual opt-in) | Extreme fortification: blocks new USBs, locks kernel memory, disables Iris, and breaks some apps. |

 

## **Detailed Breakdown of Each Level**

### **Level 0 — Unrestricted (Zero Guardrails / User-Liable)**

Built strictly for OS developers, kernel testers, and advanced users who want zero interference from the operating system. Selecting Level 0 displays a full-screen liability waiver acknowledging that all built-in protections are turned off.

> * **Privileges & File System:** Full read/write access across the entire filesystem, passwordless or unrestricted sudo, and unsigned kernel modules allowed freely.  
> * **Firewall & Network:** ufw disabled by default (all incoming and outgoing ports open).  
> * **App & Kernel Policies:** AppArmor switched to complain (log-only) mode; Yama ptrace\_scope=0 (any user process can inspect/debug any other user process); unverified binaries and scripts run without prompts.  
> * **Iris AI Sandbox:** If Iris is installed, unrestricted local tool execution is permitted without confirmation dialogs.

### **Level 1 — Permissive (Default for Gaming & Studio)**

Designed to protect against basic external network threats without ever getting in the way of games, Proton translation layers, VR headsets, sim-racing wheel modules, or real-time audio hardware.

> * **Privileges & File System:** Standard sudo access with password; DKMS kernel modules (such as new-lg4ff for Logitech wheels) and GPU tuning tools (LACT/CoreCtrl) run unhindered.  
> * **Firewall & Network:** ufw enabled (blocks unsolicited incoming internet traffic, while automatically allowing LAN discovery for Steam Remote Play, Sunshine/Moonlight, WiVRn VR, and KDE Connect).  
> * **App & Kernel Policies:** AppArmor active only for high-risk network apps (web browsers); Yama ptrace\_scope=1 (allows Wine, Proton, and game overlays like MangoHud to attach cleanly).  
> * **Iris AI Sandbox:** Iris uses typed tool-calling with lightweight prompts only for destructive file operations.

### **Level 2 — Standard (Default for Pro & Max)**

A strong, modern Linux security baseline suitable for everyday work, software development, and mixed use—hardened under the hood while preserving full administrator capabilities.

> * **Privileges & File System:** Standard sudo access; automatic background security patches enabled via unattended-upgrades (Debian-Security repo only).  
> * **Firewall & Network:** ufw strict default-deny incoming; local services (cups, local dev servers, Ollama/Iris backend) bound strictly to 127.0.0.1 (localhost).  
> * **App & Kernel Policies:** AppArmor in enforce mode for browsers, Electron shell, and system daemons; hardened sysctl networking and memory defaults (full ASLR randomize\_va\_space=2, TCP SYN cookies, symlink/hardlink protection, kptr\_restrict=1).  
> * **Iris AI Sandbox:** Strict JSON allowlist for OS actions; user confirmation required before modifying system settings, running terminal commands, or deleting files.

### **Level 3 — Protected (Default for Light & Home)**

Consumer-grade "Safe Mode" modeled after macOS SIP and SteamOS. Prevents accidental system breakage and blocks malware from modifying core OS files, while remaining reversible in Settings.

> * **Privileges & File System:** Critical system directories (/usr, /boot) mounted read-only; standard user account has restricted sudo, relying on scoped Polkit rules for safe UI actions (Wi-Fi, Bluetooth, updates, Flatpak installs).  
> * **Firewall & Network:** Strict ufw default-deny incoming; unnecessary network discovery services disabled.  
> * **App & Kernel Policies:** Strict AppArmor confinement on Electron, Iris, and browsers (blocking access to \~/.ssh and password vaults unless explicitly granted); kernel pointers hidden (kptr\_restrict=2), kernel logs restricted (dmesg\_restrict=1), and /proc mounted with hidepid=2.  
> * **Iris AI Sandbox:** Iris can only trigger pre-approved UI and media controls (brightness, volume, launching apps) and cannot touch system directories.

### **Level 4 — High Security (Zero-Trust Workstation)**

Designed for journalists, security researchers, and high-risk environments. Protects against physical tampering, malicious USB devices, and kernel-level exploits.

> * **Privileges & File System:** Read-only system root; mandatory password re-authentication for every sensitive setting change; full system event logging enabled via auditd.  
> * **Hardware & Peripherals:** **USBGuard** active—any newly plugged-in USB storage drive, keyboard, or peripheral is blocked until the user explicitly approves it in an Electron pop-up prompt.  
> * **App & Kernel Policies:** Linux **Kernel Lockdown** enabled in integrity mode (blocks unsigned kernel modules, /dev/mem access, and runtime kernel modification); Yama ptrace\_scope=2 (blocks process debugging for non-root users).  
> * **Firewall & Iris Sandbox:** Encrypted DNS-over-TLS enforced; MAC address randomization enabled on Wi-Fi; Iris is forced into **100% offline local mode** with zero internet access.

### **Level 5 — Maximum Lockdown (Extreme / Overdone Fortification)**

An uncompromising, intentionally extreme lockdown mode for maximum defense against physical and network attacks. **Trade-off warning:** Level 5 will break Wine/Proton gaming, unsigned drivers, external USB devices, and developer debugging tools.

> * **Privileges & File System:** Root login completely locked; executable binaries restricted strictly to signed system packages and verified Flatpaks (noexec enforced on /tmp, /var/tmp, and user download folders).  
> * **Hardware & Peripherals:** All new USB and Thunderbolt ports blocked at the kernel level (only peripherals already connected at boot remain active); Bluetooth, webcam, and microphone kernel modules unloaded/disabled by default.  
> * **App & Kernel Policies:** Linux **Kernel Lockdown** set to confidentiality mode (prevents even root from reading sensitive kernel memory); Yama ptrace\_scope=3 (process tracing permanently disabled until reboot); core dumps disabled globally.  
> * **Firewall & Iris Sandbox:** Firewall switched to **default-deny both incoming and outgoing** (only explicit user-whitelisted domains/IPs or local-only traffic allowed); **Iris AI completely disabled and unloaded** to minimize attack surface.

 

## **Settings UI & Technical Implementation**

To make switching between Levels 0–5 safe and reliable from your Electron \+ TypeScript Settings app without running the UI as root:

> * **Privileged Security Daemon (lithe-securityd):** A small, audited system service running as root that listens over D-Bus for a single command: SetSecurityLevel(0–5). The Electron UI never touches config files directly.  
> * **Atomic Drop-In Profiles:** Each security level maps to clean drop-in files (e.g., /etc/sysctl.d/99-lithe-level.conf, /etc/ufw/ rulesets, AppArmor mode lists, and USBGuard policies) so switching levels is instant and reversible.  
> * **Anti-Downgrade Protection:** Raising security (e.g., Level 2 → Level 4\) takes effect immediately. Lowering security (especially dropping from Level 4 or Level 5\) requires your user password, displays a clear compatibility/risk summary, and—when exiting Level 5—requires a system reboot so malware cannot silently downgrade your protection in the background.  
> * **Live Compatibility Badges in Settings:** When hovering over Levels 4 or 5 on the slider, the Settings UI displays clear badges (e.g., *"Breaks Proton/Wine"*, *"Blocks New USB Devices"*, *"Disables Iris"*) so users never accidentally lock themselves out of tools they rely on.