import { app, BrowserWindow, ipcMain, screen, type Rectangle, type WebContents } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DragHandle, FrameState } from '../../shared/ipc';
import { CONFIG_DIR, ensureDir } from '../env';
import { isNum, isStr, on } from '../hub';
import { appWebPreferences, loadPage, type PageName } from '../pages';
import { getSettings } from '../services/settings';
import { appWindowRects } from '../services/windowLayout';
import { appBackgrounded, appForegrounded, isActiveWindow, registerAppWindow, setLitheQuitter } from '../services/windows';
import { onScaleChange, px, uiScale } from '../scale';

/**
 * Windows of LitheOS's own apps (Settings, Files, Terminal, Text Editor). They are frameless:
 * the page draws the header (shared/ui/AppFrame.tsx). Moving and resizing are done here,
 * following the pointer reported by the page: that lets a filled window be dragged out (it
 * shrinks back under the pointer), and nothing moves while full screen. The window guard still
 * sees every move, so "push against the top bar" fills the screen as for any app.
 *
 * Each app's last size (and position) is remembered in ~/.config/lithe/windows.json.
 */

export interface AppWindowOptions {
  appId: string;
  page: PageName;
  title: string;
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  /** Paths (or page names, for Settings) the app is opened with. */
  args?: string[];
}

const BOUNDS_FILE = path.join(CONFIG_DIR, 'windows.json');
let remembered: Record<string, Partial<Rectangle>> = {};
try {
  remembered = JSON.parse(readFileSync(BOUNDS_FILE, 'utf8')) ?? {};
} catch {
  remembered = {};
}

function rememberBounds(appId: string, b: Rectangle): void {
  remembered[appId] = b;
  try {
    ensureDir(CONFIG_DIR);
    writeFileSync(BOUNDS_FILE, JSON.stringify(remembered, null, 1));
  } catch {
    // not important enough to report
  }
}

const onScreen = (r: Partial<Rectangle>): r is Rectangle =>
  isNum(r.x) && isNum(r.y) && isNum(r.width) && isNum(r.height) &&
  screen.getAllDisplays().some((d) => {
    const w = d.workArea;
    return r.x! + 80 < w.x + w.width && r.x! + r.width! - 80 > w.x && r.y! >= w.y - 10 && r.y! + 40 < w.y + w.height;
  });

/** Paths waiting for the page to be ready to receive them. */
const pendingOpen = new Map<number, string[]>();
const openReady = new Set<number>();

/**
 * Files a window may read and write (Text Editor): the ones it was opened with, chose in an
 * open/save dialog, or saved as. A page can't name any other file.
 */
const allowed = new Map<number, Set<string>>();
export function allowPath(wc: WebContents, p: string): void {
  if (!allowed.has(wc.id)) {
    allowed.set(wc.id, new Set());
    wc.once('destroyed', () => allowed.delete(wc.id));
  }
  allowed.get(wc.id)!.add(p);
}
export const isAllowedPath = (wc: WebContents, p: string) => allowed.get(wc.id)?.has(p) ?? false;

export function sendOpen(win: BrowserWindow, paths: string[]): void {
  if (!paths.length || win.isDestroyed()) return;
  for (const p of paths) if (path.isAbsolute(p)) allowPath(win.webContents, p);
  const id = win.webContents.id;
  if (openReady.has(id)) win.webContents.send('lithe:frame:open', paths);
  else pendingOpen.set(id, [...(pendingOpen.get(id) ?? []), ...paths]);
}

/**
 * What an app's own service wants to know about its windows. `closed` runs when the user closes
 * the app's last window (also when "keep running" only hides it); `opened` when a window is
 * created or a hidden one is shown again.
 */
interface AppLifecycle {
  opened?: (win: BrowserWindow) => void;
  closed?: (win: BrowserWindow) => void;
}
const lifecycle = new Map<string, AppLifecycle>();
export const setAppLifecycle = (appId: string, hooks: AppLifecycle): void => void lifecycle.set(appId, hooks);

