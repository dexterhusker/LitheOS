# **Lithe OS — Security Levels Technical Implementation Guide (Levels 0–5)**

This document is the engineering blueprint for implementing Lithe OS's **0–5 Security Level system** on a Debian base with an Electron \+ TypeScript desktop shell and the Iris AI assistant. It defines the privilege-separation architecture, exact Linux subsystem configurations, file paths, and reference code templates needed to build the feature safely.

## **1\. System Architecture & Privilege Separation**

The Electron desktop shell runs as an unprivileged user process and **must never run as root**. All OS-level security changes are isolated inside a small root daemon (lithe-securityd) exposed over the system D-Bus and gated by Polkit.

\[ Electron Renderer (Settings.tsx) \]  
        │  window.litheSecurity.setLevel(targetLevel)  
        ▼  
\[ Electron Preload (preload.ts — contextBridge) \]  
        │  ipcRenderer.invoke('security:set-level', level)  
        ▼  
\[ Electron Main Process (main.ts — validates sender & integer 0..5) \]  
        │  D-Bus call: org.lithe.Security1.SetLevel(uint32 level)  
        ▼  
\[ Polkit Authorization Gate (/etc/polkit-1/rules.d/10-lithe-security.rules) \]  
        │  Prompts for password on downgrade (or Level 0 waiver)  
        ▼  
\[ lithe-securityd (systemd root daemon — /usr/lib/lithe/lithe-securityd) \]  
        ├──► Writes /var/lib/lithe/security-level (source of truth)  
        ├──► Updates /etc/sysctl.d/99-lithe-security.conf & runs sysctl \--system  
        ├──► Applies UFW / nftables ruleset  
        ├──► Switches AppArmor profile modes (enforce / complain)  
        ├──► Toggles read-only bind mounts (/usr, /boot) & /proc hidepid=2  
        ├──► Configures USBGuard & kernel module blacklists  
        ├──► Updates Kernel Lockdown (/sys/kernel/security/lockdown & GRUB)  
        └──► Writes /etc/lithe/iris-policy.json & reloads lithe-iris.service

### **Filesystem Layout**

> * /usr/lib/lithe/lithe-securityd — Root D-Bus service that applies security profiles atomically.  
> * /etc/dbus-1/system.d/org.lithe.Security1.conf — D-Bus policy granting desktop users permission to call SetLevel and GetLevel.  
> * /etc/polkit-1/rules.d/10-lithe-security.rules — JavaScript Polkit rules enforcing password authentication on security downgrades and Level 3 Protected Mode restrictions.  
> * /etc/lithe/security/profiles/level-{0..5}.json — Declarative profile definitions read by lithe-securityd.  
> * /etc/lithe/iris-policy.json — Runtime sandbox policy read by the Iris daemon whenever the security level changes.  
> * /var/lib/lithe/security-level — Persistent state file tracking the active level and whether a reboot is pending to complete a downgrade.

 

## **2\. Technical Parameter Matrix (Levels 0–5)**

| Subsystem | Level 0 (Unrestricted) | Level 1 (Permissive) | Level 2 (Standard) | Level 3 (Protected) | Level 4 (High Security) | Level 5 (Lockdown)   |
| :---- | :---- | :---- | :---- | :---- | :---- | :---- |
| **sudo & Polkit** | Full sudo (NOPASSWD optional) | Standard sudo (password) | Standard sudo (password) | Restricted sudo; scoped Polkit UI rules | Restricted sudo; re-auth every action | Root locked; no sudo escalation |
| **Filesystem Mounts** | All Read/Write | All Read/Write | All Read/Write | /usr & /boot Read-Only | /usr & /boot Read-Only | /usr, /boot RO; noexec on /tmp, \~/Downloads |
| **yama.ptrace\_scope** | 0 (Any user process) | 1 (Parent only — Proton safe) | 1 (Parent only) | 2 (CAP\_SYS\_PTRACE only) | 2 (CAP\_SYS\_PTRACE only) | 3 (Disabled until reboot) |
| **kptr / dmesg** | kptr=0, dmesg=0 | kptr=1, dmesg=0 | kptr=1, dmesg=1 | kptr=2, dmesg=1 | kptr=2, dmesg=1 | kptr=2, dmesg=1, core dumps off |
| **Kernel Lockdown** | none | none (allows DKMS modules) | none | none | integrity (signed modules only) | confidentiality (locks kernel RAM) |
| **/proc Visibility** | Default (all PIDs visible) | Default | Default | hidepid=2 | hidepid=2 | hidepid=2 |
| **Firewall (UFW)** | Disabled | Deny in; allow LAN gaming/VR | Strict deny in; localhost services | Strict deny in; no LAN discovery | Strict deny in \+ DNS-over-TLS | Deny incoming AND outgoing (allowlist) |
| **AppArmor** | complain (all) | enforce (browsers only) | enforce (standard profiles) | enforce (+ Electron & Iris) | enforce (+ auditd logging) | enforce (all profiles) |
| **USB & Hardware** | Unrestricted | Unrestricted | Unrestricted | Unrestricted | USBGuard (UI approval popup) | New USBs blocked; BT/cam/mic unloaded |
| **Iris AI Policy** | Unrestricted tools | Prompt on delete | JSON allowlist \+ confirm changes | UI/media controls only | 100% offline local-only mode | Service stopped & masked |

 

