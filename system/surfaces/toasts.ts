import { BrowserWindow, screen } from 'electron';
import type { Toast } from '../../shared/ipc';
import { surfaceBackground } from '../compositor';
import { appWebPreferences, loadPage } from '../pages';
import { onToastsChange } from '../services/notifications';
import { registerShellSurface } from '../services/windows';
import { onContentSize, popupColor } from './common';
import { onScaleChange, px } from '../scale';

/**
 * Notification toasts: one X11 *notification* window in the top-right corner, below the top
 * bar, sized to the toasts it holds and hidden when there are none. Shown without taking
 * focus, so a toast never interrupts typing.
 */

const MARGIN = 10;

export function createToasts(): BrowserWindow {
  let size = { width: 360, height: 10 };
  let count = 0;

  const win = new BrowserWindow({
    type: 'notification',
    width: size.width,
    height: size.height,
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
  });
  win.setTitle('Lithe Notifications');
  registerShellSurface(win);

  const place = () => {
    if (win.isDestroyed()) return;
    const wa = screen.getPrimaryDisplay().workArea;
    win.setBounds({ x: wa.x + wa.width - size.width - px(MARGIN), y: wa.y + px(MARGIN), ...size });
    if (count > 0 && !win.isVisible()) {
      win.showInactive();
      win.setVisibleOnAllWorkspaces(true);
    } else if (count === 0 && win.isVisible()) win.hide();
  };

  onContentSize(win, (s) => {
    size = s;
    place();
  });
  onToastsChange((toasts: Toast[]) => {
    count = toasts.length;
    // hide at once; showing waits for the page to report the new size
    if (count === 0) place();
  });
  screen.on('display-metrics-changed', place);
  onScaleChange(place);

  loadPage(win, 'notifications');
  return win;
}
