/**
 * The contract between the windows (renderers) and system/ (Electron main).
 * Every service adds its part here; renderers only ever see `window.lithe`.
 *
 * Live data comes as *topics*: `subscribe(cb)` calls `cb` at once with the current value and
 * again on every change. Actions are plain functions; the ones that can fail return a result.
 */
import type { Language } from './i18n';
import type { DockPosition, GraphicsSettings, KeyboardLayout, OutputLayout, Settings, SettingsPatch } from './settingsSchema';
import type { Edition, EditionFile } from './editions';
import type { FeatureId, FeatureState, JobProgress } from './features';
import type {
  IrisArtifactResult,
  IrisAttachmentKind,
  IrisAttachResult,
  IrisAudit,
  IrisCardDecision,
  IrisChatState,
  IrisDownloadId,
  IrisQuickState,
  IrisSource,
  IrisTalkResult,
  IrisVoiceState,
  SpotlightRequest,
  IrisContinueResult,
  IrisEngine,
  IrisModelList,
  IrisPermissionsPatch,
  IrisResult,
  IrisRouteResult,
  IrisState,
  IrisTierId,
  IrisToolCall,
  IrisToolResult,
} from './iris';

import type {
  ActivitySnapshot,
  ContextReport,
  GraphApp,
  GraphHit,
  IntentRequest,
  NoteMeta,
  PdfAnnotation,
  PreviewFile,
  TaskItem,
} from './graph';
import type { PackageSource, StoreAppEntry, StoreFilters, StoreResult, StoreState } from './store';

export type { Language };
export type { StoreAppEntry, StoreProgressEvent, PackageSource, StoreState } from './store';

