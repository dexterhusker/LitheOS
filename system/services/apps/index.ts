import { readdirSync, statSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { translate, type Language, type TranslationKey } from '../../../shared/i18n';
import { appGroupOf, type AppGroup, type AppInfo, type LaunchResult } from '../../../shared/ipc';
import { currentDesktop, DATA_HOME, debounce, ensureDir, HOME, spawnDetached } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { dataDirs, iconUrl, invalidateIcons, setIconTheme } from '../../icons';
import { getSettings, onSettingsChange } from '../settings';
import {
  execArgv,
  execName,
  isTrue,
  localized,
  readDesktopEntry,
  splitList,
  takesOneFile,
  tryExecOk,
  unescapeValue,
  type DesktopEntry,
} from './desktopEntry';

/**
 * Installed applications, from the .desktop files in the XDG data dirs (user's first, so
 * ~/.local/share/applications overrides /usr/share/applications), plus LitheOS's own apps.
 * The folders are watched: an app installed with apt shows up within a second or two.
 */

export interface InternalApp {
  /** Short id; the app id is 'lithe:<id>'. */
  id: string;
  nameKey: TranslationKey;
  icon: string | null;
  mimeTypes: string[];
  /** The launcher's group. */
  group: AppGroup;
  /** Open (or bring forward) the app, with paths to open; newWindow: dock's "New Window". */
  open: (args: string[], newWindow: boolean) => void;
}

/**
 * Each LitheOS app also has a .desktop file in the ISO (lithe-<id>.desktop, NoDisplay,
 * X-Lithe-App=<id>) so xdg-open and default-app choices can name it. Those files stand in for
 * the internal apps and are not listed themselves.
 */
export const desktopIdOf = (appId: string) =>
  appId.startsWith('lithe:') ? `lithe-${appId.slice('lithe:'.length)}.desktop` : appId;
export const appIdOfDesktop = (desktopId: string) => {
  const m = /^lithe-(\w+)\.desktop$/.exec(desktopId);
  return m && internalApps.has(m[1]!) ? `lithe:${m[1]}` : desktopId;
};

interface App {
  info: AppInfo;
  entry: DesktopEntry | null;
  internal: InternalApp | null;
  /** Shown in the launcher (false: NoDisplay, OnlyShowIn...). Still used to match windows. */
  visible: boolean;
  terminal: boolean;
  wmClass: string;
  exec: string;
}

const internalApps = new Map<string, InternalApp>();
const apps = new Map<string, App>();
const published = topic<AppInfo[]>('apps', []);
const changeListeners = new Set<() => void>();

/**
 * Runs a Terminal=true app (htop...) in LitheOS's Terminal; set by system/apps. Without it
 * (no `script` on the system) the app goes to x-terminal-emulator.
 */
let terminalRunner: ((argv: string[], cwd: string) => boolean) | null = null;
export function setTerminalRunner(fn: (argv: string[], cwd: string) => boolean): void {
  terminalRunner = fn;
}

/**
 * Opens a program that must run as the administrator (services/rootapps); null for every
 * other command.
 */
let rootRunner: ((argv: string[], name: string) => Promise<LaunchResult> | null) | null = null;
export function setRootRunner(fn: NonNullable<typeof rootRunner>): void {
  rootRunner = fn;
}

export function registerInternalApp(app: InternalApp): void {
  internalApps.set(app.id, app);
}

/**
 * An internal app was installed or removed while LitheOS runs (the App Store): the list is
 * rebuilt, so the launcher, Spotlight, Iris Pulse and the Dock follow at once.
 */
export function setInternalApp(app: InternalApp | string, present: boolean): void {
  if (present && typeof app !== 'string') internalApps.set(app.id, app);
  else internalApps.delete(typeof app === 'string' ? app : app.id);
  if (started) rebuild();
}
let started = false;

export const onAppsChange = (cb: () => void) => changeListeners.add(cb);

const appDirs = () => dataDirs().map((d) => path.join(d, 'applications'));

/** Every .desktop file below a folder, with its desktop file id. */
function scanDir(root: string): { id: string; file: string }[] {
  const out: { id: string; file: string }[] = [];
  const walk = (dir: string, prefix: string, depth: number) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory() && depth < 3) walk(path.join(dir, e.name), `${prefix}${e.name}-`, depth + 1);
      else if (e.name.endsWith('.desktop')) out.push({ id: prefix + e.name, file: path.join(dir, e.name) });
    }
  };
  walk(root, '', 0);
  return out;
}

