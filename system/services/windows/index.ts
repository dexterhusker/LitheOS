import type { BrowserWindow } from 'electron';
import type { LaunchResult, WindowInfo, WindowsState } from '../../../shared/ipc';
import { debounce } from '../../env';
import { handle, isNum, isStr, on, topic } from '../../hub';
import { bufferUrl, releaseBufferUrl } from '../../icons';
import { encodePng } from '../../png';
import { EV, getX11, PROPERTY_NOTIFY, type X11 } from '../../x11client';
import { launchApp, matchWindow, onAppsChange } from '../apps';

/**
 * Open windows, from X11 (no polling): the root window's _NET_CLIENT_LIST_STACKING and
 * _NET_ACTIVE_WINDOW, and each window's title/state/class, all via PropertyNotify events.
 * Windows are matched to installed apps (WM_CLASS / StartupWMClass / program name).
 * Actions go to openbox as EWMH client messages, like any pager or dock does.
 */

interface Tracked extends WindowInfo {
  instance: string;
  /** A window of LitheOS's own process that isn't one of its app windows (e.g. a file chooser). */
  own: boolean;
  /** Not an app window (dock, desktop, popup, skip-taskbar...): tracked, not listed. */
  hidden: boolean;
  /** _NET_WM_PID (0 when the window doesn't say). */
  pid: number;
}

const state = topic<WindowsState>('windows', { windows: [], activeId: null, frontApp: null, background: [] });
/** "Keep it running": see WindowsState.frontApp and .background. */
let frontApp: string | null = null;
const background = new Set<string>();
/** Until then, a window openbox focuses by itself (its fallback) doesn't replace frontApp. */
let holdUntil = 0;
let desktopId = 0;
const tracked = new Map<number, Tracked>();
let order: number[] = [];
let activeId: number | null = null;
let x11: X11 | null = null;

/** Our own windows: app windows (with their app id) and shell surfaces. */
const ownApps = new Map<number, string>();
const shellSurfaces = new Set<number>();

const xid = (win: BrowserWindow) => {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 4 ? buf.readUInt32LE(0) : 0;
};

/** Is this X window one of LitheOS's own app windows (they move themselves, see appWindow.ts)? */
export const isLitheAppWindow = (wid: number) => ownApps.has(wid);

/** A LitheOS app window: listed under its app id (all our windows share one WM_CLASS). */
export function registerAppWindow(win: BrowserWindow, appId: string): void {
  const id = xid(win);
  ownApps.set(id, appId);
  win.once('closed', () => ownApps.delete(id));
  recheck(id);
}

/** A shell surface (popup, launcher, menu): focusing it doesn't change the "active app". */
export function registerShellSurface(win: BrowserWindow): void {
  const id = xid(win);
  shellSurfaces.add(id);
  win.once('closed', () => shellSurfaces.delete(id));
  recheck(id);
}

/** Is this X window one of LitheOS's shell surfaces (top bar, popups, menus...)? */
export const isShellWindow = (wid: number) => shellSurfaces.has(wid);

/** Read a window again if X listed it before we knew it was ours. */
function recheck(id: number): void {
  if (x11 && tracked.has(id)) void refreshOne(id);
}

const A: Record<string, number> = {};
const ATOMS = [
  '_NET_CLIENT_LIST_STACKING', '_NET_ACTIVE_WINDOW', '_NET_WM_NAME', 'WM_NAME', 'WM_CLASS',
  '_NET_WM_STATE', '_NET_WM_STATE_HIDDEN', '_NET_WM_STATE_SKIP_TASKBAR', '_NET_WM_WINDOW_TYPE',
  '_NET_WM_WINDOW_TYPE_NORMAL', '_NET_WM_WINDOW_TYPE_DIALOG', '_NET_WM_ICON', 'WM_TRANSIENT_FOR',
  'WM_CHANGE_STATE', '_NET_CLOSE_WINDOW', '_NET_WM_PID', '_NET_SHOWING_DESKTOP',
];

const decode = (buf: Buffer) => buf.toString('utf8').replace(/\0+$/, '');

