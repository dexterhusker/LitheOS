import { BrowserWindow, desktopCapturer, screen } from 'electron';
import type { DockPosition, DockPreviews, Rect, WindowPreview } from '../../shared/ipc';
import { surfaceBackground } from '../compositor';
import { clamp, isBool, isNum, on, topic } from '../hub';
import { appWebPreferences, loadPage } from '../pages';
import { px } from '../scale';
import { getApp } from '../services/apps';
import { activateWindow, appWindowsOf, closeWindow, onWindowsChange, registerShellSurface } from '../services/windows';
import { onContentSize, popupColor } from './common';

/**
 * Window previews: hovering a dock icon of an app with several windows shows a picture of each
 * (click one to bring it forward, × to close it). Its own window above (or beside) the dock,
 * so the dock never grows; it closes a moment after the pointer leaves both.
 */

const previews = topic<DockPreviews | null>('dock:previews', null);
const HIDE_DELAY_MS = 300;
const THUMB = { width: 240, height: 150 };

let win: BrowserWindow | null = null;
let size = { width: 200, height: 160 };
let target: { key: string; rect: Rect; position: DockPosition } | null = null;
let selfHover = false;
let hideTimer: NodeJS.Timeout | null = null;
const thumbs = new Map<number, { url: string | null; at: number }>();
const hoverListeners = new Set<(hover: boolean) => void>();

/** The dock keeps itself shown while the previews are hovered. */
export function onPreviewsHover(fn: (hover: boolean) => void): void {
  hoverListeners.add(fn);
}

export const previewsVisible = () => !!win && !win.isDestroyed() && win.isVisible();

function items(key: string): WindowPreview[] {
  return appWindowsOf(key).map((w) => ({
    id: w.id,
    title: w.title,
    minimized: w.minimized,
    thumb: thumbs.get(w.id)?.url ?? null,
  }));
}

function place(): void {
  if (!win || win.isDestroyed() || !target || !previews.get()) return;
  const r = target.rect;
  const s = screen.getDisplayMatching(r).bounds;
  const gap = px(8);
  let x = r.x + r.width / 2 - size.width / 2;
  let y = r.y - size.height - gap;
  if (target.position === 'left') {
    x = r.x + r.width + gap;
    y = r.y + r.height / 2 - size.height / 2;
  } else if (target.position === 'right') {
    x = r.x - size.width - gap;
    y = r.y + r.height / 2 - size.height / 2;
  }
  win.setBounds({
    x: Math.round(clamp(x, s.x + 4, s.x + s.width - size.width - 4)),
    y: Math.round(clamp(y, s.y + 4, s.y + s.height - size.height - 4)),
    ...size,
  });
  if (!win.isVisible()) win.showInactive();
}

/** Pictures of the app's windows (minimised ones have none: X doesn't draw them). */
async function capture(key: string): Promise<void> {
  const ids = new Set(appWindowsOf(key).filter((w) => !w.minimized).map((w) => w.id));
  if (!ids.size) return;
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: px(THUMB.width), height: px(THUMB.height) },
      fetchWindowIcons: false,
    });
    for (const src of sources) {
      const id = Number(/^window:(\d+)/.exec(src.id)?.[1]);
      if (!ids.has(id) || src.thumbnail.isEmpty()) continue;
      thumbs.set(id, { url: src.thumbnail.toDataURL(), at: Date.now() });
    }
  } catch (e) {
    console.error('[previews] cannot capture windows:', (e as Error).message);
  }
  if (target?.key === key) refresh();
}

function refresh(): void {
  if (!target) return;
  const list = items(target.key);
  if (list.length === 0) {
    hidePreviews(true);
    return;
  }
  const info = getApp(target.key); // null for windows of apps that aren't installed (by WM_CLASS)
  previews.set({ app: target.key, name: info?.name ?? target.key, icon: info?.icon ?? null, position: target.position, items: list });
}

/** Shows the previews of `key`'s windows next to `rect` (the icon's span of the dock, screen pixels). */
export function showPreviews(key: string, rect: Rect, position: DockPosition): boolean {
  if (appWindowsOf(key).length < 2) return false;
  cancelHide();
  const same = target?.key === key;
  target = { key, rect, position };
  refresh();
  if (same) place();
  void capture(key);
  return true;
}

function cancelHide(): void {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
}

/** Hides them now, or after a moment unless the pointer gets onto them. */
export function hidePreviews(now = false): void {
  cancelHide();
  const doHide = () => {
    hideTimer = null;
    if (selfHover && !now) return;
    target = null;
    previews.set(null);
    if (win && !win.isDestroyed() && win.isVisible()) win.hide();
    if (selfHover) {
      selfHover = false;
      for (const fn of hoverListeners) fn(false);
    }
  };
  if (now) doHide();
  else hideTimer = setTimeout(doHide, HIDE_DELAY_MS);
}

export function createPreviews(): void {
  win = new BrowserWindow({
    type: 'notification',
    width: size.width,
    height: size.height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    ...surfaceBackground(popupColor()),
    webPreferences: { ...appWebPreferences(), backgroundThrottling: false },
  });
  win.setTitle('Lithe Window Previews');
  registerShellSurface(win);
  onContentSize(win, (s) => {
    size = s;
    place();
  });
  onWindowsChange(() => {
    if (target) refresh();
  });

  on('previews:hover', (e, v) => {
    if (e.sender !== win?.webContents || !isBool(v)) return;
    selfHover = v;
    for (const fn of hoverListeners) fn(v);
    if (v) cancelHide();
    else hidePreviews();
  });
  on('previews:activate', (e, id) => {
    if (e.sender !== win?.webContents || !isNum(id)) return;
    activateWindow(id);
    hidePreviews(true);
  });
  on('previews:close', (e, id) => {
    if (e.sender !== win?.webContents || !isNum(id)) return;
    closeWindow(id);
    thumbs.delete(id);
  });
  loadPage(win, 'previews');
}