export function createAppWindow(o: AppWindowOptions): BrowserWindow {
  const wa = screen.getPrimaryDisplay().workArea;
  const saved = remembered[o.appId] ?? {};
  // sizes in LitheOS units (remembered ones too), so they follow the UI scale
  const minW = Math.min(px(o.minWidth), wa.width);
  const minH = Math.min(px(o.minHeight), wa.height);
  const width = Math.min(wa.width, Math.max(minW, px(saved.width ?? o.width)));
  const height = Math.min(wa.height, Math.max(minH, px(saved.height ?? o.height)));
  // Where it opens (Settings → Personalisation → Top Bar & Launcher → New windows):
  // a second window of the same app a little lower and to the right; "cascade" does that
  // after the last window of any of our apps; "centre" uses the remembered place.
  const placement = getSettings().windows.placement;
  const ours = BrowserWindow.getAllWindows().filter((w) => windowApp.has(w.id) && !w.isDestroyed() && w.isVisible());
  const others = ours.filter((w) => windowApp.get(w.id) === o.appId);
  let position: { x: number; y: number } | null = null;
  const after = placement === 'cascade' ? ours[ours.length - 1] : others[others.length - 1];
  if (after) {
    const b = after.getBounds();
    position = { x: b.x + 28, y: b.y + 28 };
    if (b.y + 28 + height > wa.y + wa.height) position = { x: wa.x + 40, y: wa.y + 30 }; // start over at the top
  } else if (placement === 'cascade') {
    position = { x: wa.x + 40, y: wa.y + 30 };
  } else if (placement === 'center' && onScreen({ ...saved, width, height })) {
    position = { x: saved.x!, y: saved.y! };
  }
  // fully inside the work area (the screen may be smaller now, e.g. after a larger scale)
  if (position) {
    position = {
      x: Math.max(wa.x, Math.min(position.x, wa.x + wa.width - width)),
      y: Math.max(wa.y, Math.min(position.y, wa.y + wa.height - height)),
    };
  }
  const win = new BrowserWindow({
    width,
    height,
    ...(position ?? { x: Math.round(wa.x + (wa.width - width) / 2), y: Math.round(wa.y + (wa.height - height) / 3) }),
    minWidth: minW,
    minHeight: minH,
    frame: false,
    show: false,
    title: o.title,
    backgroundColor: getSettings().theme === 'dark' ? '#1c1c1e' : '#f5f5f7',
    webPreferences: appWebPreferences(),
  });
  windowApp.set(win.id, o.appId);
  minSizes.set(win.id, [o.minWidth, o.minHeight]);
  registerAppWindow(win, `lithe:${o.appId}`);
  if (o.args?.length) sendOpen(win, o.args);

  const wcId = win.webContents.id;
  const sendState = () => {
    if (!win.isDestroyed()) win.webContents.send('lithe:frame:state', frameState(win));
  };
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'focus', 'blur'] as const) {
    win.on(ev as 'focus', sendState);
  }
  // "smart": where it covers the fewest other windows (checked before it is shown)
  let placed: Promise<void> = Promise.resolve();
  if (placement === 'smart' && !after) placed = smartPlace(win, width, height).catch(() => undefined);
  win.once('ready-to-show', () => void placed.then(() => !win.isDestroyed() && win.show()));
  // The size it had before filling the screen (see normalBoundsOf).
  const remember = () => {
    if (win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return;
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    if (b.width >= wa.width && b.height >= wa.height) return; // the filled geometry, reported early
    normalBounds.set(win.id, b);
  };
  remember();
  win.on('move', remember);
  win.on('resize', remember);
  win.on('close', (e) => {
    // "keep in the background": closing the last window only hides it (it opens again at
    // once, as it was), unless the app is being quit or LitheOS is stopping
    // (minimised windows count: only the app's very last open window is kept)
    const last = appWindows(o.appId).filter((w) => !keptHidden.has(w.id)).length <= 1;
    if (last) lifecycle.get(o.appId)?.closed?.(win);
    if (last && getSettings().windows.closeLast === 'background' && o.appId !== 'installer' && !quitting.has(o.appId) && !stopping && !editedWindows.has(win.id)) {
      e.preventDefault();
      const wasActive = isActiveWindow(win) || win.isFocused();
      keptHidden.add(win.id);
      win.hide();
      appBackgrounded(`lithe:${o.appId}`, wasActive);
      return;
    }
    const b = win.isMaximized() || win.isFullScreen() ? normalBoundsOf(win) : win.getBounds();
    const k = uiScale();
    rememberBounds(o.appId, { ...b, width: Math.round(b.width / k), height: Math.round(b.height / k) });
  });
  win.on('show', () => {
    if (keptHidden.delete(win.id)) {
      appForegrounded(`lithe:${o.appId}`);
      lifecycle.get(o.appId)?.opened?.(win);
    }
  });
  lifecycle.get(o.appId)?.opened?.(win);
  win.on('closed', () => {
    windowApp.delete(win.id);
    keptHidden.delete(win.id);
    // no window of the app is left (or a new one is open): it isn't "running in the back"
    if (!appWindows(o.appId).some((w) => keptHidden.has(w.id))) appForegrounded(`lithe:${o.appId}`);
    minSizes.delete(win.id);
    editedWindows.delete(win.id);
    normalBounds.delete(win.id);
    pendingOpen.delete(wcId);
    openReady.delete(wcId);
    drags.delete(wcId);
  });
  loadPage(win, o.page);
  return win;
}