/** Turns a desktop entry into an app, or null if it must not exist at all. */
export function appFromEntry(entry: DesktopEntry, lang: Language): App | null {
  const g = entry.group;
  if (g.get('Type') !== 'Application' || isTrue(g.get('Hidden'))) return null;
  if (g.get('X-Lithe-App')) return null; // stands in for one of our own apps
  const name = localized(g, 'Name', lang);
  if (!name || !g.get('Exec') || !tryExecOk(entry)) return null;
  const desktops = currentDesktop().split(':').map((d) => d.toLowerCase());
  const onlyIn = splitList(g.get('OnlyShowIn')).map((d) => d.toLowerCase());
  const notIn = splitList(g.get('NotShowIn')).map((d) => d.toLowerCase());
  const visible =
    !isTrue(g.get('NoDisplay')) &&
    (onlyIn.length === 0 || onlyIn.some((d) => desktops.includes(d))) &&
    !notIn.some((d) => desktops.includes(d));
  const iconName = g.get('Icon') ? unescapeValue(g.get('Icon')!) : '';
  return {
    info: {
      id: entry.id,
      name,
      genericName: localized(g, 'GenericName', lang) ?? '',
      comment: localized(g, 'Comment', lang) ?? '',
      keywords: [...splitList(localized(g, 'Keywords', lang)), execName(execArgv(entry, name))].filter(Boolean),
      icon: iconName ? iconUrl(iconName) : null,
      mimeTypes: splitList(g.get('MimeType')),
      group: appGroupOf(splitList(g.get('Categories'))),
    },
    entry,
    internal: null,
    visible,
    terminal: isTrue(g.get('Terminal')),
    wmClass: (g.get('StartupWMClass') ?? '').toLowerCase(),
    exec: execName(execArgv(entry, name)).toLowerCase(),
  };
}

function rebuild(): void {
  const lang = getSettings().language;
  apps.clear();
  for (const app of internalApps.values()) {
    const id = `lithe:${app.id}`;
    apps.set(id, {
      info: {
        id,
        name: translate(lang, app.nameKey),
        genericName: '',
        comment: '',
        keywords: [],
        icon: app.icon,
        mimeTypes: app.mimeTypes,
        group: app.group,
      },
      entry: null,
      internal: app,
      visible: true,
      terminal: false,
      wmClass: '',
      exec: '',
    });
  }
  // First directory wins for a given id (user's folder first); a Hidden entry also hides
  // the system's one with the same id.
  const seen = new Set<string>();
  for (const dir of appDirs()) {
    for (const { id, file } of scanDir(dir)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const entry = readDesktopEntry(file, id);
      if (!entry) continue;
      const app = appFromEntry(entry, lang);
      if (app) apps.set(id, app);
    }
  }
  const collator = new Intl.Collator(lang, { sensitivity: 'base' });
  published.set(
    [...apps.values()]
      .filter((a) => a.visible)
      .map((a) => a.info)
      .sort((a, b) => collator.compare(a.name, b.name))
  );
  for (const cb of changeListeners) cb();
}

/** The apps the launcher shows. */
export const listApps = (): AppInfo[] => published.get();
export const getApp = (id: string): AppInfo | null => apps.get(id)?.info ?? null;
export const getEntry = (id: string): DesktopEntry | null => apps.get(id)?.entry ?? null;

/**
 * The app a window belongs to, from its WM_CLASS (instance, class): StartupWMClass first,
 * then the desktop file id, then the program name.
 */
export function matchWindow(instance: string, wmClass: string): string | null {
  const keys = [wmClass.toLowerCase(), instance.toLowerCase()].filter(Boolean);
  if (!keys.length) return null;
  const all = [...apps.values()].filter((a) => a.entry);
  for (const k of keys) {
    const hit = all.find((a) => a.wmClass === k);
    if (hit) return hit.info.id;
  }
  for (const k of keys) {
    const hit = all.find((a) => {
      const base = a.info.id.replace(/\.desktop$/, '').toLowerCase();
      return base === k || base.endsWith(`.${k}`) || base.replace(/^debian-/, '') === k;
    });
    if (hit) return hit.info.id;
  }
  for (const k of keys) {
    // prefer visible entries: several entries may run the same program (xterm / uxterm)
    const hits = all.filter((a) => a.exec === k);
    const hit = hits.find((a) => a.visible) ?? hits[0];
    if (hit) return hit.info.id;
  }
  return null;
}

