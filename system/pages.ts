import type { BrowserWindow } from 'electron';
import path from 'node:path';
import { isCompositing } from './compositor';
import { uiScale } from './scale';

/**
 * Where each window's page lives. Must match the `pages` list in vite.config.ts.
 */
const PAGES = {
  settings: 'apps/settings',
  files: 'apps/files',
  terminal: 'apps/terminal',
  editor: 'apps/editor',
  topbar: 'shell/topbar',
  dock: 'shell/dock',
  desktop: 'shell/desktop',
  launcher: 'shell/launcher',
  controlcentre: 'shell/controlcentre',
  calendar: 'shell/calendar',
  menu: 'shell/menu',
  dialog: 'shell/dialog',
  notifications: 'shell/notifications',
  tip: 'shell/tip',
  identify: 'shell/identify',
  switcher: 'shell/switcher',
  snap: 'shell/snap',
  previews: 'shell/previews',
  filepicker: 'shell/filepicker',
  lock: 'shell/lock',
  installer: 'apps/installer',
  iris: 'apps/iris',
  store: 'apps/store',
  notes: 'apps/notes',
  tasks: 'apps/tasks',
  monitor: 'apps/monitor',
  preview: 'apps/preview',
  spotlight: 'shell/spotlight',
} as const;

export type PageName = keyof typeof PAGES;

const devUrl = process.env.LITHE_DEV_URL; // set by the dev scripts

export const preloadPath = path.join(__dirname, 'preload.cjs');

/** Secure defaults for every LitheOS window; tells the page whether a compositor runs. */
export function appWebPreferences(): Electron.WebPreferences {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    zoomFactor: uiScale(),
    additionalArguments: isCompositing() ? ['--lithe-compositor'] : [],
  };
}

/**
 * Loads a page from the dev server (development) or from the built files.
 * A page that fails to load is retried, and the page's errors are printed in the terminal
 * with its name, so a blank window always leaves a trace.
 */
export function loadPage(win: BrowserWindow, page: PageName, hash?: string): void {
  const dir = PAGES[page];
  const load = () => {
    if (win.isDestroyed()) return;
    if (devUrl) void win.loadURL(`${devUrl}/${dir}/index.html${hash ? `#${hash}` : ''}`).catch(() => undefined);
    else void win.loadFile(path.join(__dirname, '..', 'dist', dir, 'index.html'), hash ? { hash } : undefined).catch(() => undefined);
  };

  let retries = 0;
  win.webContents.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted by a newer load */) return;
    console.error(`[${page}] failed to load (${code} ${description})`);
    if (retries++ < 10) setTimeout(load, 500);
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error' || e.level === 'warning') console.error(`[${page}] ${e.message}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return; // normal shutdown
    console.error(`[${page}] renderer stopped: ${details.reason}; reloading`);
    setTimeout(load, 500);
  });

  load();
}