const windowApp = new Map<number, string>();

/** The id ('notes') of the LitheOS app a page belongs to; null for any other page. */
export function appIdOfContents(wc: WebContents): string | null {
  const win = BrowserWindow.fromWebContents(wc);
  return (win && windowApp.get(win.id)) ?? null;
}
/** Windows hidden by "keep it running". */
const keptHidden = new Set<number>();
/** Apps being quit (their windows really close). */
const quitting = new Set<string>();
let stopping = false;
app.on('before-quit', () => {
  stopping = true;
});

/** Quit one of our apps: close all its windows, hidden ones too. */
export function quitLitheApp(appId: string): boolean {
  const wins = appWindows(appId);
  if (!wins.length) return false;
  quitting.add(appId);
  for (const w of wins) w.close();
  setTimeout(() => quitting.delete(appId), 2000);
  return true;
}
setLitheQuitter(quitLitheApp);

/** The free-est place for a new window: least overlap with the windows already open. */
async function smartPlace(win: BrowserWindow, width: number, height: number): Promise<void> {
  const wa = screen.getPrimaryDisplay().workArea;
  const rects = (await appWindowRects()).map((r) => r.rect);
  if (!rects.length || win.isDestroyed()) return;
  let best = { x: Math.round(wa.x + (wa.width - width) / 2), y: Math.round(wa.y + (wa.height - height) / 3) };
  let bestCover = Number.POSITIVE_INFINITY;
  const stepX = Math.max(40, Math.round((wa.width - width) / 8));
  const stepY = Math.max(40, Math.round((wa.height - height) / 6));
  for (let x = wa.x; x <= wa.x + wa.width - width; x += stepX) {
    for (let y = wa.y; y <= wa.y + wa.height - height; y += stepY) {
      let cover = 0;
      for (const r of rects) {
        const w = Math.max(0, Math.min(x + width, r.x + r.width) - Math.max(x, r.x));
        const h = Math.max(0, Math.min(y + height, r.y + r.height) - Math.max(y, r.y));
        cover += w * h;
      }
      if (cover < bestCover) {
        bestCover = cover;
        best = { x, y };
      }
    }
  }
  win.setPosition(best.x, best.y);
}
/** Minimum sizes in LitheOS units (they follow the UI scale). */
const minSizes = new Map<number, [number, number]>();

/**
 * A new UI scale: each window keeps its size in LitheOS units (bigger on screen at a larger
 * scale), kept inside the work area, with the same centre.
 */