/** A live value owned by system/. */
export interface Topic<T> {
  get: () => Promise<T>;
  subscribe: (cb: (value: T) => void) => () => void;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------- settings
// Declared once in settingsSchema.ts (type, defaults and validation come from there).

export {
  ACCENTS,
  BUILTIN_WALLPAPERS,
  CORNERS,
  DOCK_POSITIONS,
  HOT_CORNER_ACTIONS,
  LOCK_DELAYS,
  PATTERNS,
  SCREEN_OFF_CHOICES,
  SUSPEND_CHOICES,
  WINDOW_CONTROLS,
} from './settingsSchema';
export type {
  Accent,
  AccentChoice,
  AppearanceSettings,
  Corners,
  DockPosition,
  DockSettings,
  GraphicsSettings,
  HotCornerAction,
  KeyboardLayout,
  OutputLayout,
  PatternKind,
  Settings,
  SettingsPatch,
  WindowControls,
} from './settingsSchema';

// ---------------------------------------------------------------- apps and windows

export interface AppInfo {
  /** Desktop file id ('firefox-esr.desktop') or 'lithe:<name>' for LitheOS's own apps. */
  id: string;
  name: string;
  genericName: string;
  comment: string;
  keywords: string[];
  /** URL of the icon (lithe://...), or null: draw a placeholder. */
  icon: string | null;
  /** File types the app can open (MimeType= of its .desktop file). */
  mimeTypes: string[];
  /** The launcher's group (from the .desktop file's Categories). */
  group: AppGroup;
}

/** The launcher's groups (Personalisation → Top Bar & Launcher → Categories). */
export const APP_GROUPS = ['home', 'gaming', 'studio', 'dev', 'system'] as const;
export type AppGroup = (typeof APP_GROUPS)[number];

/** Which group a .desktop file's Categories put an app in. */
export function appGroupOf(categories: string[]): AppGroup {
  const c = new Set(categories);
  if (c.has('Game')) return 'gaming';
  if (c.has('Development') || c.has('IDE')) return 'dev';
  const studio = ['AudioVideoEditing', 'Recorder', '2DGraphics', '3DGraphics', 'RasterGraphics', 'VectorGraphics', 'Photography', 'Midi', 'Mixer', 'Sequencer', 'Music'];
  if (studio.some((x) => c.has(x)) && !c.has('Player') && !c.has('Viewer')) return 'studio';
  if (c.has('System') || c.has('Settings') || c.has('TerminalEmulator') || c.has('Monitor') || c.has('PackageManager')) return 'system';
  return 'home';
}

export interface WindowInfo {
  /** X11 window id. */
  id: number;
  /** The installed app this window belongs to, if it could be matched. */
  appId: string | null;
  title: string;
  /** WM_CLASS class name (used for windows of unknown apps). */
  wmClass: string;
  /** The window's own icon, for windows of unknown apps. */
  icon: string | null;
  minimized: boolean;
}

/** Automatic time: `supported` is false when no time service (timesyncd, chrony) is installed. */
export interface NtpState {
  enabled: boolean;
  supported: boolean;
}

export interface WindowsState {
  /** Normal app windows, bottom to top of the stacking order. */
  windows: WindowInfo[];
  /** The window with keyboard focus (shell surfaces don't count), or null for the desktop. */
  activeId: number | null;
  /**
   * An app whose last window was just closed with "keep it running": like macOS it stays the
   * app in the top bar until another window or the desktop is chosen.
   */
  frontApp: string | null;
  /** Apps running with no window open (kept in the background). */
  background: string[];
}

export type LaunchResult = { ok: true } | { ok: false; error: 'not-found' | 'failed' };

// ---------------------------------------------------------------- hardware services

export interface WifiNetwork {
  ssid: string;
  /** 0-100 */
  strength: number;
  secure: boolean;
  /** A saved connection exists (no password needed). */
  known: boolean;
  active: boolean;
}

export interface NetworkState {
  /** NetworkManager reachable. */
  available: boolean;
  /** A Wi-Fi adapter exists. */
  wifiAvailable: boolean;
  wifiEnabled: boolean;
  connection: { kind: 'wifi' | 'ethernet' | 'other'; name: string; strength: number; ip: string | null } | null;
  /** Visible networks, strongest first. */
  networks: WifiNetwork[];
  /** SSID being connected to. */
  connecting: string | null;
}

/** Settings → Network → the current connection's details. */
export interface NetworkDetails {
  kind: 'wifi' | 'ethernet' | 'other';
  /** Wi-Fi network name, or the connection's name. */
  name: string;
  /** Network interface, e.g. enp0s3. */
  device: string;
  mac: string | null;
  /** Link speed in Mb/s. */
  speed: number | null;
  /** Address with prefix, e.g. 10.0.2.15/24. */
  ipv4: string[];
  ipv6: string[];
  gateway: string | null;
  dns: string[];
  /** Wi-Fi only: 'WPA2', 'WPA3', 'WPA', '802.1X', or 'open'. */
  security?: string;
  /** Wi-Fi only: 2.4, 5 or 6 (GHz). */
  band?: number | null;
  /** Wi-Fi only: 0-100. */
  signal?: number;
}

/** A saved NetworkManager connection. */
export interface NetProfile {
  uuid: string;
  /** Its name (the Wi-Fi network's name for Wi-Fi). */
  id: string;
  type: 'wifi' | 'ethernet' | 'vpn' | 'wireguard' | 'other';
  active: boolean;
  /** Network interface while active (wg0, tun0, wlan0). */
  device: string | null;
  /** Bytes received and sent on it since it connected (read when NetworkManager changes something). */
  rx: number;
  tx: number;
  /** VPNs started with it (Wi-Fi: "always use this VPN here"). */
  secondaries: string[];
}

export interface NetProfiles {
  connections: NetProfile[];
  hotspot: { uuid: string; active: boolean; ssid: string; band: '2.4' | '5' } | null;
  /** The Wi-Fi adapter can be a hotspot. */
  apCapable: boolean;
}

/** One connection's settings (Settings → Network → details). */
export interface ConnectionSettings {
  uuid: string;
  ipv4: { method: 'auto' | 'manual'; address: string; prefix: number; gateway: string; dns: string[]; ignoreAutoDns: boolean };
  ipv6: { method: 'auto' | 'disabled' };
  metered: 'unknown' | 'yes' | 'no';
  /** MAC address shown to the network: the card's own, or random (each time / per network). */
  mac: 'default' | 'permanent' | 'stable' | 'random';
  /** DNS-over-TLS: -1 default, 0 off, 1 when possible, 2 always (needs systemd-resolved). */
  dnsOverTls: number;
  autoconnect: boolean;
  secondaries?: string[];
}

/** Install LitheOS: a partition of a disk, as found (system/services/installer). */
export interface DiskPartition {
  path: string;
  /** Bytes. */
  size: number;
  fstype: string | null;
  label: string | null;
  mount: string | null;
  kind: 'esp' | 'swap' | 'reserved' | 'recovery' | 'data';
  /** Which system it seems to belong to. */
  os: 'windows' | 'linux' | null;
}

export interface DiskInfo {
  /** /dev/nvme0n1, /dev/sda... */
  path: string;
  model: string;
  size: number;
  /** Bytes not in any partition. */
  free: number;
  transport: string | null;
  removable: boolean;
  table: 'gpt' | 'msdos' | null;
  partitions: DiskPartition[];
  /** Another system found on it. */
  os: 'windows' | 'linux' | null;
  /** LitheOS is running from this disk (the USB stick): can't install on it. */
  liveMedium: boolean;
}

/** What the installer finds out about the computer (read-only). */
export interface InstallerProbe {
  cpu: string;
  cores: number;
  arch: string;
  /** Bytes of RAM. */
  memory: number;
  /** Video memory in bytes when known (dedicated cards). */
  gpus: { name: string; vendor: GpuInfo['vendor']; vram: number | null }[];
  firmware: 'uefi' | 'bios';
  secureBoot: boolean | null;
  disks: DiskInfo[];
}

/** What "Install LitheOS" installs (only "erase the whole disk" for now). */
export interface InstallPlan {
  disk: string;
  /** Name of the LitheOS partition. */
  label: string;
  hostname: string;
  username: string;
  realName: string;
  password: string;
  timeZone: string;
  keyboard: { layout: string; variant: string };
  /** What to install on top of the base (downloaded while installing). */
  edition: Edition;
  addons: string[];
  /** Skip the edition's recommended apps (system packages, Iris and the edition's settings still install). */
  installEmpty: boolean;
  /** Iris Pulse (commands without a model) on in the installed system. */
  irisPulse: boolean;
  /** Full Iris AI: the local model runtime. */
  iris: boolean;
  /** The model to download while installing ('' = none, e.g. no tier fits this computer). */
  irisModel: IrisTierId | '';
  /** 0-5, applied into the new system by lithe-security. */
  securityLevel: number;
  /** Automatic system snapshots (Timeshift), or null for none. */
  snapshots: { every: 'boot' | 'hourly' | 'daily' | 'weekly' | 'monthly'; keep: number } | null;
}

export interface InstallProgress {
  state: 'idle' | 'running' | 'done' | 'failed';
  /** 1-6, the installer's steps. */
  step: number;
  percent: number;
  /** Step 4: how much of Iris's model has been downloaded. */
  iris: number | null;
  /** Copying the system: share done and the file being written. */
  copy: { percent: number; file: string } | null;
  /** The helper's output (the last lines; the whole log is in `logFile`). */
  log: string[];
  error: string | null;
  /** Where the whole log is saved (null in test mode). */
  logFile: string | null;
}

/** The lock screen (system/surfaces/lock.ts). */
export interface LockState {
  locked: boolean;
  /** After several wrong passwords: no new try before this time (ms since 1970). */
  waitUntil: number;
  /** Live session: show that the password is "live". */
  liveHint: boolean;
}

/** LitheOS's open/save dialog (system/surfaces/filePicker.ts). */
export interface PickRequest {
  /** 'folder': choose a folder (the selected one, or the one shown). */
  mode: 'open' | 'save' | 'folder';
  title: string;
  /** Folder to start in. */
  defaultPath: string;
  /** Open: several files at once. */
  multiple?: boolean;
  /** Only files with these extensions (lowercase, no dot), e.g. ['png', 'jpg']. */
  extensions?: string[];
  /** Save: the proposed file name. */
  suggestedName?: string;
  /** Show pictures as thumbnails first (wallpapers, account picture). */
  pictures?: boolean;
}

/** One window in the dock's window previews. */
export interface WindowPreview {
  id: number;
  title: string;
  minimized: boolean;
  /** A picture of the window (data URL), null while it is taken or when minimised. */
  thumb: string | null;
}

/** The dock's window previews: the windows of one app. */
export interface DockPreviews {
  /** App id or WM_CLASS. */
  app: string;
  name: string;
  icon: string | null;
  position: DockPosition;
  items: WindowPreview[];
}

/** Where a tooltip goes, relative to its element. */
export type TipPlacement = 'below' | 'above' | 'left' | 'right';

export type ConnectResult =
  | { ok: true }
  | { ok: false; error: 'wrong-password' | 'not-found' | 'unsupported' | 'failed' };

export interface AudioState {
  available: boolean;
  /** 0-1 */
  volume: number;
  muted: boolean;
  /** Sound outputs (speakers, headphones, HDMI...); `active` is the default one. */
  outputs: { id: string; name: string; active: boolean }[];
}

/** Settings → Sound: microphones, balance, each app's sound (services/audio/mixer). */
export interface SoundState {
  available: boolean;
  /** Outputs by their PulseAudio name (where an app's sound can go). */
  sinks: { name: string; label: string; index: number }[];
  inputs: { name: string; label: string; volume: number; muted: boolean; active: boolean }[];
  streams: { index: number; app: string; title: string; icon: string | null; volume: number; muted: boolean; sink: string }[];
  /** The default output's left/right balance, -1..1. */
  balance: number;
  /** The microphone's level 0-1 (only while a page holds the meter). */
  level: number;
}

export interface BluetoothDevice {
  /** BlueZ object path. */
  id: string;
  name: string;
  connected: boolean;
  address: string;
  /** BlueZ's icon name: audio-headset, input-mouse, input-gaming... */
  kind: string;
  /** Battery 0-100 when the device reports it. */
  battery: number | null;
}

/** A Bluetooth headset's sound modes (PipeWire card profiles). */
export interface BtAudio {
  card: string;
  active: string;
  profiles: { name: string; description: string }[];
}

export interface BluetoothState {
  /** An adapter exists. */
  available: boolean;
  powered: boolean;
  /** Paired devices. */
  devices: BluetoothDevice[];
  /** Looking for new devices (Settings). */
  discovering: boolean;
  /** Devices found while discovering, not paired yet. */
  nearby: BluetoothDevice[];
  /** The name other devices see. */
  name: string;
}

export interface PowerState {
  battery: { percent: number; charging: boolean } | null;
  /** 0-1, null when the screen has no adjustable backlight. */
  brightness: number | null;
  canSuspend: boolean;
}

/** Settings → Storage (services/storage). Bytes. */
export interface StorageState {
  total: number;
  free: number;
  /** What fills the system disk; null until measured. */
  breakdown: { system: number; apps: number; personal: number; cache: number; trash: number } | null;
  analysing: boolean;
  disks: { id: string; model: string; size: number; removable: boolean; bus: string; health: 'good' | 'warning' | 'failing' | 'unknown'; temperature: number | null }[];
  /** Compressed swap in memory: its size, what it holds and what that takes. */
  zram: { size: number; used: number; compressed: number; algorithm: string } | null;
  swappiness: number;
}

/** Settings → Network → Firewall (ufw). */
export interface FirewallState {
  installed: boolean;
  enabled: boolean;
  incoming: 'allow' | 'deny' | 'reject';
  outgoing: 'allow' | 'deny' | 'reject';
  /** The rules (ufw status numbered), once loaded with the password; null before. */
  rules: string[] | null;
}

/** One part of the security level in force, as lithe-security reported it. */
export interface SecurityPart {
  /** shared/security.ts SECURITY_PARTS. */
  id: string;
  /** ok: in force; off: this level doesn't ask for it; reboot: after the next start. */
  state: 'ok' | 'off' | 'reboot' | 'unavailable' | 'failed' | 'later';
  why: string | null;
}

/** A USB device USBGuard is holding back. */
export interface UsbDevice {
  id: number;
  name: string;
}

/** Settings → Privacy & Security: the security level (system/services/security). */
export interface SecurityState {
  /** The level in force; null when none was ever applied (the live USB). */
  level: number | null;
  /** The level this computer is set to (chosen at install, or the one waiting for a restart). */
  saved: number | null;
  /** Leaving level 5: the level that starts with the next restart. */
  pending: number | null;
  /** Something only takes effect after restarting. */
  rebootRequired: boolean;
  parts: SecurityPart[];
  /** Cameras may be used (always false at level 5). */
  camera: boolean;
  /** "Ask before new USB devices" chosen by the user (levels below 4). */
  usbAsk: boolean;
  /** USBGuard is holding new devices back now. */
  usbGuard: boolean;
  blockedUsb: UsbDevice[];
  /** "Unlock full system access" lasts until this time (ms since 1970), or 0. */
  unlockedUntil: number;
  /** Level 5's outgoing allowlist. */
  allowOut: string[];
  /** For each entry with a domain name: the addresses it is allowed as. */
  allowResolved: Record<string, string[]>;
  /** The live USB: system folders and sudo stay open, nothing survives a restart. */
  live: boolean;
  /** sudo is limited to LitheOS's own helpers right now. */
  restricted: boolean;
  /** A change is being applied. */
  busy: boolean;
}

/** An account on this computer. */
export interface LocalUser {
  name: string;
  realName: string;
  /** In the sudo group. */
  admin: boolean;
  /** The one signed in now. */
  current: boolean;
}

/** Settings → Privacy & Security → Encryption & Keys. */
export interface KeysState {
  ssh: { file: string; type: string; comment: string; fingerprint: string }[];
  gpg: { id: string; uid: string; created: string }[];
  /** The disk is encrypted (LUKS); null when unknown. */
  encrypted: boolean | null;
}

/** A program that starts with the session (XDG autostart). */
export interface StartupEntry {
  /** Its .desktop file name. */
  id: string;
  name: string;
  comment: string;
  icon: string | null;
  enabled: boolean;
  /** Seconds after the session starts. */
  delay: number;
  /** Comes from the system (/etc/xdg/autostart): it can be turned off, not deleted. */
  system: boolean;
  command: string;
}

export interface SourcesState {
  flathub: boolean;
  backports: boolean;
  nonFree: boolean;
  /** Security updates install by themselves (unattended-upgrades). */
  autoUpdates: boolean;
}

export interface UpdatesState {
  /** When the list was last read (ms); null before. */
  checked: number | null;
  checking: boolean;
  apt: { name: string; version: string; from: string; security: boolean }[];
  flatpak: { id: string; name: string; version: string }[];
  /** An update needs a restart (a new kernel...). */
  rebootRequired: boolean;
}

/** Steps of installing a LitheOS update, in order. */
export type LitheUpdatePhase = "idle" | "tools" | "pull" | "install" | "build" | "deploy" | "done" | "failed";

/** One commit of the update repository (Version history). */
export interface LitheCommit {
  hash: string;
  short: string;
  subject: string;
  /** ISO 8601. */
  date: string;
}

/** Settings → Maintenance → Updates → LitheOS software: the installed build, its source checkout, and an update running. */
export interface LitheUpdateState {
  installed: { version: string; commit: string | null; date: string | null };
  repo: { path: string; remote: string; exists: boolean; branch: string | null; head: string | null; dirty: boolean };
  tools: { git: boolean; node: boolean; npm: boolean };
  /** behind: commits the remote has beyond the installed build; updates are available only when it is above 0. */
  check: { busy: boolean; at: number | null; behind: number; incoming: { hash: string; subject: string }[]; remoteHead: string | null; error: string | null };
  /** Recent commits of origin/<branch>, newest first (read after a fetch; from the last fetch otherwise). */
  history: LitheCommit[];
  job: { busy: boolean; phase: LitheUpdatePhase; log: string[]; error: string | null; needsHelper: boolean; /** The commit being installed; null: the newest. */ target: string | null };
}

/** A Timeshift snapshot. Tags: O on demand, B boot, H hourly, D daily, W weekly, M monthly. */
export interface Snapshot {
  name: string;
  date: string;
  tags: string[];
  comment: string;
}

export interface SnapshotSchedule {
  /** Timeshift knows where to keep them. */
  configured: boolean;
  boot: boolean;
  hourly: boolean;
  daily: boolean;
  weekly: boolean;
  monthly: boolean;
  /** How many of each to keep. */
  keep: number;
}

export interface PrintersState {
  printers: { name: string; description: string; state: 'idle' | 'printing' | 'stopped'; isDefault: boolean; uri: string }[];
  jobs: { id: string; printer: string; title: string; size: number }[];
  scanners: { id: string; name: string }[];
  /** Printers found and not added yet; null before looking. */
  found: { uri: string; name: string }[] | null;
  scanning: boolean;
}

/** A line of the system log. */
export interface LogLine {
  time: string;
  unit: string;
  message: string;
}

/** Settings → Gaming. */
export interface GamingState {
  /** The game in front now (Gaming mode on), or null. */
  active: { name: string; gamemode: boolean } | null;
  /** What games need, once checked. */
  checks: { multiarch: boolean; vulkan: string[]; gamemode: boolean; mangohud: boolean; steamDevices: boolean; steam: boolean } | null;
}

/** Settings → Power & Battery (services/power/extras). */
export interface PowerDetails {
  /** Plugged in (also true on desktops). */
  onAC: boolean;
  /** power-profiles-daemon's modes ('power-saver', 'balanced', 'performance'); empty without it. */
  profiles: string[];
  profile: string | null;
  battery: {
    /** Capacity left compared with new, 0-1. */
    health: number | null;
    cycles: number | null;
    /** Power drawn now, watts. */
    watts: number | null;
    /** Stop charging at this percent (null: not supported). */
    chargeLimit: number | null;
    chargeLimitSupported: boolean;
    path: string;
  } | null;
  canHibernate: boolean;
  /** The computer has a lid. */
  lid: boolean;
}

// ---------------------------------------------------------------- notifications

export interface Toast {
  id: number;
  appName: string;
  title: string;
  body: string;
  icon: string | null;
  actions: { key: string; label: string }[];
}

// ---------------------------------------------------------------- desktop

export interface DesktopItem {
  /** File name inside ~/Desktop; the item's id. */
  name: string;
  /** What to show (an app shortcut shows the app's name). */
  label: string;
  kind: 'folder' | 'file' | 'app';
  icon: string | null;
  col: number;
  row: number;
  /** Not a file in ~/Desktop: the home folder, the Trash or a drive (Personalisation →
   *  Desktop & Dock). They open, but can't be renamed or trashed. */
  virtual?: 'home' | 'trash' | 'drive';
}

export interface DesktopState {
  items: DesktopItem[];
  /** Grid size that fits the screen (column 0 is the rightmost one). */
  cols: number;
  rows: number;
}

export type FileResult = { ok: true; name?: string } | { ok: false; error: 'exists' | 'invalid' | 'failed' };

export interface FileInfo {
  name: string;
  kind: DesktopItem['kind'];
  /** Mime type, e.g. 'image/png' or 'inode/directory'. */
  mime: string;
  /** Bytes (files) or number of items (folders). */
  size: number;
  path: string;
  modified: number;
  icon: string | null;
}

export interface DisplayInfo {
  bounds: Rect;
  workArea: Rect;
}

// ---------------------------------------------------------------- shell

export type PopupName = 'controlcentre' | 'calendar' | 'launcher';

export interface MenuItem {
  id: string;
  label: string;
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
}
/** A menu entry, or null for a separator line. */
export type MenuEntry = MenuItem | null;

export interface MenuRequest {
  items: MenuEntry[];
  /** The element the menu belongs to, in the asking window's coordinates. */
  anchor: Rect;
  /** Open below the anchor (top bar), above it (dock), beside it (side dock), or at its
   *  top-left corner (pointer). */
  placement: 'below' | 'above' | 'left' | 'right' | 'pointer';
}

export interface DialogRequest {
  /**
   * confirm: Cancel / OK (answer true/false); info: OK; password: a password field (answer
   * the password or null); choice: the given buttons (answer the chosen id or null).
   */
  kind: 'confirm' | 'info' | 'password' | 'choice';
  title: string;
  message?: string;
  icon?: string | null;
  /** Label/value rows (info). */
  rows?: [string, string][];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  /** choice: buttons from left to right; the last one is the default (Enter). */
  buttons?: { id: string; label: string; danger?: boolean }[];
  /** Answer "cancel" by itself after this long (e.g. "keep this resolution?"). */
  timeoutMs?: number;
  /** password: shown in red under the field (e.g. after a wrong password). */
  error?: string;
}

export type DialogAnswer = boolean | string | null;

// ---------------------------------------------------------------- app windows

export interface FrameState {
  maximized: boolean;
  fullscreen: boolean;
  focused: boolean;
}

/** Where a window is dragged from: its header, or one of its edges/corners. */
export type DragHandle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

// ---------------------------------------------------------------- files

export interface FileEntry {
  name: string;
  path: string;
  kind: 'folder' | 'file' | 'app';
  mime: string;
  /** Bytes (files); folders: -1 (not counted while listing). */
  size: number;
  modified: number;
  icon: string | null;
  hidden: boolean;
  /** Trash only: where it was and when it was deleted. */
  trash?: { originalPath: string; deleted: number };
}

export interface FolderListing {
  path: string;
  entries: FileEntry[];
}

export interface Drive {
  id: string;
  label: string;
  /** Mounted: where. */
  mountPoint: string | null;
  removable: boolean;
  size: number;
}

export interface Places {
  home: string;
  desktop: string;
  documents: string;
  downloads: string;
  pictures: string;
  music: string;
  videos: string;
  drives: Drive[];
}

export const TRASH_PATH = 'trash:///';

export type FilesResult = { ok: true; names?: string[] } | { ok: false; error: 'exists' | 'invalid' | 'denied' | 'protected' | 'failed'; message?: string };

// ---------------------------------------------------------------- system (Settings)

/** One resolution of a screen and the refresh rates it offers (Hz, as xrandr lists them). */
export interface DisplayMode {
  /** '1920x1080' ('1920x1080i' interlaced) */
  size: string;
  width: number;
  height: number;
  rates: number[];
  /** The screen's own (native) resolution. */
  preferred: boolean;
}

/** A video output (HDMI-1, eDP-1...) and what is connected to it. */
export interface DisplayOutput {
  name: string;
  /** The monitor's name from its EDID ("DELL P2419H"), else the output's name. */
  label: string;
  /** Identifies the monitor (EDID maker, model, serial); null without EDID. */
  edidId: string | null;
  connected: boolean;
  enabled: boolean;
  primary: boolean;
  /** A laptop's own screen. */
  builtin: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  mode: string | null;
  rate: number | null;
  modes: DisplayMode[];
  /** Physical size in mm (0 when unknown). */
  mmWidth: number;
  mmHeight: number;
}

/** Settings → System → Display. */
export interface DisplayState {
  outputs: DisplayOutput[];
  /** External monitors whose brightness can be set over DDC/CI (ddcutil). */
  ddc: { id: number; label: string; value: number; max: number }[];
  /** Variable refresh rate: whether the driver can, and if a change waits for a restart. */
  vrr: { supported: boolean; driver: string | null; restartNeeded: boolean };
  /** An ambient light sensor exists (auto-brightness). */
  ambientLight: boolean;
  /** Night light is tinting the screen now. */
  nightLightActive: boolean;
}

export interface GpuInfo {
  /** PCI slot, e.g. 01:00.0. */
  slot: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'virtual' | 'other';
  name: string;
  /** Kernel driver in use (nouveau, nvidia, amdgpu, radeon, i915, xe, vmwgfx...). */
  driver: string | null;
}

/** The window switcher (Alt+Tab): the windows in it and the chosen one. */
export interface SwitcherState {
  items: { id: number; title: string; app: string; icon: string | null; thumb: string | null; minimized: boolean }[];
  index: number;
  style: 'thumbnails' | 'icons';
}

/** A graphics card's live state (Settings → Graphics, while open). */
export interface GpuLive {
  slot: string;
  name: string;
  /** °C */
  temperature: number | null;
  /** RPM (AMD) or % (NVIDIA). */
  fan: number | null;
  /** MHz */
  clock: number | null;
  vramUsed: number | null;
  vramTotal: number | null;
  /** AMD: 'auto' | 'low' | 'high' (and its sysfs file). */
  powerLevel: string | null;
  powerLevelPath: string | null;
}

export type VmKind = 'virtualbox' | 'vmware' | 'kvm' | 'other';

/** Settings → System → Graphics. */
export interface GraphicsInfo {
  gpus: GpuInfo[];
  /** Chromium draws LitheOS with the GPU now. */
  accelerated: boolean;
  /** The acceleration setting LitheOS started with (a different one needs a restart). */
  startedWith: GraphicsSettings['acceleration'];
  /** LitheOS started with no compositor (turning it on again, or off, needs a restart). */
  startedCompositorOff: boolean;
  /** OpenGL renderer Chromium uses, e.g. "Mesa Intel(R) UHD Graphics 620". */
  renderer: string | null;
  /** picom's renderer now (null: no compositor). */
  compositor: 'glx' | 'xrender' | null;
  /** The chosen renderer failed to start (it fell back to the CPU). */
  compositorError: boolean;
  /** An NVIDIA card: the driver package nvidia-detect recommends, and whether it is in use. */
  nvidia: { package: string; installed: boolean } | null;
  /** Running in a virtual machine: its guest tools (screen resize, clipboard...). */
  vm: { kind: VmKind; tools: 'running' | 'installed' | 'missing' | 'unsupported'; package: string | null } | null;
  /** An installation running now. */
  busy: 'nvidia' | 'guest' | null;
}

export interface XkbLayout {
  layout: string;
  variant: string;
  /** English description from the XKB database, e.g. "Catalan (Spain, with middle-dot L)". */
  description: string;
}

export interface SystemInfo {
  version: string;
  base: string;
  kernel: string;
  hostname: string;
  cpu: string;
  cores: number;
  memory: number;
  graphics: string;
  /** Chromium draws LitheOS with the GPU ('hardware') or the CPU ('software'). */
  acceleration: 'hardware' | 'software';
  disk: { total: number; free: number };
}

export interface AccountInfo {
  username: string;
  realName: string;
  /** URL of the picture, or null. */
  picture: string | null;
}

export interface PackageInfo {
  appId: string;
  /** Debian package, or null (LitheOS app, flatpak, unknown). */
  pkg: string | null;
  /** Installed size in bytes. */
  size: number;
  removable: boolean;
  /** Where it comes from: LitheOS itself, Debian (apt), Flathub. */
  source: 'builtin' | 'apt' | 'flatpak' | 'other';
  /** The Flatpak app id, for Flatpak apps. */
  flatpak: string | null;
}

export interface UninstallPreview {
  pkg: string;
  /** Every package apt would remove. */
  removes: string[];
  /** Packages LitheOS needs that would go too: then it refuses. */
  blocked: string[];
}

export const DEFAULT_APP_KINDS = ['browser', 'mail', 'files', 'text', 'image', 'audio', 'video'] as const;
export type DefaultAppKind = (typeof DEFAULT_APP_KINDS)[number];
export type DefaultApps = Record<DefaultAppKind, { current: string | null; candidates: string[] }>;

/** An action that needs administrator rights (asks for the password when needed). */
export type AdminResult = { ok: true } | { ok: false; error: 'cancelled' | 'denied' | 'failed'; message?: string };

// ---------------------------------------------------------------- editor, terminal

export interface OpenedFile {
  path: string;
  name: string;
  text: string;
}

// ---------------------------------------------------------------- the API

export interface LitheAPI {
  /** Where we run: 'linux' on LitheOS, 'win32' when developing on Windows. */
  platform: string;
  /** Live desktop session under X11 (false in development on Windows). */
  isDesktopSession: boolean;
  /** A compositor (picom) runs: this window may be see-through (rounded corners, glass). */
  compositing: boolean;
  /** Settings at the moment the window was created (applied before the first paint). */
  initialSettings: Settings;
  version: string;

