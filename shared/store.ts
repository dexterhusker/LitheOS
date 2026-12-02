import type { TranslationKey } from './i18n';
import type { GraphApp } from './graph';

/**
 * The App Store's contract (docs/litheos_app_store_architecture_specification.md): where
 * software comes from, what a catalogue entry looks like and which packages can never be
 * removed. Plain data and pure functions, so the root helper's rules can be tested.
 */

export type PackageSource = 'lithe' | 'edition' | 'apt' | 'flatpak';
export const isPackageSource = (v: unknown): v is PackageSource => v === 'lithe' || v === 'edition' || v === 'apt' || v === 'flatpak';

export interface StoreAppEntry {
  id: string;
  packageName: string;
  name: string;
  summary: string;
  category: string;
  source: PackageSource;
  version: string;
  installedVersion?: string;
  installed: boolean;
  updateAvailable: boolean;
  coreProtected: boolean;
  downloadSizeBytes?: number;
  /** A `lithe://` icon token or a data: URL. */
  iconPath?: string;
  /** Edition bundles: which bundle(s) list it (editions.ts ids). */
  bundles?: string[];
  /** The native app's graph namespace, once installed. */
  graphApp?: GraphApp;
  /** In the suite but not built yet: listed, with no install button. */
  planned?: boolean;
}

export interface StoreProgressEvent {
  jobId: string;
  packageName: string;
  stage: 'resolving' | 'downloading' | 'installing' | 'removing' | 'done' | 'error';
  percent: number;
  message: string;
}

export interface StoreFilters {
  source?: PackageSource;
  category?: string;
  installedOnly?: boolean;
}

export type StoreResult = { ok: true; jobId: string } | { ok: false; error: 'protected' | 'unknown' | 'invalid' | 'cancelled' | 'busy' | 'failed' | 'denied' | 'unavailable'; message?: string };

export interface StoreState {
  /** Jobs running or just finished (the progress drawer). */
  jobs: StoreProgressEvent[];
  /** Packages with a newer version waiting. */
  updates: number;
  /** When the catalogue was last read (ms). */
  loaded: number;
}

// ------------------------------------------------------------------ the native suite

export interface NativeApp {
  /** The id of the app in LitheOS ('notes'). */
  id: string;
  packageName: string;
  nameKey: TranslationKey;
  summaryKey: TranslationKey;
  category: 'personal' | 'productivity' | 'system' | 'core';
  /** Core desktop: shown in Installed with the "Core System" badge, never removable. */
  core: boolean;
  /** Approximate size of its .deb (the apps live in the shared runtime, so these are small). */
  sizeBytes: number;
  /** Where it keeps its data: removed only with "Uninstall & Delete Data". */
  dataDir: string;
  /** The personal-graph namespace it activates. */
  graph?: GraphApp;
  /** Not built yet: listed in the catalogue as coming later, with no install button. */
  planned?: boolean;
}

const A = (a: NativeApp): NativeApp => a;

/**
 * The native suite. Built apps first; the rest of the suite is listed as planned so the
 * catalogue shows what is coming (they have no package yet and can't be installed).
 */