function rescaleWindows(next: number, prev: number): void {
  const k = next / prev;
  for (const win of BrowserWindow.getAllWindows()) {
    const min = minSizes.get(win.id);
    if (!min || win.isDestroyed()) continue;
    const area = screen.getDisplayMatching(win.getBounds()).workArea;
    win.setMinimumSize(Math.min(px(min[0]), area.width), Math.min(px(min[1]), area.height));
    const nb = normalBounds.get(win.id);
    if (nb) normalBounds.set(win.id, { ...nb, width: Math.round(nb.width * k), height: Math.round(nb.height * k) });
    if (win.isMaximized() || win.isFullScreen()) continue;
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const width = Math.min(wa.width, Math.round(b.width * k));
    const height = Math.min(wa.height, Math.round(b.height * k));
    const x = Math.max(wa.x, Math.min(Math.round(b.x + (b.width - width) / 2), wa.x + wa.width - width));
    const y = Math.max(wa.y, Math.min(Math.round(b.y + (b.height - height) / 2), wa.y + wa.height - height));
    win.setBounds({ x, y, width, height });
  }
}

/**
 * Last size and position of each window while not filling the screen. Electron's
 * getNormalBounds() only knows about fills it started itself, not the ones openbox does for
 * the window guard (push against the top bar), so we keep our own.
 */
const normalBounds = new Map<number, Rectangle>();
const normalBoundsOf = (win: BrowserWindow): Rectangle => normalBounds.get(win.id) ?? win.getNormalBounds();

/** The open windows of one of our apps, most recently focused last. */
export function appWindows(appId: string): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && windowApp.get(w.id) === appId);
}

/** Windows that reported unsaved changes (Text Editor). */
const editedWindows = new Set<number>();

/** Every open window of our apps, with its app id and whether it has unsaved changes. */
export function allAppWindows(): { win: BrowserWindow; appId: string; edited: boolean }[] {
  return BrowserWindow.getAllWindows()
    .filter((w) => !w.isDestroyed() && windowApp.has(w.id))
    .map((win) => ({ win, appId: windowApp.get(win.id)!, edited: editedWindows.has(win.id) }));
}

const frameState = (win: BrowserWindow): FrameState => ({
  maximized: win.isMaximized(),
  fullscreen: win.isFullScreen(),
  focused: win.isFocused(),
});

// ------------------------------------------------------------------ moving and resizing

interface Drag {
  handle: DragHandle;
  x: number;
  y: number;
  bounds: Rectangle;
  started: boolean;
  /** Was filling the screen: the first move shrinks it back first. */
  wasFilled: boolean;
}
const drags = new Map<number, Drag>();
const DRAG_THRESHOLD = 3;

function dragMove(win: BrowserWindow, d: Drag, x: number, y: number): void {
  const dx = x - d.x;
  const dy = y - d.y;
  if (!d.started) {
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.started = true;
  }
  if (d.handle === 'move') {
    if (d.wasFilled) {
      // like macOS: back to the previous size, the same spot of the header under the pointer
      const normal = normalBoundsOf(win);
      const ratio = (d.x - d.bounds.x) / Math.max(1, d.bounds.width);
      const nx = Math.round(x - ratio * normal.width);
      const ny = Math.round(y - (d.y - d.bounds.y));
      win.unmaximize();
      win.setBounds({ x: nx, y: ny, width: normal.width, height: normal.height });
      d.wasFilled = false;
      d.bounds = { x: nx, y: ny, width: normal.width, height: normal.height };
      d.x = x;
      d.y = y;
      return;
    }
    win.setPosition(Math.round(d.bounds.x + dx), Math.round(d.bounds.y + dy));
    return;
  }
  const [minW, minH] = win.getMinimumSize();
  const b = { ...d.bounds };
  if (d.handle.includes('e')) b.width = Math.max(minW!, d.bounds.width + dx);
  if (d.handle.includes('s')) b.height = Math.max(minH!, d.bounds.height + dy);
  if (d.handle.includes('w')) {
    b.width = Math.max(minW!, d.bounds.width - dx);
    b.x = d.bounds.x + d.bounds.width - b.width;
  }
  if (d.handle.includes('n')) {
    b.height = Math.max(minH!, d.bounds.height - dy);
    b.y = d.bounds.y + d.bounds.height - b.height;
  }
  win.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
}

