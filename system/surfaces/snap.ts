import { BrowserWindow } from 'electron';
import type { Rect } from '../../shared/ipc';
import { isCompositing } from '../compositor';
import { appWebPreferences, loadPage } from '../pages';
import { registerShellSurface } from '../services/windows';

/**
 * The snap preview (Settings → System → Multitasking): while a window is dragged to a screen
 * edge, a see-through box shows where it will go. A window of its own (type notification, never
 * focused), made on first use. Needs a compositor; without one nothing is shown.
 */

let win: BrowserWindow | null = null;
let shownAt: string | null = null;

function create(): BrowserWindow {
  const w = new BrowserWindow({
    type: 'notification',
    show: false,
    frame: false,
    focusable: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    hasShadow: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: appWebPreferences(),
  });
  w.setTitle('Lithe Snap');
  registerShellSurface(w);
  loadPage(w, 'snap');
  w.once('closed', () => {
    win = null;
  });
  return w;
}

/** Shows the preview over `rect` (screen pixels), or hides it with null. */
export function showSnap(rect: Rect | null): void {
  if (!isCompositing()) return;
  const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : null;
  if (key === shownAt) return;
  shownAt = key;
  if (!rect) {
    if (win && !win.isDestroyed()) win.hide();
    return;
  }
  win ??= create();
  const inset = 6;
  win.setBounds({ x: rect.x + inset, y: rect.y + inset, width: Math.max(10, rect.width - 2 * inset), height: Math.max(10, rect.height - 2 * inset) });
  if (!win.isVisible()) win.showInactive();
}
