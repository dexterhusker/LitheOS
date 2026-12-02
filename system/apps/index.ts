import { translate, type TranslationKey } from '../../shared/i18n';
import type { PageName } from '../pages';
import { registerInternalApp, setInternalApp, setTerminalRunner } from '../services/apps';
import { isNativeInstalled } from '../services/store/native';
import { runInNextSession } from '../services/pty';
import { isInstalledSystem } from '../services/installer';
import { findExecutable } from '../env';
import { getSettings } from '../services/settings';
import { appWindows, createAppWindow, sendOpen } from './appWindow';
import { APP_ICONS } from './icons';

/**
 * LitheOS's own apps. Each is listed like an installed app ('lithe:<id>'); opening one with
 * nothing to open brings its newest window forward (or opens one). Files and Text Editor can
 * also be opened with paths; Settings with the name of a page ('about').
 */

interface Def {
  nameKey: TranslationKey;
  page: PageName;
  size: [number, number];
  min: [number, number];
  /** One window only (Settings). */
  single?: boolean;
  /** Paths go to the newest window as new tabs instead of a new window (Text Editor). */
  tabs?: boolean;
  mimeTypes: string[];
  /** Installed and removed by the Store (the package puts a marker on the system). */
  optional?: boolean;
}

const TEXT_TYPES = [
  'text/plain', 'text/markdown', 'text/x-log', 'text/csv', 'text/x-shellscript', 'application/x-shellscript',
  'text/x-python', 'application/json', 'application/xml', 'text/xml', 'text/html', 'text/css',
  'text/javascript', 'application/javascript', 'text/x-csrc', 'text/x-chdr', 'application/x-desktop', 'text/x-ini',
];

const APPS: Record<string, Def> = {
  settings: { nameKey: 'app.settings', page: 'settings', size: [980, 680], min: [760, 500], single: true, mimeTypes: [] },
  files: { nameKey: 'app.files', page: 'files', size: [940, 600], min: [560, 380], mimeTypes: ['inode/directory'] },
  terminal: { nameKey: 'app.terminal', page: 'terminal', size: [780, 500], min: [420, 260], mimeTypes: [] },
  editor: { nameKey: 'app.editor', page: 'editor', size: [860, 620], min: [460, 320], tabs: true, mimeTypes: TEXT_TYPES },
  installer: { nameKey: 'app.installer', page: 'installer', size: [1120, 760], min: [920, 640], single: true, mimeTypes: [] },
  // opened with a view's name: 'chat', 'models', 'permissions'
  iris: { nameKey: 'app.iris', page: 'iris', size: [1040, 700], min: [720, 480], single: true, mimeTypes: [] },
  store: { nameKey: 'app.store', page: 'store', size: [980, 660], min: [680, 460], single: true, mimeTypes: [] },
  // the optional suite: each is a package (lithe-notes...) the Store installs and removes
  notes: { nameKey: 'app.notes', page: 'notes', size: [900, 620], min: [560, 380], single: true, mimeTypes: ['text/markdown'], optional: true },
  tasks: { nameKey: 'app.tasks', page: 'tasks', size: [860, 620], min: [560, 400], single: true, mimeTypes: [], optional: true },
  monitor: { nameKey: 'app.monitor', page: 'monitor', size: [940, 640], min: [640, 420], single: true, mimeTypes: [], optional: true },
  preview: { nameKey: 'app.preview', page: 'preview', size: [860, 640], min: [480, 360], tabs: true, mimeTypes: ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/bmp'], optional: true },
};

export function openLitheApp(id: string, args: string[] = [], newWindow = false): boolean {
  const def = APPS[id];
  if (!def || (def.optional && !isNativeInstalled(id))) return false;
  const existing = appWindows(id);
  const newest = existing[existing.length - 1];
  if (newest && (def.single || (!newWindow && (args.length === 0 || def.tabs)))) {
    if (newest.isMinimized()) newest.restore();
    newest.show();
    newest.focus();
    sendOpen(newest, args);
    return true;
  }
  createAppWindow({
    appId: id,
    page: def.page,
    title: translate(getSettings().language, def.nameKey),
    width: def.size[0],
    height: def.size[1],
    minWidth: def.min[0],
    minHeight: def.min[1],
    args,
  });
  return true;
}

/** A new Terminal window whose first tab runs `argv` (Terminal=true apps such as htop). */
function runInTerminal(argv: string[], cwd: string): boolean {
  if (!findExecutable('script')) return false;
  const def = APPS.terminal!;
  const win = createAppWindow({
    appId: 'terminal',
    page: def.page,
    title: translate(getSettings().language, def.nameKey),
    width: def.size[0],
    height: def.size[1],
    minWidth: def.min[0],
    minHeight: def.min[1],
  });
  runInNextSession(win.webContents, argv, cwd);
  return true;
}

const internal = (id: string, def: Def) => ({
  id,
  nameKey: def.nameKey,
  icon: APP_ICONS[id] ?? null,
  mimeTypes: def.mimeTypes,
  group: (id === 'settings' || id === 'terminal' || id === 'installer' || id === 'store' || id === 'monitor' ? 'system' : 'home') as 'system' | 'home',
  open: (args: string[], newWindow?: boolean) => openLitheApp(id, args, newWindow),
});

export function registerLitheApps(): void {
  setTerminalRunner(runInTerminal);
  for (const [id, def] of Object.entries(APPS)) {
    if (id === 'installer' && isInstalledSystem()) continue; // already installed
    if (def.optional && !isNativeInstalled(id)) continue; // not installed: the Store can add it
    registerInternalApp(internal(id, def));
  }
}

/** The ids of the optional apps (the ones the Store installs). */
export const optionalApps = (): string[] => Object.entries(APPS).filter(([, d]) => d.optional).map(([id]) => id);

/** Installed or removed while running: the launcher, Spotlight and Iris follow at once. */
export function syncLitheApp(id: string): void {
  const def = APPS[id];
  if (!def?.optional) return;
  const on = isNativeInstalled(id);
  setInternalApp(on ? internal(id, def) : id, on);
  // a window of an app that was just removed has nothing left to show
  if (!on) for (const w of appWindows(id)) w.close();
}
