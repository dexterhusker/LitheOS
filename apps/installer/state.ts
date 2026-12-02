import type { TranslationKey } from '@shared/i18n';
import type { AccentChoice, DiskInfo, InstallerProbe } from '@shared/ipc';
import { EDITIONS, MAX_GROUPS, editionInfo, type Edition, type EditionInfo } from '@shared/editions';
import { recommendTier, type IrisHardware, type IrisTierId } from '@shared/iris';

/**
 * Install LitheOS: everything the user chooses, kept in memory until "Install LitheOS" on the
 * review screen. Nothing is written to a disk before that (and the writing itself comes
 * later: this version shows the whole flow and plans the install, it doesn't carry it out).
 */

export type { Edition };
export type DiskMode = 'erase' | 'alongside' | 'manual';

/** One row of the manual partition table (a plan, not the disk). */
export interface PlanPart {
  id: number;
  /** /dev/nvme0n1p3, or null for a partition the plan creates. */
  device: string | null;
  size: number;
  fs: 'ext4' | 'btrfs' | 'fat32' | 'ntfs' | 'swap' | 'free' | 'other';
  mount: '' | '/' | '/boot/efi' | '/home' | '/var' | 'swap';
  format: boolean;
  flags: string[];
  /** It is there now (the plan may format, reuse or delete it). */
  existing: boolean;
  label: string | null;
}

export interface InstallState {
  // 02 Region & input
  zone: string | null;
  city: string | null;
  cityAt: [number, number] | null;
  clock24: boolean;
  dateOrder: 'dmy' | 'mdy';
  units: 'metric' | 'imperial';
  keyboard: { layout: string; variant: string; label: string };
  // 03 Disks
  disk: string | null;
  mode: DiskMode;
  fs: 'ext4' | 'btrfs';
  volumeLabel: string;
  /** Alongside: bytes given to LitheOS. */
  split: number;
  encrypt: boolean;
  passphrase: string;
  passphrase2: string;
  sameAsUser: boolean;
  plan: Record<string, PlanPart[]>;
  // 04 Edition
  edition: Edition;
  addons: string[];
  /** Skip the edition's recommended apps. */
  installEmpty: boolean;
  /** Iris Pulse, and full Iris AI (the local models). */
  irisPulse: boolean;
  iris: boolean;
  irisTier: IrisTierId | 'auto';
  // 05 Identity & workspace
  glyph: number;
  name: string;
  username: string;
  usernameEdited: boolean;
  hostname: string;
  hostnameEdited: boolean;
  password: string;
  password2: string;
  lockMode: 'password' | 'pin' | 'instant';
  pin: string;
  securityLevel: number | null;
  timeshift: boolean;
  timeshiftEvery: 'boot' | 'hourly' | 'daily' | 'weekly' | 'monthly';
  /** Snapshots kept (older ones are deleted). */
  timeshiftKeep: number;
  polarity: 'light' | 'dark';
  accent: AccentChoice;
  texture: string;
  pattern: number;
  glass: number;
  corners: 'sharp' | 'soft' | 'round';
  dockAlign: 'bottom' | 'left' | 'right';
  dockScale: number;
  dockBehavior: 'always' | 'autohide';
  chrome: 'pills' | 'minimal';
  closeBehavior: 'quit' | 'background';
  placement: 'center' | 'cascade' | 'smart';
  launcher: 'grid' | 'list';
  /** Desktop icons: kept on a preset grid (like Windows) or placed freely (like macOS). */
  desktopIcons: 'grid' | 'free';
}