  settings: Topic<Settings> & {
    set: (patch: SettingsPatch) => void;
  };

  display: Topic<DisplayInfo>;
  /** URL of the wallpaper picture, or null for the default (drawn in CSS). */
  wallpaper: Topic<string | null>;
  /** URLs of the user's recent wallpaper pictures (Settings thumbnails), by path. */
  recentWallpapers: Topic<Record<string, string | null>>;

  apps: Topic<AppInfo[]> & {
    /**
     * Start an app; `files` are paths to open with it. Opening an app that has windows brings
     * them forward, unless `newWindow` (the dock's "New Window").
     */
    launch: (id: string, files?: string[], newWindow?: boolean) => Promise<LaunchResult>;
  };

  windows: Topic<WindowsState> & {
    /** The desktop was clicked: no app is in front any more. */
    desktopClicked: () => void;
    /** Dock click: launch, focus, or minimise when it already has focus. */
    toggleApp: (appId: string) => Promise<LaunchResult>;
    /** Focus the windows of an unmatched app (by WM_CLASS). */
    toggleClass: (wmClass: string) => void;
    closeApp: (appIdOrClass: string) => void;
    focus: (id: number) => void;
    minimise: (id: number) => void;
    close: (id: number) => void;
    /** Kill the processes behind an app's windows (top bar app menu). */
    forceQuit: (appIdOrClass: string) => void;
  };

