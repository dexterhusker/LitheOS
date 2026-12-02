import { BrowserWindow, screen, type BrowserWindowConstructorOptions } from 'electron';
import type { Rect } from '../../shared/ipc';
import { surfaceBackground } from '../compositor';
import { clamp, isNum, on, senderWindow } from '../hub';
import { appWebPreferences, loadPage, type PageName } from '../pages';
import { getSettings } from '../services/settings';

/** Things every shell surface (popup, menu, dialog, launcher...) shares. */

type SizeHandler = (size: { width: number; height: number }) => void;
const sizeHandlers = new Map<number, SizeHandler>();

/** The page in `win` measures itself (shell.setSize); `fn` gets each new size. */
export function onContentSize(win: BrowserWindow, fn: SizeHandler): void {
  const id = win.webContents.id;
  sizeHandlers.set(id, fn);
  win.once('closed', () => sizeHandlers.delete(id));
}

export function startSurfaceIpc(): void {
  on('shell:setSize', (e, size) => {
    const s = size as { width?: unknown; height?: unknown } | null;
    if (!s || !isNum(s.width) || !isNum(s.height)) return;
    sizeHandlers.get(e.sender.id)?.({
      width: clamp(Math.ceil(s.width), 1, 8000),
      height: clamp(Math.ceil(s.height), 1, 8000),
    });
  });
}

/** Tells the page it was just shown (to reset its view, focus a field, animate in). */
export function sendShown(win: BrowserWindow): void {
  if (!win.isDestroyed()) win.webContents.send('lithe:shell:shown');
}

/** A rect given by a window's page, in screen coordinates. */
export function toScreen(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent, r: Rect): Rect {
  const b = senderWindow(e)?.getContentBounds() ?? { x: 0, y: 0 };
  return { x: Math.round(b.x + r.x), y: Math.round(b.y + r.y), width: Math.round(r.width), height: Math.round(r.height) };
}

/** Keeps a rect on the screen, `margin` px from the edges. */
export function clampToScreen(r: Rect, margin = 6): Rect {
  const s = screen.getDisplayMatching(r).bounds;
  return {
    ...r,
    x: Math.round(clamp(r.x, s.x + margin, s.x + s.width - r.width - margin)),
    y: Math.round(clamp(r.y, s.y + margin, s.y + s.height - r.height - margin)),
  };
}

/** What a window shows before its page paints (same as the popup-solid token). */
export const popupColor = () => (getSettings().theme === 'dark' ? '#28282b' : '#f2f2f5');

/** A frameless, always-on-top normal window for popups, menus and dialogs (hidden at first). */
export function createPopupWindow(page: PageName, title: string, extra: BrowserWindowConstructorOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 300,
    height: 200,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    ...surfaceBackground(popupColor()),
    webPreferences: appWebPreferences(),
    ...extra,
  });
  win.setTitle(title);
  loadPage(win, page);
  return win;
}