export const initialState = (): InstallState => ({
  zone: null,
  city: null,
  cityAt: null,
  clock24: true,
  dateOrder: 'dmy',
  units: 'metric',
  keyboard: { layout: 'us', variant: '', label: 'English (US)' },
  disk: null,
  mode: 'erase',
  fs: 'ext4',
  volumeLabel: 'LitheOS',
  split: 0,
  encrypt: false,
  passphrase: '',
  passphrase2: '',
  sameAsUser: false,
  plan: {},
  edition: 'home',
  addons: [],
  installEmpty: false,
  irisPulse: true,
  iris: false,
  irisTier: 'auto',
  glyph: 0,
  name: '',
  username: '',
  usernameEdited: false,
  hostname: 'lithe-pc',
  hostnameEdited: false,
  password: '',
  password2: '',
  lockMode: 'password',
  pin: '',
  securityLevel: null,
  timeshift: true,
  timeshiftEvery: 'daily',
  timeshiftKeep: 5,
  polarity: 'dark',
  accent: 'blue',
  texture: 'default',
  pattern: 40,
  glass: 60,
  corners: 'soft',
  dockAlign: 'bottom',
  dockScale: 48,
  dockBehavior: 'always',
  chrome: 'pills',
  closeBehavior: 'quit',
  placement: 'center',
  launcher: 'grid',
  desktopIcons: 'grid',
});

// ------------------------------------------------------------------ editions

export const edition = editionInfo;
export { EDITIONS, MAX_GROUPS };
export type { EditionInfo };

export const LEVEL_KEYS: TranslationKey[] = [
  'inst.level.0',
  'inst.level.1',
  'inst.level.2',
  'inst.level.3',
  'inst.level.4',
  'inst.level.5',
];

// ------------------------------------------------------------------ Iris

export const irisHardware = (probe: InstallerProbe | null): IrisHardware => ({
  ram: probe?.memory ?? 0,
  vram: Math.max(0, ...(probe?.gpus.map((g) => g.vram ?? 0) ?? [0])),
  gpu: probe?.gpus.find((g) => g.vram)?.name ?? null,
});

/** The model this install downloads: '' without full Iris, or if nothing suits the computer. */
export function irisModel(s: InstallState, probe: InstallerProbe | null): IrisTierId | '' {
  if (!s.iris || editionInfo(s.edition).iris === 'locked') return '';
  return s.irisTier === 'auto' ? (recommendTier(irisHardware(probe)) ?? '') : s.irisTier;
}

// ------------------------------------------------------------------ helpers

export const GB = 1024 ** 3;

export function bytes(n: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 }).format(v)} ${units[i]}`;
}

/** "Dexter Pérez" -> "dexter" (a valid Linux user name). */
export function usernameFrom(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[^a-z_]+/, '')
    .slice(0, 31);
}

export const validUsername = (u: string) => /^[a-z_][a-z0-9_-]{0,30}$/.test(u) && !['root', 'daemon', 'bin', 'sys', 'live'].includes(u);
export const validHostname = (h: string) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h);

/** The plan of a disk as it is now (manual partitioning starts from it). */
export function planOf(d: DiskInfo): PlanPart[] {
  let id = 1;
  const parts: PlanPart[] = d.partitions.map((p) => ({
    id: id++,
    device: p.path,
    size: p.size,
    fs: p.fstype === 'vfat' ? 'fat32' : p.fstype === 'ext4' || p.fstype === 'btrfs' || p.fstype === 'ntfs' || p.fstype === 'swap' ? p.fstype : 'other',
    mount: '',
    format: false,
    flags: p.kind === 'esp' ? ['boot', 'esp'] : [],
    existing: true,
    label: p.label,
  }));
  if (d.free > GB / 2) {
    parts.push({ id: id++, device: null, size: d.free, fs: 'free', mount: '', format: false, flags: [], existing: false, label: null });
  }
  return parts;
}

/** The three rules the manual plan must pass (root ≥ 15 GB, an EFI partition, room for the edition). */
export function checkPlan(parts: PlanPart[], uefi: boolean, editionGb: number) {
  const root = parts.find((p) => p.mount === '/');
  const esp = parts.find((p) => p.mount === '/boot/efi' && p.fs === 'fat32');
  return {
    root: !!root && root.size >= 15 * GB,
    esp: !uefi || !!esp,
    fits: !!root && root.size >= (editionGb + 10) * GB,
  };
}