  dock: {
    pin: (appId: string) => void;
    unpin: (appId: string) => void;
    /** The dock is being hovered / has a menu open (keeps an auto-hiding dock visible). */
    setHover: (hover: boolean) => void;
    /** Thickness of the dock at rest (reserved along its screen edge). */
    setRestSize: (size: number) => void;
    /** Whether an auto-hiding dock is currently hidden. */
    hidden: Topic<boolean>;
    /**
     * Hovering an app with several windows: show their previews next to `rect` (the icon, in
     * the dock's coordinates); null: the pointer left (they close unless it moves onto them).
     */
    preview: (appIdOrClass: string | null, rect?: Rect) => void;
    /** The previews window's page: what to show, and what the user does in it. */
    previews: Topic<DockPreviews | null>;
    previewHover: (hover: boolean) => void;
    previewActivate: (windowId: number) => void;
    previewClose: (windowId: number) => void;
  };

  network: Topic<NetworkState> & {
    setWifiEnabled: (on: boolean) => void;
    scan: () => void;
    connect: (ssid: string, password?: string) => Promise<ConnectResult>;
    disconnect: () => void;
    /** Delete the saved connection of a network. */
    forget: (ssid: string) => void;
    /** The current connection's details, or null when not connected. */
    details: () => Promise<NetworkDetails | null>;
    /** Every saved connection (Wi-Fi, wired, VPN), the hotspot. */
    profiles: Topic<NetProfiles>;
    getSettings: (uuid: string) => Promise<ConnectionSettings | null>;
    updateSettings: (uuid: string, patch: Partial<ConnectionSettings>) => Promise<boolean>;
    forgetProfile: (uuid: string) => Promise<boolean>;
    /** Connect or disconnect a saved connection (VPNs). */
    setActive: (uuid: string, on: boolean) => Promise<boolean>;
    connectHidden: (ssid: string, password: string) => Promise<boolean>;
    importVpn: () => Promise<'ok' | 'cancelled' | 'failed' | 'needs-openvpn'>;
    /** Start (with a name, password and band) or stop the hotspot. */
    hotspot: (on: boolean, ssid?: string, password?: string, band?: '2.4' | '5') => Promise<boolean>;
  };

