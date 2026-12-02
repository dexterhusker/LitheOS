/**
 * LitheOS editions and their add-ons (docs/Lithe OS — Edition Lineup & Package Specification
 * V4.md): what each one installs on top of the shared base that every ISO carries.
 *
 * `apt`: Debian trixie packages (main/contrib, names checked against trixie's index).
 * `flatpak`: Flathub app ids (checked against flathub.org). Both are downloaded while
 * installing (lithe-install, step 3); what can't be installed then (offline, a server down)
 * is kept in /etc/lithe/edition.json and offered again in Settings → Backup & System.
 *
 * Left out because neither Debian trixie nor Flathub has them: gamescope, umu-launcher,
 * Envision, new-lg4ff, r2modman, DisplayCAL, helm, JupyterLab (jupyter-notebook instead),
 * CoreCtrl/LACT as debs (LACT comes from Flathub).
 */

export type Edition = 'light' | 'home' | 'gaming' | 'studio' | 'pro' | 'max';
export const EDITION_IDS: Edition[] = ['light', 'home', 'gaming', 'studio', 'pro', 'max'];

export interface PackageSet {
  apt: string[];
  flatpak: string[];
}

/** What an edition sets up in the system itself, whether or not its apps are installed. */
export interface SystemProfile {
  /** Kernel settings, written to /etc/sysctl.d/90-lithe-edition.conf. */
  sysctl: Record<string, string>;
  llm: {
    /** Light never runs the local models (Iris Pulse only); the other editions can. */
    light: boolean;
  };
}

export interface EditionInfo {
  id: Edition;
  /** Estimated size on disk, GB. */
  size: number;
  /** Default security level (0-5); stored for the Security Levels milestone. */
  level: number;
  /** A few app names the installer shows on the edition's card. */
  apps: string[];
  addons: string[];
  /** Full Iris AI (the local models): never (Light), opt-in, or on by default (Max). */
  iris: 'locked' | 'optin' | 'default';
  /** Iris Pulse (commands without a model): checked in the installer, except on Light. */
  pulse: boolean;
  /**
   * Drivers, libraries, daemons and tools the system itself needs for what the edition is for
   * (Vulkan/Mesa, the container runtime, the print system...). Always installed, also with
   * "Install empty".
   */
  systemPackages: PackageSet;
  systemProfile: SystemProfile;
  /** The user-facing apps (browsers, launchers, editors, suites). "Install empty" skips them. */
  recommendedApps: PackageSet;
  /** Gaming: 32-bit libraries (Steam, Wine). */
  multiarch?: boolean;
}

const set = (apt: string[], flatpak: string[] = []): PackageSet => ({ apt, flatpak });
const NONE = set([]);

/** Each add-on checkbox of the installer: apps (skipped by "Install empty"). */
export const ADDON_PACKAGES: Record<string, PackageSet> = {
  // Light
  printing: set(['system-config-printer', 'simple-scan']),
  transfer: set(['transmission-gtk', 'filezilla']),
  coding: set(['geany', 'git']),
  // Home
  cloudsync: set(['nextcloud-desktop', 'syncthing']),
  ebooks: set(['calibre', 'musescore']),
  theater: set([], ['com.github.iwalton3.jellyfin-media-player']),
  remote: set(['remmina'], ['com.rustdesk.RustDesk']),
  // Gaming
  vr: set([], ['io.github.wivrn.wivrn']),
  wheels: set([], ['io.github.berarma.Oversteer']),
  emulation: set(['retroarch'], ['org.DolphinEmu.dolphin-emu', 'net.pcsx2.PCSX2', 'net.rpcs3.RPCS3']),
  streaming: set([], ['dev.lizardbyte.app.Sunshine', 'com.moonlight_stream.Moonlight']),
  modding: set([], ['io.github.limo_app.limo']),
  // Studio
  synths: set(['lmms', 'hydrogen', 'guitarix', 'musescore'], ['studio.kx.carla']),
  cad: set(['freecad'], ['fr.natron.Natron', 'org.godotengine.Godot']),
  publishing: set(['scribus', 'rawtherapee', 'digikam']),
  // Pro
  kubernetes: set(['ansible', 'podman-compose', 'kubectl']),
  databases: set([], ['io.dbeaver.DBeaverCommunity', 'com.usebruno.Bruno']),
  security: set(['wireshark', 'nmap', 'tcpdump']),
  datascience: set(['jupyter-notebook', 'python3-numpy', 'python3-pandas']),
};