/** The window's icon (_NET_WM_ICON: width, height, ARGB pixels, repeated) closest to 64px. */
async function readIcon(wid: number): Promise<string | null> {
  const data = await x11!.getWords(wid, A._NET_WM_ICON!, 1 << 20).catch(() => [] as number[]);
  let best: { w: number; h: number; at: number } | null = null;
  for (let i = 0; i + 2 <= data.length; ) {
    const w = data[i]!;
    const h = data[i + 1]!;
    if (!w || !h || i + 2 + w * h > data.length) break;
    if (!best || Math.abs(w - 64) < Math.abs(best.w - 64)) best = { w, h, at: i + 2 };
    i += 2 + w * h;
  }
  if (!best) return null;
  const rgba = Buffer.alloc(best.w * best.h * 4);
  for (let p = 0; p < best.w * best.h; p += 1) {
    const argb = data[best.at + p]!;
    rgba[p * 4] = (argb >>> 16) & 0xff;
    rgba[p * 4 + 1] = (argb >>> 8) & 0xff;
    rgba[p * 4 + 2] = argb & 0xff;
    rgba[p * 4 + 3] = (argb >>> 24) & 0xff;
  }
  return bufferUrl(encodePng(best.w, best.h, rgba));
}

async function readWindow(wid: number): Promise<Tracked | null> {
  const x = x11!;
  try {
    const [types, wmState, transient, netName, oldName, cls, pid] = await Promise.all([
      x.getWords(wid, A._NET_WM_WINDOW_TYPE!),
      x.getWords(wid, A._NET_WM_STATE!),
      x.getWords(wid, A.WM_TRANSIENT_FOR!),
      x.getBytes(wid, A._NET_WM_NAME!),
      x.getBytes(wid, A.WM_NAME!),
      x.getBytes(wid, A.WM_CLASS!),
      x.getWords(wid, A._NET_WM_PID!),
    ]);
    const [instance = '', wmClass = ''] = cls.toString('latin1').split('\0');
    const normalType =
      types.length === 0 || types.includes(A._NET_WM_WINDOW_TYPE_NORMAL!) || types.includes(A._NET_WM_WINDOW_TYPE_DIALOG!);
    const ownApp = ownApps.get(wid) ?? null;
    const own = !ownApp && pid[0] === process.pid;
    const hidden =
      own ||
      shellSurfaces.has(wid) ||
      !normalType ||
      wmState.includes(A._NET_WM_STATE_SKIP_TASKBAR!) ||
      // dialogs belong to their main window; don't list them separately
      (transient.length > 0 && transient[0] !== 0 && transient[0] !== x.root);
    const appId = ownApp ?? matchWindow(instance, wmClass);
    const prev = tracked.get(wid);
    let icon = prev?.icon ?? null;
    if (!hidden && !appId && !prev) icon = await readIcon(wid);
    return {
      id: wid,
      appId,
      title: decode(netName.length ? netName : oldName),
      wmClass,
      instance,
      own,
      icon,
      minimized: wmState.includes(A._NET_WM_STATE_HIDDEN!),
      hidden,
      pid: pid[0] ?? 0,
    };
  } catch {
    return null; // closed meanwhile
  }
}