  audio: Topic<AudioState> & {
    /** 0-1, up to 1.5 when Sound → Allow above 100 % is on. */
    setVolume: (volume: number) => void;
    setMuted: (muted: boolean) => void;
    setOutput: (id: string) => void;
  };

  sound: Topic<SoundState> & {
    setInput: (name: string) => Promise<boolean>;
    setInputVolume: (v: number) => Promise<boolean>;
    setInputMuted: (m: boolean) => Promise<boolean>;
    setBalance: (b: number) => Promise<boolean>;
    setStream: (index: number, patch: { volume?: number; muted?: boolean; sink?: string }) => Promise<boolean>;
    /** A tone from the left or right speaker. */
    test: (channel: 'left' | 'right') => Promise<boolean>;
    /** Keep the microphone level coming (while the page shows it). */
    meter: (on: boolean) => void;
  };

  bluetooth: Topic<BluetoothState> & {
    setPowered: (on: boolean) => void;
    connect: (id: string) => Promise<boolean>;
    disconnect: (id: string) => Promise<boolean>;
    setDiscovering: (on: boolean) => void;
    pair: (id: string) => Promise<boolean>;
    /** Forget a paired device. */
    remove: (id: string) => Promise<boolean>;
    /** The name other devices see. */
    setName: (name: string) => Promise<boolean>;
    /** A headset's sound modes (by its address), or null. */
    audio: (address: string) => Promise<BtAudio | null>;
    setAudioProfile: (card: string, profile: string) => Promise<boolean>;
  };

  power: Topic<PowerState> & {
    setBrightness: (value: number) => void;
    shutdown: () => void;
    restart: () => void;
    suspend: () => void;
    details: Topic<PowerDetails>;
    setProfile: (name: string) => Promise<boolean>;
    /** 80 or 100 (%), where the battery supports it. */
    setChargeLimit: (percent: number) => Promise<AdminResult>;
    hibernate: () => Promise<boolean>;
  };

  notifications: Topic<Toast[]> & {
    dismiss: (id: number) => void;
    /** Click on a toast (key 'default') or on one of its buttons. */
    invoke: (id: number, key: string) => void;
    /** Pointer over the toasts: pause auto-dismiss. */
    hold: (on: boolean) => void;
  };

  desktop: Topic<DesktopState> & {
    open: (name: string) => Promise<'ok' | 'untrusted' | 'failed'>;
    /** Marks an untrusted app shortcut as trusted (executable) and starts it. */
    trustAndOpen: (name: string) => void;
    rename: (name: string, newName: string) => Promise<FileResult>;
    trash: (names: string[]) => Promise<FileResult>;
    move: (moves: { name: string; col: number; row: number }[]) => void;
    moveInto: (names: string[], folder: string) => Promise<FileResult>;
    newFolder: (col: number, row: number) => Promise<FileResult>;
    info: (name: string) => Promise<FileInfo | null>;
    createShortcut: (appId: string) => Promise<FileResult>;
    chooseWallpaper: () => void;
    /** Slideshow: pick its folder (turns the slideshow on); the chosen folder, or null. */
    chooseSlideshowFolder: () => Promise<string | null>;
    /** Slideshow: the next picture now. */
    nextWallpaper: () => Promise<boolean>;
    /** The lock screen's own picture (also switches the lock screen to it). */
    chooseLockPicture: () => Promise<string | null>;
  };