/** The part of an add-on that is system plumbing (daemons, drivers): installed also with "Install empty". */
export const ADDON_SYSTEM: Record<string, PackageSet> = {
  printing: set(['cups', 'sane-utils', 'printer-driver-all']),
  vr: set(['avahi-daemon', 'steam-devices']),
  wheels: set(['input-remapper']),
};

// Firefox and GParted are no longer in the base image: they are apps like the others
const FIREFOX = set(['firefox-esr']);

const LIGHT_SYSTEM = set(['zram-tools']);
const LIGHT_APPS = set(['abiword', 'gnumeric', 'mousepad', 'evince', 'mpv', 'audacious', 'ristretto']);
const HOME_SYSTEM = set(['cups', 'sane-utils', 'printer-driver-all']);
const HOME_APPS = set(
  ['thunderbird', 'okular', 'vlc', 'rhythmbox', 'loupe', 'simple-scan', 'kdeconnect', 'keepassxc'],
  ['org.onlyoffice.desktopeditors', 'com.bitwarden.desktop']
);
const GAMING_SYSTEM = set(['steam-devices', 'gamemode', 'mangohud', 'vulkan-tools', 'mesa-vulkan-drivers', 'mesa-vulkan-drivers:i386', 'libgl1-mesa-dri:i386']);
const GAMING_APPS = set(
  ['steam-installer', 'wine', 'winetricks', 'lutris', 'goverlay', 'obs-studio'],
  ['com.heroicgameslauncher.hgl', 'com.vysp3r.ProtonPlus', 'io.github.ilya_zlobintsev.LACT', 'dev.vencord.Vesktop']
);
const STUDIO_SYSTEM = set(['pipewire-jack', 'rtkit']);
const STUDIO_APPS = set([
  'kdenlive', 'obs-studio', 'handbrake', 'qpwgraph', 'ardour', 'audacity', 'lsp-plugins',
  'blender', 'krita', 'gimp', 'inkscape', 'darktable', 'font-manager', 'argyll',
]);
const PRO_SYSTEM = set([
  'docker.io', 'libvirt-daemon-system', 'qemu-system-x86', 'qemu-utils', 'wireguard-tools', 'openvpn', 'network-manager-openvpn', 'openssh-client',
]);
const PRO_APPS = set(
  [
    'git', 'build-essential', 'neovim', 'nodejs', 'npm', 'python3-pip', 'python3-venv', 'kitty', 'zsh', 'tmux', 'btop', 'jq',
    'ripgrep', 'fzf', 'distrobox', 'virt-manager', 'gparted',
  ],
  ['com.vscodium.codium']
);

const merge = (...sets: PackageSet[]): PackageSet => ({
  apt: [...new Set(sets.flatMap((s) => s.apt))],
  flatpak: [...new Set(sets.flatMap((s) => s.flatpak))],
});

const ADDONS: Record<Exclude<Edition, 'max'>, string[]> = {
  light: ['printing', 'transfer', 'coding'],
  home: ['cloudsync', 'ebooks', 'theater', 'remote'],
  gaming: ['vr', 'wheels', 'emulation', 'streaming', 'modding'],
  studio: ['synths', 'cad', 'publishing'],
  pro: ['kubernetes', 'databases', 'security', 'datascience'],
};

// vm.max_map_count: many Windows games (through Proton) fail to start under Debian's default
const GAMING_SYSCTL = { 'vm.max_map_count': '2147483642' };
// editors and file watchers run out of watches with the default
const PRO_SYSCTL = { 'fs.inotify.max_user_watches': '524288' };

const profile = (sysctl: Record<string, string>, light = false): SystemProfile => ({ sysctl, llm: { light } });

