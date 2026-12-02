/**
 * Optional parts of the system that Settings works with. When one is missing, Settings shows
 * an "Install & Enable" card instead of controls that can't work (system/services/features
 * installs it with apt). Some come with an edition (docs/... Edition Lineup V4), some are in
 * every ISO since Settings v4 but missing on systems installed before.
 *
 * `probe`: a program on PATH, or an absolute path that exists once it is installed.
 */
export const FEATURES = {
  printing: { apt: ['cups', 'system-config-printer', 'printer-driver-all'], probe: 'lpstat', edition: 'home' },
  scanning: { apt: ['sane-utils', 'simple-scan'], probe: 'scanimage', edition: 'home' },
  firewall: { apt: ['ufw'], probe: '/usr/sbin/ufw', edition: null },
  snapshots: { apt: ['timeshift'], probe: 'timeshift', edition: 'base' },
  flatpak: { apt: ['flatpak'], probe: 'flatpak', edition: 'base' },
  gamemode: { apt: ['gamemode'], probe: 'gamemoded', edition: 'gaming' },
  mangohud: { apt: ['mangohud'], probe: 'mangohud', edition: 'gaming' },
  openvpn: { apt: ['network-manager-openvpn', 'openvpn'], probe: '/usr/lib/NetworkManager/VPN/nm-openvpn-service.name', edition: 'pro' },
  // in the ISO but off: "installed" here means turned on (the link systemctl enable makes);
  // "Install & Enable" turns it on (lithe-admin apt-install)
  dot: { apt: ['systemd-resolved'], probe: '/etc/systemd/system/dbus-org.freedesktop.resolve1.service', edition: null },
  zram: { apt: ['zram-tools'], probe: '/usr/sbin/zramswap', edition: 'light' },
  argyll: { apt: ['argyll'], probe: 'dispwin', edition: 'studio' },
  ddc: { apt: ['ddcutil'], probe: 'ddcutil', edition: 'base' },
  powerProfiles: { apt: ['power-profiles-daemon'], probe: 'powerprofilesctl', edition: 'base' },
  accessKeys: { apt: ['xkbset'], probe: 'xkbset', edition: 'base' },
  numlock: { apt: ['numlockx'], probe: 'numlockx', edition: 'base' },
  updatesAuto: { apt: ['unattended-upgrades'], probe: '/usr/bin/unattended-upgrade', edition: null },
  steamDevices: { apt: ['steam-devices'], probe: '/lib/udev/rules.d/60-steam-input.rules', edition: 'gaming' },
  vulkan: { apt: ['vulkan-tools'], probe: 'vulkaninfo', edition: 'base' },
  sounds: { apt: ['sound-theme-freedesktop'], probe: '/usr/share/sounds/freedesktop/stereo', edition: 'base' },
  // network time (chrony counts too: Settings asks timedatectl whether any service is there)
  timesync: { apt: ['systemd-timesyncd'], probe: '/usr/lib/systemd/systemd-timesyncd', edition: 'base' },
  inputRemapper: { apt: ['input-remapper'], probe: 'input-remapper-gtk', edition: 'gaming' },
} as const satisfies Record<string, { apt: readonly string[]; probe: string; edition: string | null }>;

export type FeatureId = keyof typeof FEATURES;
export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[];

/** Which features are installed. */
export type FeatureState = Record<FeatureId, boolean>;

/** A long administrator job (installing, updating) as the page follows it. */
export interface JobProgress {
  /** What runs ('feature:printing', 'edition', 'updates'...), or null when nothing does. */
  job: string | null;
  /** 0-100, or null while unknown. */
  percent: number | null;
  /** The last line of output. */
  line: string;
  /** The last job's result. */
  result: 'ok' | 'failed' | 'cancelled' | null;
  message?: string;
}