## **3\. Subsystem Implementation Details**

### **A. Kernel & Network Parameters (/etc/sysctl.d/99-lithe-security.conf)**

When switching levels, lithe-securityd overwrites /etc/sysctl.d/99-lithe-security.conf and reloads it with sysctl \--system. Below is the baseline configuration for **Level 2 (Standard)** and **Level 3 (Protected)**:

\# /etc/sysctl.d/99-lithe-security.conf (Generated by lithe-securityd)  
\# Memory & Process Hardening  
kernel.randomize\_va\_space \= 2  
kernel.kptr\_restrict \= 2               \# 0 in Level 0, 1 in Levels 1-2, 2 in Levels 3-5  
kernel.dmesg\_restrict \= 1              \# 0 in Levels 0-1, 1 in Levels 2-5  
kernel.yama.ptrace\_scope \= 2           \# 0 in Level 0, 1 in Levels 1-2, 2 in Levels 3-4, 3 in Level 5  
kernel.unprivileged\_bpf\_disabled \= 1  
net.core.bpf\_jit\_harden \= 2  
fs.protected\_symlinks \= 1  
fs.protected\_hardlinks \= 1  
fs.protected\_fifos \= 2  
fs.protected\_regular \= 2

\# Network Stack Hardening  
net.ipv4.tcp\_syncookies \= 1  
net.ipv4.conf.all.rp\_filter \= 1  
net.ipv4.conf.default.rp\_filter \= 1  
net.ipv4.conf.all.accept\_redirects \= 0  
net.ipv6.conf.all.accept\_redirects \= 0  
net.ipv4.conf.all.send\_redirects \= 0  
net.ipv4.icmp\_echo\_ignore\_broadcasts \= 1

**Critical Kernel Constraint:** Setting kernel.yama.ptrace\_scope \= 3 (Level 5\) is **one-way until reboot**—the Linux kernel rejects writes lowering it from 3 back to 2 or 1 at runtime.

### **B. Firewall Profiles (ufw)**

lithe-securityd resets and applies exact ufw rules per level:

> * **Level 0:** ufw disable  
> * **Level 1 (Gaming/Studio):** ufw default deny incoming, ufw default allow outgoing, plus RFC1918 LAN rules allowing Steam Remote Play (27031:27036/udp), Sunshine/Moonlight (47984:48010), WiVRn VR (9757), and mDNS (5353/udp).  
> * **Levels 2, 3, & 4:** ufw default deny incoming, ufw default allow outgoing, zero open LAN ports.  
> * **Level 5 (Lockdown):** ufw default deny incoming and ufw default deny outgoing (only explicit user-approved IPs/ports or loopback traffic allowed).

### **C. Polkit Rules & Protected Mode (/etc/polkit-1/rules.d/)**

Modern Debian (Debian 12/13+) uses JavaScript rules in /etc/polkit-1/rules.d/. In **Level 3 (Protected Mode)**, desktop users are placed in the lithe-user group instead of sudo, and Polkit grants passwordless UI access only for safe everyday actions:

// /etc/polkit-1/rules.d/10-lithe-security.rules  
polkit.addRule(function(action, subject) {  
    // 1\. Always require admin password to change Lithe Security Levels  
    if (action.id \=== "org.lithe.security.set-level") {  
        return polkit.Result.AUTH\_ADMIN;  
    }

    // 2\. Safe everyday actions allowed in Level 3 Protected Mode without root  
    var safeActions \= \[  
        "org.freedesktop.NetworkManager.settings.modify.system",  
        "org.freedesktop.Flatpak.app-install",  
        "org.freedesktop.Flatpak.runtime-install",  
        "org.freedesktop.Flatpak.app-update",  
        "org.freedesktop.login1.reboot",  
        "org.freedesktop.login1.power-off"  
    \];

    if (subject.isInGroup("lithe-user") && safeActions.indexOf(action.id) \!== \-1) {  
        return polkit.Result.YES;  
    }  
});