  shell: {
    /** Open or close a popup, under `anchor` (the button, in the asking window's coordinates). */
    toggle: (popup: PopupName, anchor?: Rect) => void;
    /** Close the popup/menu/dialog this window is. */
    close: () => void;
    /** Which popup is open (to highlight its button). */
    open: Topic<PopupName | null>;
    menu: (req: MenuRequest) => Promise<string | null>;
    /** confirm/info: true when confirmed. */
    dialog: (req: DialogRequest) => Promise<boolean>;
    /** choice: the chosen button id, or null. */
    choose: (req: DialogRequest) => Promise<string | null>;
    /** Content-sized surfaces report the size they need; the window follows. */
    setSize: (size: { width: number; height: number }) => void;
    /**
     * Show a tooltip next to `rect` (this window's coordinates), or hide it (null). Usually done
     * for you: elements with data-tip (or title) get one on hover (shared/app/tooltips.ts).
     */
    tip: (text: string | null, rect?: Rect, placement?: TipPlacement) => void;
    /** The top bar's page: the token colours other apps' title bars are drawn with. */
    wmColors: (colors: { surface: string; text: string; muted: string; border: string; danger: string; dotClose?: string; dotMin?: string; dotFull?: string }) => void;
    /** The tooltip window's text (that window's page only). */
    tipText: Topic<string | null>;
    /** Called each time this surface is shown (popups, launcher, menu, dialog). */
    onShown: (cb: () => void) => () => void;
    /** Payload of the menu/dialog window. */
    menuRequest: Topic<MenuRequest | null>;
    dialogRequest: Topic<DialogRequest | null>;
    /** The menu/dialog window answers. */
    answer: (value: DialogAnswer) => void;
  };

  /** The window of one of LitheOS's apps (shared app frame). */
  frame: {
    state: Topic<FrameState>;
    minimize: () => void;
    toggleMaximize: () => void;
    toggleFullScreen: () => void;
    close: () => void;
    /** The window has unsaved changes (a restart of LitheOS waits for them). */
    setEdited: (edited: boolean) => void;
    /** Header/edge drags: the page follows the pointer (screen coordinates). */
    drag: (phase: 'start' | 'move' | 'end', handle: DragHandle, screenX: number, screenY: number) => void;
    /** Paths the app was opened with (and later "open these too" requests). */
    onOpen: (cb: (paths: string[]) => void) => () => void;
  };

  clipboard: {
    readText: () => Promise<string>;
    writeText: (text: string) => void;
    /** Files copied or cut in Files (or on the desktop). */
    readFiles: () => Promise<{ paths: string[]; cut: boolean }>;
    writeFiles: (paths: string[], cut: boolean) => void;
  };

  files: {
    places: Topic<Places>;
    list: (path: string, showHidden: boolean) => Promise<FolderListing | { error: 'missing' | 'denied' }>;
    /** Calls `cb` when the folder's contents change (until unsubscribed). */
    watch: (path: string, cb: () => void) => () => void;
    open: (path: string) => Promise<boolean>;
    openWith: (path: string, appId: string) => Promise<boolean>;
    /** Installed apps that can open this file (MimeType), default first. */
    appsFor: (path: string) => Promise<AppInfo[]>;
    copy: (paths: string[], destDir: string) => Promise<FilesResult>;
    move: (paths: string[], destDir: string) => Promise<FilesResult>;
    rename: (path: string, newName: string) => Promise<FilesResult>;
    newFolder: (dir: string) => Promise<FilesResult>;
    trash: (paths: string[]) => Promise<FilesResult>;
    restore: (paths: string[]) => Promise<FilesResult>;
    deleteForever: (paths: string[]) => Promise<FilesResult>;
    emptyTrash: () => Promise<FilesResult>;
    info: (path: string) => Promise<FileInfo | null>;
    search: (dir: string, query: string) => Promise<FileEntry[]>;
    mount: (driveId: string) => Promise<FilesResult>;
    unmount: (driveId: string) => Promise<FilesResult>;
  };

  system: {
    /** Restart LitheOS itself (apps keep running). */
    restartShell: () => void;
    info: () => Promise<SystemInfo>;
    keyboardLayouts: () => Promise<XkbLayout[]>;
    timeZone: Topic<string>;
    setTimeZone: (zone: string) => Promise<AdminResult>;
  };

  graphics: Topic<GraphicsInfo> & {
    refresh: () => Promise<boolean>;
    installNvidia: () => Promise<AdminResult>;
    installGuestTools: () => Promise<AdminResult>;
    /** Installed but not running (they normally start with LitheOS). */
    startGuestTools: () => void;
    live: Topic<GpuLive[]>;
    /** Keep the live state coming (while the page shows it). */
    hold: (on: boolean) => void;
    setPowerLevel: (file: string, level: 'auto' | 'low' | 'high') => Promise<AdminResult>;
    gpuMode: () => Promise<'hybrid' | 'dedicated'>;
    setGpuMode: (mode: 'hybrid' | 'dedicated') => Promise<AdminResult>;
  };

  account: Topic<AccountInfo> & {
    setRealName: (name: string) => Promise<boolean>;
    choosePicture: () => Promise<boolean>;
    changePassword: (current: string, next: string) => Promise<{ ok: true } | { ok: false; error: 'wrong' | 'weak' | 'failed'; message?: string }>;
  };

  packages: {
    describe: (appIds: string[]) => Promise<PackageInfo[]>;
    preview: (appId: string) => Promise<UninstallPreview | null>;
    uninstall: (appId: string) => Promise<AdminResult>;
    defaults: Topic<DefaultApps>;
    setDefault: (kind: DefaultAppKind, appId: string) => Promise<boolean>;
    /** A Flatpak app's own data: its cache, or everything. */
    clearData: (appId: string, what: 'cache' | 'all') => Promise<boolean>;
    /** The app that opens a file type, and the ones that can. */
    mimeDefault: (mime: string) => Promise<{ current: string | null; candidates: string[] } | null>;
    setMimeDefault: (mime: string, appId: string) => Promise<boolean>;
  };

  editor: {
    /** Open dialog; the chosen files' contents. */
    openDialog: () => Promise<OpenedFile[]>;
    /** A file this window was opened with or chose before. */
    read: (path: string) => Promise<OpenedFile | { error: 'missing' | 'binary' | 'too-big' | 'denied' }>;
    save: (path: string, text: string) => Promise<boolean>;
    saveAs: (text: string, suggestedName: string) => Promise<{ path: string; name: string } | null>;
  };

  /** The Personal Graph and what Iris can ask the apps (docs/litheos_app_suite_personal_graph_architecture.md). */
  graph: {
    /** The native apps that are installed: each has a namespace and a row in IrisAI → Permissions. */
    apps: Topic<GraphApp[]>;
    /** An app page searches its own records. */
    search: (text: string, limit?: number) => Promise<GraphHit[]>;
    /** An app window says what it shows (the open file, the selected text). */
    report: (report: ContextReport) => void;
    /** An app intent (open, search, create, summarize), run like any Iris action: checked against the level and the app's Allow / Ask / Block, asked about if needed, written to the log. */
    intent: (req: IntentRequest) => Promise<IrisToolResult>;
  };

  notes: Topic<NoteMeta[]> & {
    dir: () => Promise<string>;
    read: (path: string) => Promise<string | null>;
    write: (path: string, text: string) => Promise<boolean>;
    create: (title?: string, text?: string) => Promise<string | null>;
    rename: (path: string, title: string) => Promise<string | null>;
    remove: (path: string) => Promise<boolean>;
    /** Checklist lines become tasks; the number added (-1: failed). */
    toTasks: (path: string) => Promise<number>;
  };