async function launchEntry(entry: DesktopEntry, name: string, terminal: boolean, files: string[] = []): Promise<LaunchResult> {
  // %f/%u take one file: one start per file
  if (files.length > 1 && takesOneFile(entry)) {
    const results = await Promise.all(files.map((f) => launchEntry(entry, name, terminal, [f])));
    return results.find((r) => !r.ok) ?? { ok: true };
  }
  const argv = execArgv(entry, name, files);
  if (!argv) return { ok: false, error: 'failed' };
  const asRoot = rootRunner?.(argv, name);
  if (asRoot) return asRoot;
  const cwdKey = entry.group.get('Path');
  let cwd = HOME;
  if (cwdKey) {
    try {
      if (statSync(unescapeValue(cwdKey)).isDirectory()) cwd = unescapeValue(cwdKey);
    } catch {
      // keep home
    }
  }
  if (terminal && terminalRunner?.(argv, cwd)) return { ok: true };
  const full = terminal ? ['x-terminal-emulator', '-e', ...argv] : argv;
  return (await spawnDetached(full, cwd)) ? { ok: true } : { ok: false, error: 'failed' };
}

export async function launchApp(id: string, files: string[] = [], newWindow = false): Promise<LaunchResult> {
  const app = apps.get(appIdOfDesktop(id));
  if (!app) return { ok: false, error: 'not-found' };
  if (app.internal) {
    app.internal.open(files, newWindow);
    return { ok: true };
  }
  return launchEntry(app.entry!, app.info.name, app.terminal, files);
}

/** Mime types match exactly, as a group (image/*), or as a kind of text for text/plain apps. */
function handles(types: string[], mime: string): boolean {
  const major = mime.split('/')[0];
  return types.some((t) => t === mime || t === `${major}/*` || (t === 'text/plain' && major === 'text'));
}

/** Apps that can open a file of this type (shown and launchable ones). */
export function appsForMime(mime: string): AppInfo[] {
  return [...apps.values()].filter((a) => a.visible && handles(a.info.mimeTypes, mime)).map((a) => a.info);
}

/** Starts the app described by a .desktop file anywhere (desktop shortcuts). */
export async function launchDesktopFile(file: string, files: string[] = []): Promise<LaunchResult> {
  const entry = readDesktopEntry(file, path.basename(file));
  if (!entry) return { ok: false, error: 'failed' };
  // LitheOS's own apps have no Exec that works outside LitheOS: X-Lithe-App names them.
  const internal = entry.group.get('X-Lithe-App');
  if (internal) return launchApp(`lithe:${internal}`, files);
  const app = appFromEntry(entry, getSettings().language);
  if (!app) return { ok: false, error: 'failed' };
  return launchEntry(entry, app.info.name, app.terminal, files);
}

export function startApps(): void {
  started = true;
  setIconTheme(getSettings().appearance.iconTheme);
  rebuild();
  handle('apps:launch', (_e, id, files, newWindow) => {
    if (!isStr(id, 512)) return { ok: false, error: 'not-found' };
    // paths to open; Settings also takes the name of a page ('about'), IrisAI of a view
    const ok = (p: unknown): p is string =>
      isStr(p, 4096) &&
      (path.isAbsolute(p) || ((id === 'lithe:settings' || id === 'lithe:iris') && /^[a-z-]{1,30}(#[a-z0-9-]{1,40})?$/.test(p)));
    const paths = Array.isArray(files) ? files.filter(ok) : [];
    return launchApp(id, paths, newWindow === true);
  });

  onSettingsChange((s, prev) => {
    if (s.appearance.iconTheme !== prev.appearance.iconTheme) {
      setIconTheme(s.appearance.iconTheme);
      rebuild();
    } else if (s.language !== prev.language) rebuild();
  });

  // Watch every applications folder. dpkg writes files under a temporary name and renames
  // them, so events come in bursts: wait until it settles, then rescan (and re-index icons,
  // which arrive in the same package).
  const rescan = debounce(() => {
    invalidateIcons();
    rebuild();
  }, 700);
  // the user's folder must exist to be watched (an app installed for this user only)
  if (process.platform === 'linux') {
    try {
      ensureDir(path.join(DATA_HOME, 'applications'));
    } catch {
      // read-only home: fine
    }
  }
  const watchers: FSWatcher[] = [];
  for (const dir of appDirs()) {
    try {
      watchers.push(watch(dir, { recursive: true }, rescan));
    } catch {
      // folder doesn't exist (e.g. no flatpak)
    }
  }
}
