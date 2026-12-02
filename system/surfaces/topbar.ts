import { BrowserWindow, screen } from 'electron';
import { surfaceBackground } from '../compositor';
import { appWebPreferences, loadPage } from '../pages';
import { getSettings } from '../services/settings';
import { registerShellSurface } from '../services/windows';
import { onScaleChange, px } from '../scale';
import { setStrut } from '../x11';

/** Height of the top bar in screen pixels (32 at 100%; follows the UI scale). */
export const topbarHeight = (): number => px(32);

/**
 * The top bar: an X11 *dock* window across the top of the screen. openbox never decorates or
 * moves dock windows and keeps them above apps; the strut keeps maximised windows below it.
 */
export function createTopBar(): BrowserWindow {
  const { bounds } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    type: 'dock',
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: topbarHeight(),
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    ...surfaceBackground(getSettings().theme === 'dark' ? '#2c2c2e' : '#f5f5f7'),
    webPreferences: appWebPreferences(),
  });
  win.setTitle('Lithe Top Bar');
  // Clicking the bar must not count as switching away from the current app.
  registerShellSurface(win);

  win.once('ready-to-show', () => {
    win.showInactive(); // never steal focus from apps
    win.setVisibleOnAllWorkspaces(true); // shell surfaces belong to every desktop (after mapping)
    void setStrut(win, { top: topbarHeight() }, bounds.width, bounds.height);
  });

  // Screen size (resolution, VM window resized) or UI scale changed: follow it.
  const fit = () => {
    if (win.isDestroyed()) return; // LitheOS is quitting
    const b = screen.getPrimaryDisplay().bounds;
    win.setBounds({ x: b.x, y: b.y, width: b.width, height: topbarHeight() });
    void setStrut(win, { top: topbarHeight() }, b.width, b.height);
  };
  screen.on('display-metrics-changed', fit);
  onScaleChange(fit);

  loadPage(win, 'topbar');
  return win;
}
