import { BrowserWindow, screen } from 'electron';
import { appWebPreferences, loadPage } from '../pages';
import { getSettings } from '../services/settings';
import { registerDesktopWindow } from '../services/windows';

/**
 * The desktop: an X11 *desktop* window covering the whole screen, holding the wallpaper and
 * the desktop icons. openbox always keeps desktop windows below every other window,
 * never decorates or moves them, and shows them on every workspace.
 */
export function createDesktop(): BrowserWindow {
  const win = new BrowserWindow({
    type: 'desktop',
    ...screen.getPrimaryDisplay().bounds,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    backgroundColor: getSettings().theme === 'dark' ? '#121318' : '#e9edf3', // the wallpaper's base colour
    webPreferences: appWebPreferences(),
  });
  win.setTitle('Lithe Desktop');
  registerDesktopWindow(win);

  win.once('ready-to-show', () => {
    win.showInactive();
    win.setVisibleOnAllWorkspaces(true);
    // openbox places a new window inside the free area (below the top bar's strut), even a
    // desktop window; move it back to cover the whole screen once it is mapped.
    cover();
  });
  // The desktop always covers the screen exactly (the user can't move it, so any move comes
  // from window placement and is undone).
  const cover = () => {
    if (win.isDestroyed()) return;
    const want = screen.getPrimaryDisplay().bounds;
    const have = win.getBounds();
    if (have.x !== want.x || have.y !== want.y || have.width !== want.width || have.height !== want.height) {
      win.setBounds(want);
    }
  };
  win.on('move', cover);
  screen.on('display-metrics-changed', cover);

  loadPage(win, 'desktop');
  return win;
}