### **D. Read-Only System Core & /proc Process Hiding**

> * **Read-Only /usr and /boot (Levels 3–5):** Implemented cleanly without breaking Debian apt updates by creating a systemd unit (lithe-ro-core.service) that runs mount \-o remount,ro /usr and mount \-o remount,ro /boot at boot. When a system update runs, an APT::Update::Pre-Invoke and DPkg::Post-Invoke hook temporarily remounts /usr read-write during package installation and locks it back to read-only immediately afterward.  
> * **Process Isolation (Levels 3–5):** Remounts /proc with mount \-o remount,hidepid=2,gid=lithe-proc /proc so standard applications cannot inspect command-line arguments or environment variables of other running processes.

### **E. Kernel Lockdown & One-Way Locks (Levels 4 & 5\)**

Linux Kernel Lockdown (/sys/kernel/security/lockdown) requires UEFI Secure Boot and can be raised at runtime via:

\# Level 4: blocks unsigned kernel modules, /dev/mem, kexec, and MSR writes  
echo integrity \> /sys/kernel/security/lockdown

\# Level 5: additionally blocks reading sensitive kernel memory even as root  
echo confidentiality \> /sys/kernel/security/lockdown

**Important Implementation Rule:** Once Kernel Lockdown is raised to integrity or confidentiality, the kernel forbids lowering it back to none until the system reboots. When a user lowers their security level from Level 4 or 5 back to Level 1–3, lithe-securityd must update GRUB\_CMDLINE\_LINUX\_DEFAULT, save the target level to /var/lib/lithe/security-level, and return a rebootRequired: true flag to the Electron UI.

### **F. USBGuard & Hardware Module Lockout (Levels 4 & 5\)**

> * **First-Time Bootstrapping:** Before starting usbguard.service for the first time, lithe-securityd must run usbguard generate-policy \> /etc/usbguard/rules.conf so the user's existing keyboard and mouse are immediately whitelisted and never locked out.  
> * **Level 4 (Interactive Approval):** Configures ImplicitPolicyTarget=block and InsertedDevicePolicy=block in /etc/usbguard/usbguard-daemon.conf. The Electron main process subscribes to USBGuard's D-Bus signal (org.usbguard.Devices1.DevicePresenceChanged) and renders a modal prompt with *Allow Once*, *Always Allow*, or *Block* buttons.  
> * **Level 5 (Hard Hardware Cutoff):** Sets AuthorizedDefault=none on USB host controllers and runs modprobe \-r btusb uvcvideo snd\_usb\_audio alongside a temporary drop-in in /etc/modprobe.d/99-lithe-lockdown.conf to disable Bluetooth, webcams, and external microphones.

### **G. Iris AI Policy Sandbox (/etc/lithe/iris-policy.json)**

Whenever the security level changes, lithe-securityd writes a JSON policy file that the Iris assistant service enforces before executing any action:

{  
  "securityLevel": 3,  
  "enabled": true,  
  "allowNetworkAccess": false,  
  "allowedToolCategories": \["media", "brightness", "volume", "app\_launch"\],  
  "requireUserConfirmation": \["file\_delete", "system\_setting", "shell\_exec"\]  
}

At **Level 5**, lithe-securityd sets "enabled": false and executes systemctl stop lithe-iris.service ollama.service so zero AI services remain in memory.  
 

## **4\. Reference Code Blueprints**

### **1\. D-Bus System Policy (/etc/dbus-1/system.d/org.lithe.Security1.conf)**

\<\!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-BUS Bus Configuration 1.0//EN"  
 "http\://www\.freedesktop.org/standards/dbus/1.0/busconfig.dtd"\>  
\<busconfig\>  
  \<policy user="root"\>  
    \<allow own="org.lithe.Security1"/\>  
  \</policy\>  
  \<policy context="default"\>  
    \<allow send\_destination="org.lithe.Security1"  
           send\_interface="org.lithe.Security1"  
           send\_member="GetLevel"/\>  
    \<allow send\_destination="org.lithe.Security1"  
           send\_interface="org.lithe.Security1"  
           send\_member="SetLevel"/\>  
  \</policy\>  
\</busconfig\>

### **2\. Root Security Daemon Skeleton (/usr/lib/lithe/lithe-securityd)**

A minimal Python daemon using dasbus (available in Debian via python3-dasbus) that checks Polkit authorization before applying a security profile:

\#\!/usr/bin/env python3  
import subprocess  
from pathlib import Path  
from dasbus.connection import SystemMessageBus  
from dasbus.identifier import DBusServiceIdentifier  
from dasbus.loop import EventLoop  
from dasbus.server.interface import dbus\_interface