  tasks: Topic<TaskItem[]> & {
    add: (title: string, options?: { notes?: string; due?: string | null; flagged?: boolean }) => Promise<TaskItem | null>;
    update: (id: string, patch: { title?: string; notes?: string; due?: string | null; flagged?: boolean; done?: boolean }) => Promise<TaskItem | null>;
    remove: (id: string) => Promise<boolean>;
    clearDone: () => Promise<number>;
  };

  activity: Topic<ActivitySnapshot> & {
    snapshot: () => Promise<ActivitySnapshot>;
    /** Keep sampling while the window shows the numbers. */
    hold: (on: boolean) => void;
    end: (pid: number, force: boolean) => Promise<boolean>;
  };

  preview: {
    describe: (path: string) => Promise<PreviewFile | null>;
    bytes: (path: string) => Promise<Uint8Array | null>;
    /** The text of what is being looked at, so Iris can find it later. */
    index: (path: string, text: string) => Promise<boolean>;
    annotations: (path: string) => Promise<PdfAnnotation[]>;
    saveAnnotations: (path: string, list: PdfAnnotation[]) => Promise<boolean>;
  };

  store: Topic<StoreState> & {
    list: (refresh?: boolean) => Promise<StoreAppEntry[]>;
    search: (query: string, filters?: StoreFilters) => Promise<StoreAppEntry[]>;
    install: (packageName: string, source: PackageSource) => Promise<StoreResult>;
    remove: (packageName: string, source: PackageSource, purgeData: boolean) => Promise<StoreResult>;
    updateAll: () => Promise<StoreResult>;
    installBundle: (edition: Edition) => Promise<StoreResult>;
    dismiss: (jobId: string) => Promise<boolean>;
  };

  lock: Topic<LockState> & {
    /** Lock the screen now. */
    lock: () => void;
    /** The lock screen's page: true when the password was right (the screen then unlocks). */
    unlock: (password: string) => Promise<boolean>;
  };

  installer: {
    /** Processor, memory, graphics, firmware and disks (nothing is changed). */
    probe: () => Promise<InstallerProbe>;
    /** Erases `plan.disk` and installs LitheOS on it; true when it worked. */
    install: (plan: InstallPlan) => Promise<boolean>;
    progress: Topic<InstallProgress>;
  };

  /** The open/save dialog's own page. */
  picker: {
    request: () => Promise<PickRequest | null>;
    /** The chosen paths, or null to cancel. */
    answer: (paths: string[] | null) => void;
    /** Moving the dialog by its header. */
    drag: (phase: 'start' | 'move' | 'end') => void;
  };

  pty: {
    create: (cols: number, rows: number) => Promise<number>;
    write: (id: number, data: string) => void;
    resize: (id: number, cols: number, rows: number) => void;
    kill: (id: number) => void;
    onData: (cb: (id: number, data: string) => void) => () => void;
    onExit: (cb: (id: number) => void) => () => void;
  };

  // ---------------------------------------------------------------- Settings v4

