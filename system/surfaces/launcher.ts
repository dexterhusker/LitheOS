import { BrowserWindow, screen } from 'electron';
import { appWebPreferences, loadPage } from '../pages';
import { getSettings } from '../services/settings';
import { handBackFocus, registerShellSurface } from '../services/windows';
import { sendShown } from './common';
import { hidePopups, isMenuVisible, openPopup, setAfterMenu, setLauncherCloser, setLauncherToggle } from './popups';

/**
 * The launcher (Launchpad-style grid of all apps): a frameless, always-on-top window in full
 * screen state, so it covers the top bar and dock like Launchpad. It takes keyboard focus for
 * the search field and hides when it loses focus. Created once (shortly after start-up) and
 * then shown/hidden, so it opens instantly.
 */

let win: BrowserWindow | null = null;
let lastHidden = 0;

function ensure(): BrowserWindow {
  if (win && !win.isDestroyed()) return win;
  const w = new BrowserWindow({
    ...screen.getPrimaryDisplay().bounds,
    frame: false,
    // not `fullscreen: true` here: that maps the window at once, even with show: false
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    hasShadow: false,
    show: false,
    backgroundColor: getSettings().theme === 'dark' ? '#121318' : '#e9edf3', // the wallpaper's base colour
    webPreferences: appWebPreferences(),
  });
  w.setTitle('Lithe Launcher');
  registerShellSurface(w);
  // Focus going to the launcher's own right-click menu doesn't close it.
  w.on('blur', () => setTimeout(() => !isMenuVisible() && hide(), 80));
  w.on('closed', () => {
    win = null;
  });
  loadPage(w, 'launcher');
  win = w;
  return w;
}

const visible = () => !!win && !win.isDestroyed() && win.isVisible();

function show(): void {
  const w = ensure();
  hidePopups();
  w.setBounds(screen.getPrimaryDisplay().bounds);
  sendShown(w);
  w.show();
  if (!w.isFullScreen()) w.setFullScreen(true); // covers the top bar and dock
  w.focus();
  openPopup.set('launcher');
}

function hide(): void {
  if (!visible()) return;
  if (handBackFocus(win!)) {
    setTimeout(hide, 60); // the launcher no longer has the keyboard then
    return;
  }
  win!.hide();
  lastHidden = Date.now();
  if (openPopup.get() === 'launcher') openPopup.set(null);
}

export function toggleLauncher(): void {
  if (visible()) hide();
  else if (Date.now() - lastHidden > 300) show();
}

export function createLauncher(): void {
  setLauncherToggle(toggleLauncher);
  setLauncherCloser((w) => {
    if (w === win) hide();
  });
  setAfterMenu(() => {
    if (visible()) win!.focus();
  });
  // Build it in the background once the rest of the desktop is up.
  setTimeout(ensure, 2500);
}