SECURITY\_NS \= DBusServiceIdentifier(namespace=("org", "lithe", "Security1"), message\_bus=SystemMessageBus())  
STATE\_FILE \= Path("/var/lib/lithe/security-level")

@dbus\_interface("org.lithe.Security1")  
class LitheSecurityService:  
    def GetLevel(self) \-\> int:  
        if STATE\_FILE.exists():  
            return int(STATE\_FILE.read\_text().strip())  
        return 2

    def SetLevel(self, target\_level: int, sender: str \= "") \-\> bool:  
        if target\_level not in range(0, 6):  
            raise ValueError("Security level must be between 0 and 5")

        current\_level \= self.GetLevel()  
        \# Require Polkit admin auth when lowering security or selecting Level 0  
        if target\_level \< current\_level or target\_level \== 0:  
            self.\_verify\_polkit("org.lithe.security.set-level")

        \# 1\. Apply sysctl profile  
        subprocess.run(\["cp", f"/etc/lithe/security/profiles/sysctl-{target\_level}.conf",  
                        "/etc/sysctl.d/99-lithe-security.conf"\], check=True)  
        subprocess.run(\["sysctl", "--system"\], check=True)

        \# 2\. Apply UFW, AppArmor, USBGuard, and Iris policy  
        subprocess.run(\["/usr/lib/lithe/apply-profile.sh", str(target\_level)\], check=True)

        \# 3\. Persist new state (returns True if a reboot is needed to complete downgrade)  
        reboot\_needed \= (current\_level \>= 4 and target\_level \< current\_level)  
        STATE\_FILE.parent.mkdir(parents=True, exist\_ok=True)  
        STATE\_FILE.write\_text(str(target\_level))  
        return reboot\_needed

    def \_verify\_polkit(self, action\_id: str):  
        \# Calls org.freedesktop.PolicyKit1.Authority.CheckAuthorization  
        \# Raises AccessDenied if user cancels or fails password prompt  
        pass

if \_\_name\_\_ \== "\_\_main\_\_":  
    SystemMessageBus().publish\_object(SECURITY\_NS.object\_path, LitheSecurityService())  
    SystemMessageBus().register\_service(SECURITY\_NS.service\_name)  
    EventLoop().run()

### **3\. Electron Secure IPC Bridge (preload.ts & main.ts)**

Never expose D-Bus or shell execution directly to your React/TSX renderer. Validate the sender frame and restrict arguments strictly to integers 0–5:

// preload.ts  
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('litheSecurity', {  
  getLevel: (): Promise\<number\> \=\> ipcRenderer.invoke('security:get-level'),  
  setLevel: (level: number): Promise\<{ rebootRequired: boolean }\> \=\>  
    ipcRenderer.invoke('security:set-level', level),  
});

// main.ts  
import { ipcMain } from 'electron';  
import dbus from 'dbus-next';

ipcMain.handle('security:set-level', async (event, level: unknown) \=\> {  
  // 1\. Verify IPC call comes from the trusted local Settings UI frame  
  if (\!event.senderFrame \|\| \!event.senderFrame.url.startsWith('app://lithe-shell/')) {  
    throw new Error('Unauthorized IPC sender');  
  }  
  // 2\. Strict runtime type & bounds validation  
  if (typeof level \!== 'number' \|\| \!Number.isInteger(level) \|\| level \< 0 \|\| level \> 5\) {  
    throw new Error('Invalid security level');  
  }

  const bus \= dbus.systemBus();  
  const obj \= await bus.getProxyObject('org.lithe.Security1', '/org/lithe/Security1');  
  const iface \= obj.getInterface('org.lithe.Security1');  
  const rebootRequired: boolean \= await iface.SetLevel(level);  
  return { rebootRequired };  
});

 

## **5\. Developer Verification Checklist**

> 1. **Audit Electron IPC & Fuses:** Run npx @doyensec/electronegativity on your Electron build and disable runAsNode and nodeCliInspect fuses before packaging.  
> 2. **Test USBGuard Recovery:** Always test Level 4 and Level 5 inside a QEMU/KVM VM first to verify that existing keyboards/mice stay authorized when USBGuard starts.  
> 3. **Verify One-Way Kernel Locks:** Confirm that dropping from Level 5 to Level 2 triggers the Settings UI reboot banner and applies cleanly on next boot.  
> 4. **Run System Audit:** Execute sudo lynis audit system across Levels 1, 2, and 3 to verify your hardening score and ensure no services listen on 0.0.0.0 (ss \-tulpen).