  /** Optional parts of the system (shared/features.ts): installed or not; installing one. */
  features: Topic<FeatureState> & {
    install: (id: FeatureId) => Promise<AdminResult>;
  };
  /** The long administrator job running now (installing, updating), for progress bars. */
  adminJob: Topic<JobProgress>;
  input: Topic<InputState> & {
    /** Make layout i (of settings.keyboard.layouts) the active one. */
    setLayout: (i: number) => Promise<boolean>;
    /** Keyboard backlight 0-1. */
    setKbdBacklight: (v: number) => Promise<boolean>;
  };
  /** What is playing, and its controls (the lock screen). */
  media: Topic<MediaState | null> & {
    command: (what: 'PlayPause' | 'Next' | 'Previous') => Promise<boolean>;
  };
  /** The lock screen's own picture (Personalisation → Lock Screen), as a URL; null = none. */
  lockPicture: Topic<string | null>;
  /** Live load (sampled only while shown; a page holds it while open). */
  monitor: Topic<MonitorSample> & {
    hold: (on: boolean) => void;
  };
  /** Screens: arrangement, resolution, refresh rate, rotation; brightness of external ones. */
  monitors: Topic<DisplayState> & {
    /** Try an arrangement; it is kept only if confirmed within 15 s (else put back). */
    apply: (layout: OutputLayout[]) => Promise<'kept' | 'reverted' | 'failed'>;
    /** A big number on each screen for a few seconds. */
    identify: () => void;
    setDdcBrightness: (id: number, value: number) => Promise<boolean>;
    /** Variable refresh rate on/off (written for X; applies after a restart). */
    setVrr: (on: boolean) => Promise<AdminResult>;
    /** Pick an ICC profile and load it into this screen (Argyll); the file, or null. */
    loadIcc: (output: string) => Promise<string | null>;
    clearIcc: (output: string) => Promise<boolean>;
  };
  storage: Topic<StorageState> & {
    /** Measure what fills the disk (takes a while; kept 10 minutes unless forced). */
    analyse: (force?: boolean) => Promise<boolean>;
    clean: () => Promise<AdminResult>;
    setSwappiness: (v: number) => Promise<AdminResult>;
    /** zram's size as a share of memory (%). */
    setZram: (percent: number) => Promise<AdminResult>;
    refresh: () => Promise<boolean>;
  };
  /** Alt+Tab's own window. */
  switcher: Topic<SwitcherState | null> & {
    /** Switch to the chosen window (Alt released, or a click on index). */
    commit: (index?: number) => void;
    cancel: () => void;
    step: (by: number) => void;
  };
  firewall: Topic<FirewallState> & {
    /** Read the rules (asks for the password). */
    loadRules: () => Promise<AdminResult>;
    /** Several ufw actions at once ("enable", "default deny incoming", "allow 22/tcp", "delete 3"). */
    apply: (actions: string[]) => Promise<AdminResult>;
  };
  /** Security Levels. Anything that lowers protection always asks for the password. */
  security: Topic<SecurityState> & {
    setLevel: (level: number) => Promise<AdminResult>;
    setCamera: (allowed: boolean) => Promise<AdminResult>;
    setUsbAsk: (on: boolean) => Promise<AdminResult>;
    /** Answer for a blocked USB device. */
    usbDecision: (id: number, what: 'once' | 'always' | 'block') => Promise<AdminResult>;
    /** Level 5's outgoing allowlist (shared/security.ts ALLOW_OUT_RE). */
    allowOut: (action: 'add' | 'del', spec: string) => Promise<AdminResult>;
    /** Levels 3-4: system folders and full sudo for UNLOCK_MINUTES. */
    unlock: () => Promise<AdminResult>;
    relock: () => Promise<AdminResult>;
  };
  users: Topic<LocalUser[]> & {
    refresh: () => Promise<boolean>;
    add: (name: string, realName: string, password: string, admin: boolean) => Promise<AdminResult>;
    remove: (name: string) => Promise<AdminResult>;
    setAdmin: (name: string, admin: boolean) => Promise<AdminResult>;
  };
  /** Setting the clock from the internet (null: unknown). */
  ntp: Topic<NtpState | null> & {
    set: (on: boolean) => Promise<AdminResult>;
  };
  keys: Topic<KeysState> & {
    refresh: () => Promise<boolean>;
    newSsh: () => Promise<boolean>;
    /** The public key to the clipboard. */
    copySsh: (file: string) => Promise<boolean>;
  };
  startup: Topic<StartupEntry[]> & {
    setEnabled: (id: string, on: boolean) => Promise<boolean>;
    setDelay: (id: string, seconds: number) => Promise<boolean>;
    /** A command (name + command), or an installed app (its id). */
    add: (name: string, command: string, appId?: string) => Promise<boolean>;
    remove: (id: string) => Promise<boolean>;
  };
  sources: Topic<SourcesState> & {
    set: (which: keyof SourcesState, on: boolean) => Promise<AdminResult>;
  };
  updates: Topic<UpdatesState> & {
    /** Download the lists again (asks for the password) and see what can be updated. */
    check: () => Promise<AdminResult>;
    installAll: () => Promise<AdminResult>;
  };
  litheUpdate: Topic<LitheUpdateState> & {
    /** Looks at the installed build and the checkout again (no network). */
    refresh: () => Promise<void>;
    /** git fetch, then what the remote has that this checkout doesn't. */
    check: () => Promise<AdminResult>;
    /** Only with newer commits on the remote (or `commit`: a commit of its history, other than the installed one): checks it out, npm run build, copies to /opt/litheos/app (administrator), restarts. Progress is in the topic. */
    install: (commit?: string) => Promise<AdminResult>;
    /** The checkout's folder and its remote address; "" = the default (~/LitheOS) / none. */
    setRepo: (patch: { path?: string; remote?: string }) => Promise<AdminResult>;
    /** Restart LitheOS to run what was just installed. */
    restart: () => void;
  };
  snapshots: Topic<{ list: Snapshot[] | null; schedule: SnapshotSchedule | null }> & {
    load: () => Promise<AdminResult>;
    create: (comment: string) => Promise<AdminResult>;
    remove: (name: string) => Promise<AdminResult>;
    restore: (name: string) => Promise<AdminResult>;
    setSchedule: (s: Omit<SnapshotSchedule, 'configured'>) => Promise<AdminResult>;
  };
  printers: Topic<PrintersState> & {
    refresh: () => Promise<boolean>;
    discover: () => Promise<AdminResult>;
    add: (uri: string, name: string) => Promise<AdminResult>;
    remove: (name: string) => Promise<AdminResult>;
    setDefault: (name: string) => Promise<boolean>;
    testPage: (name: string) => Promise<boolean>;
    cancelJob: (id: string) => Promise<boolean>;
    openScanner: () => Promise<boolean>;
  };
  diagnostics: {
    journal: () => Promise<LogLine[]>;
    /** A report (no names or addresses) to the clipboard. */
    copyReport: () => Promise<boolean>;
    /** Every setting back to how LitheOS comes (asks first). */
    resetSettings: () => Promise<boolean>;
  };
  gaming: Topic<GamingState> & {
    runChecks: () => Promise<boolean>;
    enableMultiarch: () => Promise<AdminResult>;
  };
  /** What Personalisation can offer: installed fonts, cursor and icon themes. */
  look: {
    choices: () => Promise<LookChoices>;
  };
  /**
   * Iris AI (system/services/iris, shared/iris.ts). Everything is held to the security level's
   * policy, and every action is written to the activity log.
   */
  iris: Topic<IrisState> & {
    /** Iris Pulse: understand a command and carry it out, without a model. */
    routeFast: (text: string, dryRun?: boolean, source?: IrisSource) => Promise<IrisRouteResult>;
    listModels: () => Promise<IrisModelList>;
    /** '' = Iris Pulse only. A downloaded tier is loaded at once; others are unloaded. */
    switchModel: (tier: IrisTierId | '' | 'auto') => Promise<IrisResult>;
    /** Ends llama-server: the model's memory (the card's too) is free at once. Iris stays ready; the next message loads it again. */
    unload: () => Promise<IrisResult>;
    /** A language model, or a speech model ('whisper-…'). */
    downloadTier: (tier: IrisDownloadId, action?: 'start' | 'pause' | 'cancel') => Promise<IrisResult>;
    deleteTier: (tier: IrisDownloadId) => Promise<IrisResult>;
    executeTool: (call: IrisToolCall, engine?: IrisEngine) => Promise<IrisToolResult>;
    /** Free the graphics card ('enter') or bring the model back ('exit'). */
    vramHandoff: (action: 'enter' | 'exit') => Promise<{ suspended: boolean }>;
    audit: (limit?: number) => Promise<IrisAudit>;
    /** Point the Continue extension (VS Code, VSCodium) at Iris. */
    writeContinueConfig: (overwrite?: boolean) => Promise<IrisContinueResult>;
    /**
     * "Iris follows security level" (the state's policy.followSecurityLevel) and the user's own
     * permissions (policy.custom). Settings and IrisAI only; giving Iris more asks for the
     * password.
     */
    setPermissions: (patch: IrisPermissionsPatch) => Promise<AdminResult>;
    // the rest answers only IrisAI and the quick search
    /** An approval card's buttons (the same channel as executeTool: iris:execute-tool). */
    answerCard: (card: string, decision: IrisCardDecision) => Promise<IrisToolResult>;
    /** IrisAI's conversations. A message goes to Iris Pulse first, then to the chosen model. */
    chat: Topic<IrisChatState> & {
      send: (text: string) => Promise<void>;
      stop: () => Promise<unknown>;
      new: () => Promise<unknown>;
      open: (id: string) => Promise<unknown>;
      remove: (id: string) => Promise<unknown>;
      /** The user picks (or, for 'terminal', the recent output is taken). */
      attach: (kind: IrisAttachmentKind) => Promise<IrisAttachResult>;
      detach: (id: string) => Promise<unknown>;
    };
    /** The quick search's conversation; a question goes to the smallest model downloaded. */
    quick: Topic<IrisQuickState> & {
      ask: (text: string) => Promise<void>;
      stop: () => Promise<unknown>;
      clear: () => Promise<unknown>;
      /** "Continue in IrisAI". */
      promote: () => Promise<boolean>;
    };
    /** The wake call and push-to-talk, all on this computer. */
    voice: Topic<IrisVoiceState> & {
      /** Push-to-talk: 'stop' answers with the words heard. */
      talk: (action: 'start' | 'stop' | 'cancel') => Promise<IrisTalkResult>;
    };
    /** What the quick search window was opened for. */
    spotlight: Topic<SpotlightRequest>;
    sendToVsCode: (language: string, content: string) => Promise<IrisArtifactResult>;
  };
  /** This computer's edition (null: the live USB), and finishing its installation. */
  edition: Topic<EditionState> & {
    finish: () => Promise<AdminResult>;
  };
}

export interface LookChoices {
  fonts: string[];
  monoFonts: string[];
  cursorThemes: string[];
  iconThemes: string[];
}

/** What a media player is playing (MPRIS), for the lock screen. */
export interface MediaState {
  /** The player's D-Bus name. */
  player: string;
  /** Its name ("Firefox", "VLC"). */
  app: string;
  title: string;
  artist: string;
  playing: boolean;
  canNext: boolean;
  canPrevious: boolean;
}

/** How busy the computer is (services/monitor): shares 0-1, bytes, bytes per second. */
export interface MonitorSample {
  cpu: number;
  cores: number[];
  memTotal: number;
  memUsed: number;
  swapTotal: number;
  swapUsed: number;
  /** Compressed swap in memory: what is stored and what it takes. */
  zram: { original: number; compressed: number } | null;
  rx: number;
  tx: number;
  read: number;
  write: number;
  /** Seconds since start. */
  uptime: number;
}

/** Keyboard, mouse and touchpad as Settings and the top bar see them. */
export interface InputState {
  mouse: boolean;
  touchpad: boolean;
  /** The keyboard's backlight (laptops), raw value of max; null if there is none. */
  kbdBacklight: { name: string; max: number; value: number } | null;
  /** The layouts in use and which one is active (the top bar's indicator). */
  layout: { layouts: KeyboardLayout[]; active: number };
}

/** /etc/lithe/edition.json as Settings shows it; edition null = not installed (live USB). */
export type EditionState = Omit<EditionFile, 'edition'> & {
  edition: Edition | null;
  /** LitheOS is installed on this computer (not the live USB), with or without edition.json. */
  installed: boolean;
};

declare global {
  interface Window {
    lithe: LitheAPI;
  }
}
