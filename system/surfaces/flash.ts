import { BrowserWindow, screen } from 'electron';
import { isCompositing } from '../compositor';
import { getSettings } from '../services/settings';
import { registerShellSurface } from '../services/windows';

/**
 * Accessibility → Hearing → Flash the screen: a quick light over the screen when an alert
 * sound would play (a new notification). A window of its own that never takes focus, shown
 * for a moment; see-through with a compositor, a short solid flash without one.
 */

let win: BrowserWindow | null = null;

export function flashScreen(): void {
  const b = screen.getPrimaryDisplay().bounds;
  const light = getSettings().theme === 'dark' ? '#ffffff' : '#000000';
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({
      type: 'notification',
      ...b,
      frame: false,
      show: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      hasShadow: false,
      transparent: isCompositing(),
      backgroundColor: isCompositing() ? '#00000000' : light,
    });
    win.setTitle('Lithe Flash');
    registerShellSurface(win);
    void win.loadURL('about:blank');
  }
  const w = win;
  w.setBounds(b);
  if (isCompositing()) {
    w.setBackgroundColor(`${light}40`); // 25 % of white (dark theme) or black (light)
  }
  w.showInactive();
  setTimeout(() => !w.isDestroyed() && w.hide(), 180);
}