const HANDLES: DragHandle[] = ['move', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * The screen got smaller (resolution) or the work area changed (top bar / dock size after a
 * new scale): every window of ours is kept fully inside the work area, shrunk if needed.
 */
function fitWindows(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || !windowApp.has(win.id) || win.isMaximized() || win.isFullScreen() || win.isMinimized()) continue;
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    // a minimum size larger than the screen (big scale, small resolution) gives way
    const min = minSizes.get(win.id);
    if (min) win.setMinimumSize(Math.min(px(min[0]), wa.width), Math.min(px(min[1]), wa.height));
    const width = Math.min(b.width, wa.width);
    const height = Math.min(b.height, wa.height);
    const x = Math.max(wa.x, Math.min(b.x, wa.x + wa.width - width));
    const y = Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height));
    if (x !== b.x || y !== b.y || width !== b.width || height !== b.height) win.setBounds({ x, y, width, height });
  }
}

export function startAppFrames(): void {
  onScaleChange((next, prev) => {
    rescaleWindows(next, prev);
    // the top bar and dock change size too: fit again once the work area follows
    setTimeout(fitWindows, 600);
  });
  let fitTimer: NodeJS.Timeout | null = null;
  screen.on('display-metrics-changed', () => {
    if (fitTimer) clearTimeout(fitTimer);
    fitTimer = setTimeout(() => {
      fitTimer = null;
      fitWindows();
    }, 250);
  });
  const owned = (wc: WebContents) => {
    const win = BrowserWindow.fromWebContents(wc);
    return win && windowApp.has(win.id) ? win : null;
  };

  ipcMain.handle('lithe:frame:state:get', (e) => {
    const win = owned(e.sender);
    return win ? frameState(win) : { maximized: false, fullscreen: false, focused: true };
  });
  on('frame:state:sub', (e) => {
    const win = owned(e.sender);
    if (win) e.sender.send('lithe:frame:state', frameState(win));
  });
  on('frame:open:ready', (e) => {
    const id = e.sender.id;
    openReady.add(id);
    const paths = pendingOpen.get(id);
    pendingOpen.delete(id);
    if (paths?.length) e.sender.send('lithe:frame:open', paths);
  });
  on('frame:minimize', (e) => owned(e.sender)?.minimize());
  on('frame:toggleMaximize', (e) => {
    const win = owned(e.sender);
    if (!win || win.isFullScreen()) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  on('frame:toggleFullScreen', (e) => {
    const win = owned(e.sender);
    if (win) win.setFullScreen(!win.isFullScreen());
  });
  on('frame:close', (e) => owned(e.sender)?.close());
  on('frame:edited', (e, edited) => {
    const win = owned(e.sender);
    if (!win) return;
    if (edited === true) editedWindows.add(win.id);
    else editedWindows.delete(win.id);
  });
  on('frame:drag', (e, phase, handle) => {
    const win = owned(e.sender);
    if (!win || !isStr(phase, 10) || !HANDLES.includes(handle as DragHandle)) return;
    // the pointer in screen pixels (the page's own coordinates are zoomed by the UI scale)
    const { x, y } = screen.getCursorScreenPoint();
    const id = e.sender.id;
    if (phase === 'start') {
      // full screen: the header doesn't move the window (only its button exits full screen)
      if (win.isFullScreen()) return;
      if (handle !== 'move' && win.isMaximized()) return;
      drags.set(id, { handle: handle as DragHandle, x, y, bounds: win.getBounds(), started: false, wasFilled: win.isMaximized() });
    } else if (phase === 'move') {
      const d = drags.get(id);
      if (d) dragMove(win, d, x, y);
    } else drags.delete(id);
  });
}