const changeListeners = new Set<() => void>();
/** Calls `fn` after every change of the window list (titles, states, windows opening/closing). */
export function onWindowsChange(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

function publish(): void {
  const windows: WindowInfo[] = [];
  for (const wid of order) {
    const t = tracked.get(wid);
    if (!t || t.hidden) continue;
    windows.push({ id: t.id, appId: t.appId, title: t.title, wmClass: t.wmClass, icon: t.icon, minimized: t.minimized });
  }
  state.set({
    windows,
    activeId: activeId !== null && tracked.get(activeId)?.hidden === false ? activeId : null,
    frontApp,
    background: [...background],
  });
  for (const fn of changeListeners) fn();
}

async function refreshList(): Promise<void> {
  const x = x11!;
  const list = await x.getWords(x.root, A._NET_CLIENT_LIST_STACKING!).catch(() => [] as number[]);
  const next = new Set(list);
  for (const wid of [...tracked.keys()]) {
    if (!next.has(wid)) {
      releaseBufferUrl(tracked.get(wid)!.icon);
      tracked.delete(wid);
    }
  }
  for (const wid of list) {
    if (tracked.has(wid)) continue;
    x.select(wid, EV.PROPERTY_CHANGE); // title/state changes from now on
    const t = await readWindow(wid);
    if (t) tracked.set(wid, t);
  }
  order = list.filter((w) => tracked.has(w));
  await refreshActive();
  publish();
}

async function refreshActive(): Promise<void> {
  const x = x11!;
  const [id = 0] = await x.getWords(x.root, A._NET_ACTIVE_WINDOW!).catch(() => [0]);
  // Focus moving to one of our popups/menus keeps the app that was active (like macOS).
  // openbox also reports "no window" (0) for a moment between two focus changes; the app
  // stays active then too. (Closing it removes it from the list; focusing the desktop sets
  // the desktop window, which isn't listed, so both still end up as "no active app".)
  if (shellSurfaces.has(id) || id === 0 || tracked.get(id)?.own) return;
  if (frontApp && tracked.get(id)?.hidden === false) {
    // openbox hands the keyboard to another window when one is hidden: the app stays in
    // front (like macOS), so the keyboard goes to the desktop instead
    if (Date.now() < holdUntil && desktopId) {
      activate(desktopId);
      return;
    }
    frontApp = null; // another window was chosen
  }
  activeId = id;
}

/** The desktop surface (where the keyboard goes while an app without windows is in front). */
export function registerDesktopWindow(win: BrowserWindow): void {
  desktopId = xid(win);
}

/**
 * An app hid its last window and keeps running. `wasActive`: it was the app in use, so it
 * stays in the top bar.
 */
export function appBackgrounded(appId: string, wasActive: boolean): void {
  background.add(appId);
  if (wasActive) {
    frontApp = appId;
    activeId = null;
    holdUntil = Date.now() + 600;
    if (desktopId) activate(desktopId);
  }
  publish();
}

/** It has a window again, or has quit. */
export function appForegrounded(appId: string): void {
  const had = background.delete(appId);
  const wasFront = frontApp === appId;
  if (wasFront) frontApp = null;
  if (had || wasFront) publish();
}

/**
 * A popup, menu or the launcher is about to close while it has the keyboard. If an app without
 * windows is in front, the keyboard goes to the desktop first; otherwise openbox would give it
 * to another app's window. True: close the surface a moment later.
 */
export function handBackFocus(win: BrowserWindow): boolean {
  if (!frontApp || !desktopId || win.isDestroyed() || !win.isFocused()) return false;
  activate(desktopId);
  return true;
}

export const isActiveWindow = (win: BrowserWindow): boolean => activeId === xid(win);

const refreshSoon = debounce(() => {
  if (x11) void refreshList().catch(() => undefined);
}, 30);

async function refreshOne(wid: number): Promise<void> {
  const t = await readWindow(wid);
  if (t && tracked.has(wid)) {
    tracked.set(wid, t);
    publish();
  }
}

// ------------------------------------------------------------------ actions

function activate(wid: number): void {
  // _NET_ACTIVE_WINDOW: source 2 (pager), time 0; openbox also restores a minimised window.
  x11?.sendToRoot(wid, A._NET_ACTIVE_WINDOW!, [2, 0, 0]);
}

function minimise(wid: number): void {
  // ICCCM WM_CHANGE_STATE with IconicState (3): the standard way to ask for minimise.
  x11?.sendToRoot(wid, A.WM_CHANGE_STATE!, [3]);
}

function close(wid: number): void {
  x11?.sendToRoot(wid, A._NET_CLOSE_WINDOW!, [0, 2]);
}

const windowsOf = (key: string) =>
  order.map((w) => tracked.get(w)!).filter((t) => t && !t.hidden && (t.appId === key || (!t.appId && t.wmClass === key)));

/** Dock click: no window -> launch; app has focus -> minimise it; otherwise bring it forward. */
export async function toggleApp(key: string, launch = true): Promise<LaunchResult> {
  const wins = windowsOf(key);
  if (!wins.length) return launch ? launchApp(key) : { ok: false, error: 'not-found' };
  const focused = wins.some((w) => w.id === activeId && !w.minimized);
  if (focused) {
    for (const w of wins) minimise(w.id);
  } else {
    // topmost visible window, or the most recent minimised one
    const top = [...wins].reverse().find((w) => !w.minimized) ?? wins[wins.length - 1]!;
    activate(top.id);
  }
  return { ok: true };
}

/** Quitting one of LitheOS's own apps (they may otherwise stay ready in the background). */
let litheQuitter: ((appId: string) => boolean) | null = null;
export const setLitheQuitter = (fn: (appId: string) => boolean) => {
  litheQuitter = fn;
};

export function closeApp(key: string): void {
  if (key.startsWith('lithe:') && litheQuitter?.(key.slice(6))) return;
  for (const w of windowsOf(key)) close(w.id);
}

/**
 * Force Quit (top bar app menu): kills the processes behind the app's windows. Never LitheOS
 * itself (its own app windows are just closed), and only processes of this user (kill fails
 * for others).
 */
function forceQuit(key: string): void {
  for (const w of windowsOf(key)) {
    if (!w.pid || w.pid === process.pid || ownApps.has(w.id)) {
      close(w.id);
      continue;
    }
    try {
      process.kill(w.pid, 'SIGKILL');
    } catch (e) {
      console.error('[windows] force quit failed:', (e as Error).message);
    }
  }
}

/** The listed windows of an app (or of a WM_CLASS), bottom to top. */
export const appWindowsOf = (key: string): WindowInfo[] =>
  windowsOf(key).map((t) => ({ id: t.id, appId: t.appId, title: t.title, wmClass: t.wmClass, icon: t.icon, minimized: t.minimized }));

/** Brings a window forward (restoring it if minimised). */
export function activateWindow(id: number): void {
  if (tracked.has(id)) activate(id);
}

/** Asks a window to close, like its close button. */
export function closeWindow(id: number): void {
  if (tracked.has(id)) close(id);
}

/** Does this app have windows open? */
export const isRunning = (appId: string) => windowsOf(appId).length > 0;
/** The app windows now (bottom to top) and the active one. */
export const getWindowsState = (): WindowsState => state.get();

/** Show the desktop (every window out of the way) or bring the windows back (EWMH). */
export async function toggleShowDesktop(): Promise<void> {
  if (!x11) return;
  const showing = (await x11.getWords(x11.root, A._NET_SHOWING_DESKTOP!))[0] === 1;
  x11.sendToRoot(x11.root, A._NET_SHOWING_DESKTOP!, [showing ? 0 : 1]);
}

/** Minimise this window (the window switcher, hot corners). */
export const minimiseWindow = (id: number) => minimise(id);

/** Brings the newest window of an app forward (notification clicks); false if none is open. */
export function focusApp(appId: string): boolean {
  const wins = windowsOf(appId);
  const top = wins[wins.length - 1];
  if (top) activate(top.id);
  return !!top;
}

export function startWindows(): void {
  handle('windows:toggleApp', (_e, id) => (isStr(id, 512) ? toggleApp(id) : { ok: false, error: 'not-found' }));
  on('windows:toggleClass', (_e, cls) => {
    if (isStr(cls, 512)) void toggleApp(cls, false);
  });
  on('windows:closeApp', (_e, key) => {
    if (isStr(key, 512)) closeApp(key);
  });
  on('windows:focus', (_e, id) => {
    if (isNum(id) && tracked.has(id)) activate(id);
  });
  on('windows:minimise', (_e, id) => {
    if (isNum(id) && tracked.has(id)) minimise(id);
  });
  on('windows:close', (_e, id) => {
    if (isNum(id) && tracked.has(id)) close(id);
  });
  on('windows:desktopClicked', () => {
    if (!frontApp) return;
    frontApp = null;
    publish();
  });
  on('windows:forceQuit', (_e, key) => {
    if (isStr(key, 512)) forceQuit(key);
  });

  void getX11().then(async (x) => {
    if (!x) return;
    x11 = x;
    for (const name of ATOMS) A[name] = await x.atom(name);
    x.selectRoot(EV.PROPERTY_CHANGE);
    x.onEvent((ev) => {
      if (ev.type !== PROPERTY_NOTIFY) return;
      if (ev.wid === x.root) {
        if (ev.atom === A._NET_CLIENT_LIST_STACKING) refreshSoon();
        else if (ev.atom === A._NET_ACTIVE_WINDOW) void refreshActive().then(publish);
      } else if (tracked.has(ev.wid)) {
        const a = ev.atom;
        if (a === A._NET_WM_NAME || a === A.WM_NAME || a === A._NET_WM_STATE || a === A.WM_CLASS || a === A._NET_WM_WINDOW_TYPE) {
          void refreshOne(ev.wid);
        }
      }
    });
    // Apps installed/removed or language changed: match windows again.
    onAppsChange(() => {
      for (const wid of tracked.keys()) void refreshOne(wid);
    });
    await refreshList();
  });
}