export const NATIVE_APPS: readonly NativeApp[] = [
  A({ id: 'iris', packageName: 'lithe-iris', nameKey: 'app.iris', summaryKey: 'store.app.iris', category: 'core', core: true, sizeBytes: 0, dataDir: '.local/share/lithe/iris' }),
  A({ id: 'store', packageName: 'lithe-store', nameKey: 'app.store', summaryKey: 'store.app.store', category: 'core', core: true, sizeBytes: 0, dataDir: '.local/share/lithe/store', graph: 'store' }),
  A({ id: 'settings', packageName: 'lithe-settings', nameKey: 'app.settings', summaryKey: 'store.app.settings', category: 'core', core: true, sizeBytes: 0, dataDir: '.config/lithe' }),
  A({ id: 'files', packageName: 'lithe-files', nameKey: 'app.files', summaryKey: 'store.app.files', category: 'core', core: true, sizeBytes: 0, dataDir: '.config/lithe' }),
  A({ id: 'terminal', packageName: 'lithe-terminal', nameKey: 'app.terminal', summaryKey: 'store.app.terminal', category: 'core', core: true, sizeBytes: 0, dataDir: '.config/lithe' }),
  A({ id: 'shell', packageName: 'lithe-shell', nameKey: 'store.app.shellName', summaryKey: 'store.app.shell', category: 'core', core: true, sizeBytes: 0, dataDir: '.config/lithe' }),
  A({ id: 'notes', packageName: 'lithe-notes', nameKey: 'app.notes', summaryKey: 'store.app.notes', category: 'personal', core: false, sizeBytes: 140_000, dataDir: '.local/share/lithe/notes', graph: 'notes' }),
  A({ id: 'tasks', packageName: 'lithe-tasks', nameKey: 'app.tasks', summaryKey: 'store.app.tasks', category: 'personal', core: false, sizeBytes: 120_000, dataDir: '.local/share/lithe/tasks', graph: 'tasks' }),
  A({ id: 'monitor', packageName: 'lithe-monitor', nameKey: 'app.monitor', summaryKey: 'store.app.monitor', category: 'system', core: false, sizeBytes: 110_000, dataDir: '.local/share/lithe/monitor', graph: 'monitor' }),
  A({ id: 'preview', packageName: 'lithe-preview', nameKey: 'app.preview', summaryKey: 'store.app.preview', category: 'productivity', core: false, sizeBytes: 180_000, dataDir: '.local/share/lithe/preview', graph: 'preview' }),
  // the rest of the suite (docs/litheos_app_suite_personal_graph_architecture.md)
  ...(['mail', 'calendar', 'contacts', 'passwords', 'focus', 'voice', 'reader', 'browser', 'clipboard', 'drop', 'screensnap', 'vault', 'shortcuts'] as const).map((id) =>
    A({
      id,
      packageName: `lithe-${id}`,
      nameKey: `store.planned.${id}` as TranslationKey,
      summaryKey: `store.planned.${id}.summary` as TranslationKey,
      category: (['mail', 'calendar', 'contacts', 'passwords'].includes(id) ? 'personal' : ['clipboard', 'drop', 'screensnap', 'vault', 'shortcuts'].includes(id) ? 'system' : 'productivity') as NativeApp['category'],
      core: false,
      sizeBytes: 0,
      dataDir: `.local/share/lithe/${id}`,
      planned: true,
    })
  ),
];

export const nativeByPackage = (pkg: string): NativeApp | undefined => NATIVE_APPS.find((a) => a.packageName === pkg);
export const nativeById = (id: string): NativeApp | undefined => NATIVE_APPS.find((a) => a.id === id);

// ------------------------------------------------------------------ protection

/**
 * Packages that can never be removed through the Store: the desktop itself and what it runs
 * on. The root helper (lithe-pkg-helper) holds the same list; scripts/test-store.sh compares
 * the two. Patterns are anchored.
 */
export const PROTECTED_PACKAGES: readonly string[] = [
  'lithe-shell', 'lithe-settings', 'lithe-store', 'lithe-files', 'lithe-terminal', 'lithe-iris', 'lithe-runtime', 'lithe-installer',
  'xorg', 'openbox', 'picom', 'network-manager', 'pipewire', 'wireplumber', 'sudo', 'systemd', 'dbus', 'bash', 'coreutils', 'apt', 'dpkg', 'libc6',
  'linux-image-amd64', 'grub-pc', 'grub-efi-amd64',
];

/** Prefixes that are protected too (kernel images, X server drivers). */
export const PROTECTED_PREFIXES: readonly string[] = ['xserver-xorg', 'linux-image-', 'lithe-runtime', 'systemd-', 'pipewire-', 'network-manager-'];

export function isProtectedPackage(pkg: string): boolean {
  return PROTECTED_PACKAGES.includes(pkg) || PROTECTED_PREFIXES.some((p) => pkg.startsWith(p));
}

/** A Debian package name, or a Flatpak application id: nothing that could be read as an option or a path. */
export const DEBIAN_NAME = /^[a-z0-9][a-z0-9.+-]{0,100}$/;
export const FLATPAK_ID = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,200}$/;
export const validPackageName = (name: string, source: PackageSource): boolean => (source === 'flatpak' ? FLATPAK_ID.test(name) : DEBIAN_NAME.test(name));