export const EDITIONS: EditionInfo[] = [
  { id: 'light', size: 6, level: 3, apps: ['Firefox', 'Files', 'Text Editor'], addons: ADDONS.light, iris: 'locked', pulse: false, systemPackages: LIGHT_SYSTEM, systemProfile: profile({}, true), recommendedApps: merge(FIREFOX, LIGHT_APPS) },
  { id: 'home', size: 12, level: 3, apps: ['Firefox', 'OnlyOffice', 'VLC', 'Thunderbird'], addons: ADDONS.home, iris: 'optin', pulse: true, systemPackages: HOME_SYSTEM, systemProfile: profile({}), recommendedApps: merge(FIREFOX, HOME_APPS) },
  { id: 'gaming', size: 28, level: 1, apps: ['Steam', 'Lutris', 'Heroic', 'MangoHud'], addons: ADDONS.gaming, iris: 'optin', pulse: true, systemPackages: GAMING_SYSTEM, systemProfile: profile(GAMING_SYSCTL), recommendedApps: merge(FIREFOX, GAMING_APPS), multiarch: true },
  { id: 'studio', size: 34, level: 1, apps: ['Blender', 'GIMP', 'Krita', 'Ardour', 'Kdenlive'], addons: ADDONS.studio, iris: 'optin', pulse: true, systemPackages: STUDIO_SYSTEM, systemProfile: profile({}), recommendedApps: merge(FIREFOX, STUDIO_APPS) },
  { id: 'pro', size: 22, level: 2, apps: ['VSCodium', 'Docker', 'Git', 'virt-manager'], addons: ADDONS.pro, iris: 'optin', pulse: true, systemPackages: PRO_SYSTEM, systemProfile: profile(PRO_SYSCTL), recommendedApps: merge(FIREFOX, PRO_APPS) },
  // Max: everything but Light's featherweight apps
  {
    id: 'max', size: 64, level: 2, apps: ['Home', 'Gaming', 'Studio', 'Pro'], addons: [], iris: 'default', pulse: true,
    systemPackages: merge(HOME_SYSTEM, GAMING_SYSTEM, STUDIO_SYSTEM, PRO_SYSTEM),
    systemProfile: profile({ ...GAMING_SYSCTL, ...PRO_SYSCTL }),
    recommendedApps: merge(FIREFOX, HOME_APPS, GAMING_APPS, STUDIO_APPS, PRO_APPS),
    multiarch: true,
  },
];

/** Max offers every pack, grouped by the edition it comes from. */
export const MAX_GROUPS: { from: Exclude<Edition, 'max' | 'light'>; addons: string[] }[] = [
  { from: 'home', addons: ADDONS.home },
  { from: 'gaming', addons: ADDONS.gaming },
  { from: 'studio', addons: ADDONS.studio },
  { from: 'pro', addons: ADDONS.pro },
];

export const editionInfo = (id: Edition): EditionInfo => EDITIONS.find((e) => e.id === id)!;
export const isEdition = (v: unknown): v is Edition => EDITION_IDS.includes(v as Edition);

/**
 * Everything an edition with these add-ons installs. `installEmpty` drops the recommended apps
 * (the edition's and its add-ons'), never the system part: drivers, daemons, the edition's
 * kernel settings and Iris's abilities (`systemProfile.llm`) stay as they are.
 */
export function editionPackages(id: Edition, addons: string[], installEmpty = false): PackageSet {
  const e = editionInfo(id);
  const allowed = id === 'max' ? MAX_GROUPS.flatMap((g) => g.addons) : e.addons;
  const chosen = addons.filter((a) => allowed.includes(a));
  const system = merge(e.systemPackages, ...chosen.map((a) => ADDON_SYSTEM[a] ?? NONE));
  if (installEmpty) return system;
  return merge(system, e.recommendedApps, ...chosen.map((a) => ADDON_PACKAGES[a]!));
}

/** /etc/lithe/edition.json, written by lithe-install. */
export interface EditionFile {
  edition: Edition;
  addons: string[];
  /** The recommended apps were skipped on purpose (not pending). */
  installEmpty?: boolean;
  /** Missing in files written before Iris. */
  irisPulse?: boolean;
  iris: boolean;
  /** The model chosen at install ('' or missing: none). */
  irisModel?: string;
  securityLevel: number;
  /** What couldn't be installed yet. */
  pending: PackageSet;
  multiarch: boolean;
}
