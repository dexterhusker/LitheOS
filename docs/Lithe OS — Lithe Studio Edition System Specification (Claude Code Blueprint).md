# **Lithe OS — Lithe Studio Edition System Specification (Claude Code Blueprint)**

This specification defines the complete package manifest, real-time PipeWire-JACK audio scheduling, ICC color management, hardware video encoding, security posture, Iris assistant defaults, and installer options for **Lithe Studio** (lithe-studio-meta). It is structured as a direct, unambiguous engineering specification for Claude Code.

## **1\. Edition Identity & Declarative Runtime Contract**

**Lithe Studio** is designed for video editors, musicians, audio engineers, photographers, and 3D artists. It ships with **Full OS Access** under **Security Level 1 (Permissive)** so real-time audio scheduling (rtkit), USB/FireWire audio interfaces, MIDI controllers, and GPU compute/encoding work out of the box without manual limits.conf edits.

| Property | Canonical Value | Consuming Subsystem   |
| :---- | :---- | :---- |
| **Edition ID** | studio | /etc/lithe/edition.json, Installer, Settings |
| **Root Metapackage** | lithe-studio-meta (depends on lithe-base-meta) | APT / Stage 07 package installation |
| **Default Security Level** | Level 1 — Permissive (Full OS Access) | lithe-securityd (rtkit allowed, DKMS/GPU compute unrestricted) |
| **Iris Pulse (Non-LLM)** | opt-out (Enabled by default) | lithe-irisd (iris-pulse deterministic router) |
| **Full Iris AI (LLM Runtime)** | opt-in (Unchecked by default in Stage 04.3) | lithe-iris-meta, hardware-aware GGUF selector |
| **Audio Architecture** | pro-rt-jack (pipewire-jack \+ rtkit \+ qpwgraph) | PipeWire session config, Top Bar per-app audio mixer |

### **Canonical /etc/lithe/edition.json Manifest**

`{`  
  `"edition": "studio",`  
  `"displayName": "Lithe Studio",`  
  `"metapackage": "lithe-studio-meta",`  
  `"defaultSecurityLevel": 1,`  
  `"protectedMode": false,`  
  `"audioProfile": "pro-rt-jack",`  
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

## **2\. Package Manifest (lithe-studio-meta)**

| Functional Slot | Debian APT / Flatpak Packages | Integration & Default Behavior   |
| :---- | :---- | :---- |
| **Video & Streaming** | kdenlive, obs-studio, handbrake, vainfo | Pre-configured for VA-API / NVENC hardware video encoding and PipeWire screen capture |
| **Audio Production** | pipewire-jack, qpwgraph, ardour, audacity, lsp-plugins, rtkit | Links pw-jack libraries system-wide and provisions /etc/security/limits.d/99-lithe-realtime.conf |
| **Graphics, Photo & 3D** | blender, krita, gimp, inkscape, darktable | Mapped to .blend, .kra, .xcf, .svg, and camera RAW MIME types |
| **Color & Fonts** | font-manager, argyll, displaycal, colord | Integrates ICC display calibration profiles into labwc / X11 color management |
| **Everyday Baseline** | firefox, kitty, thunar, loupe, vlc | Clean browser, terminal, file manager, and media defaults |

## **3\. Optional Installer Add-On Metapackages (Stage 04.2)**

| Add-On Metapackage | Installer Checkbox Label | Included Packages & Post-Install Hooks   |
| :---- | :---- | :---- |
| lithe-addon-studio-audio | Synths, MIDI & Virtual Guitar Rig | carla, lmms, hydrogen, guitarix, musescore3 (or org.musescore.MuseScore Flatpak) |
| lithe-addon-studio-cad | 3D CAD, Node VFX & Game Dev | freecad, natron, org.godotengine.Godot (Flatpak) |
| lithe-addon-studio-publish | Print Publishing & Photo Cataloging | scribus, rawtherapee, digikam |

## **4\. Low-Latency Audio & Creator Subsystem Configuration**

During Stage 07, the installer adds the primary user to the audio and video groups and writes real-time scheduling limits and PipeWire quantum presets:

`# /etc/security/limits.d/99-lithe-realtime.conf`  
`@audio   -  rtprio     95`  
`@audio   -  memlock    unlimited`  
`@audio   -  nice      -19`

`# /etc/pipewire/pipewire.conf.d/99-lithe-studio.conf`  
`context.properties = {`  
    `default.clock.rate          = 48000`  
    `default.clock.allowed-rates = [ 44100 48000 88200 96000 ]`  
    `default.clock.quantum       = 256`  
    `default.clock.min-quantum   = 64`  
`}`

> * **Per-App Audio Output Pinning:** lithe-shell exposes a Top Bar PipeWire stream router allowing users to pin DAW/JACK outputs to studio monitors or headphones while routing browser/chat audio to system speakers.  
> * **Iris Pulse & Iris AI:** **Iris Pulse** ships active by default (opt-out) for instant audio device switching, volume sliders, and app launches; full LLM-backed **Iris AI** is opt-in in Stage 04.3.

## **5\. Automated Acceptance Criteria for Claude Code**

> 1. jq \-r '.edition' /etc/lithe/edition.json returns studio and .audioProfile returns pro-rt-jack.  
> 2. lithe-securityctl get-level returns 1 and systemctl is-active rtkit-daemon.service returns active.  
> 3. id \-nG "\$USER" includes audio and video, and ulimit \-r returns 95\.  
> 4. pw-jack jack\_lsp executes without library errors and dpkg \-s blender ardour kdenlive darktable succeeds.