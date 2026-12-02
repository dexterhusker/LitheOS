# **Lithe OS — Lithe Pro Edition System Specification (Claude Code Blueprint)**

This specification defines the complete package manifest, container and QEMU-KVM virtualization stack, Distrobox subsystem integration, Security Level 2 posture, local IDE AI endpoint wiring, and installer options for **Lithe Pro** (lithe-pro-meta). It is structured as a deterministic engineering specification for Claude Code.

## **1\. Edition Identity & Declarative Runtime Contract**

**Lithe Pro** is tailored for software engineers, DevOps practitioners, and system administrators. It ships with **Full OS Access** under **Security Level 2 (Standard)**—combining full administrator sudo privileges, Docker/Podman/KVM permissions, and strict AppArmor \+ localhost firewall hardening.

| Property | Canonical Value | Consuming Subsystem   |
| :---- | :---- | :---- |
| **Edition ID** | pro | /etc/lithe/edition.json, Installer, Settings |
| **Root Metapackage** | lithe-pro-meta (depends on lithe-base-meta) | APT / Stage 07 package installation |
| **Default Security Level** | Level 2 — Standard (Full OS Access \+ AppArmor enforce) | lithe-securityd (127.0.0.1 bound services, unattended-upgrades) |
| **Iris Pulse (Non-LLM)** | opt-out (Enabled by default) | lithe-irisd (iris-pulse deterministic router) |
| **Full Iris AI (LLM Runtime)** | opt-in (Unchecked by default; auto-wires IDE extensions) | http\://127.0.0.1:11434/v1, VSCodium Continue/Cline config |
| **Developer QoL Hooks** | distrobox, Quake terminal, SSH/GPG agent bridge | lithe-shell launcher & hotkey manager |

### **Canonical /etc/lithe/edition.json Manifest**

`{`  
  `"edition": "pro",`  
  `"displayName": "Lithe Pro",`  
  `"metapackage": "lithe-pro-meta",`  
  `"defaultSecurityLevel": 2,`  
  `"protectedMode": false,`  
  `"iris": {`  
    `"pulseDefault": "opt-out",`  
    `"llmPolicy": "opt-in",`  
    `"ideAutoConfig": true,`  
    `"maxTier": "iris-27b"`  
  `},`  
  `"shell": {`  
    `"profile": "standard",`  
    `"defaultTransparency": "frosted",`  
    `"launcherGrouping": "flat",`  
    `"quakeTerminalHotkey": "Super+Grave"`  
  `},`  
  `"installedAddons": []`  
`}`

## **2\. Package Manifest (lithe-pro-meta)**

| Functional Slot | Debian APT / Flatpak Packages | Integration & Default Behavior   |
| :---- | :---- | :---- |
| **Coding & Runtimes** | codium (or com.vscodium.codium), git, build-essential, neovim, nodejs, npm, python3-pip, python3-venv | Pre-configures Continue extension when Iris AI is enabled |
| **Terminal & CLI Tools** | kitty (or alacritty), zsh, tmux, btop, jq, ripgrep, fzf | kitty bound to Quake-style slide-down overlay on Super+\` |
| **Containers & VMs** | docker.io, podman, distrobox, qemu-kvm, libvirt-daemon-system, virt-manager | Adds primary user to docker, libvirt, and kvm groups; enables libvirtd.service |
| **Networking & Security** | wireguard, openvpn, openssh-client, gnupg | Integrates WireGuard/OpenVPN profiles into Top Bar Network menu and unlocks SSH agent on login |
| **Everyday Baseline** | firefox, thunar, loupe, vlc, okular | Clean browser, file manager, and document viewer defaults |

## **3\. Optional Installer Add-On Metapackages (Stage 04.2)**

| Add-On Metapackage | Installer Checkbox Label | Included Packages & Post-Install Hooks   |
| :---- | :---- | :---- |
| lithe-addon-pro-cloud | Cloud, Infrastructure & Kubernetes | ansible, podman-compose, kubectl, helm |
| lithe-addon-pro-db | Database & API GUI Clients | io.dbeaver.DBeaverCommunity (Flatpak), com.usebruno.Bruno (Flatpak) |
| lithe-addon-pro-netsec | Network Analysis & Security Auditing | wireshark, nmap, tcpdump; sets wireshark-common/install-setuid true and adds user to wireshark group. |
| lithe-addon-pro-datasci | Local Data Science & ML Notebooks | python3-jupyterlab, python3-numpy, python3-pandas |

## **4\. Developer Subsystem & Local IDE AI Integration**

> * **Zero-Config IDE Local AI Wiring:** When the user opts into full LLM-backed **Iris AI** in Stage 04.3 (or enables it later in Settings), Lithe Pro writes \~/.continue/config.json pre-configured to connect to http\://127.0.0.1:11434/v1 using the dynamic iris-active alias for chat/refactoring and iris-1b for tab autocomplete, keeping IDE prompts isolated from lithe-irisd privileged OS tools.  
> * **Distrobox Desktop Integration:** lithe-shell watches \~/.local/share/applications/ for distrobox-export entries and badges containerized Arch/Fedora/Ubuntu apps cleanly in the App Launcher and Command Palette.  
> * **Security Level 2 Enforcement:** ufw denies unsolicited incoming traffic while binding local dev servers and 127.0.0.1:11434 strictly to loopback; unattended-upgrades applies Debian-Security updates automatically with pre-update Timeshift snapshots.

## **5\. Automated Acceptance Criteria for Claude Code**

> 1. jq \-r '.edition' /etc/lithe/edition.json returns pro and .iris.ideAutoConfig returns true.  
> 2. lithe-securityctl get-level returns 2 and aa-status \--enabled exits 0\.  
> 3. id \-nG "\$USER" includes docker, libvirt, and kvm, and distrobox version succeeds.  
> 4. When Iris AI is enabled, \~/.continue/config.json points to http\://127.0.0.1:11434/v1 with iris-active and iris-1b aliases.