import { BrowserWindow, screen } from 'electron';
import { existsSync } from 'node:fs';
import type { LockState } from '../../shared/ipc';
import { handle, isStr, on, topic } from '../hub';
import { checkPassword } from '../services/admin/password';
import { appWebPreferences, loadPage } from '../pages';
import { registerShellSurface } from '../services/windows';
import { getSettings } from '../services/settings';

/**
 * The lock screen (Super+L, the LitheOS menu, `lithe-ctl lock`): one full-screen window above
 * everything. While it shows, the page holds the keyboard (Chromium's Keyboard Lock, which
 * grabs the X keyboard for this window), so openbox's shortcuts (Alt+Tab, Super...) do
 * nothing. The password is checked in services/admin/password.ts (unix_chkpwd).
 */

const state = topic<LockState>('lock', { locked: false, waitUntil: 0, liveHint: false });
let win: BrowserWindow | null = null;
let failures = 0;

/** Debian live sessions: the user's password is "live" (live-config). */
const isLiveSession = () => existsSync('/run/live/medium');

function keepFullScreen(w: BrowserWindow): void {
  // HTML full screen lets the page lock the keyboard; Esc or a WM action may end it: again.
  void w.webContents
    .executeJavaScript(
      "document.documentElement.requestFullscreen().then(() => navigator.keyboard && navigator.keyboard.lock()).catch(() => {})",
      true
    )
    .catch(() => undefined);
}

export function lockScreen(): void {
  if (win && !win.isDestroyed()) {
    win.focus();
    return;
  }
  failures = 0;
  const b = screen.getPrimaryDisplay().bounds;
  win = new BrowserWindow({
    ...b,
    frame: false,
    show: false,
    // resizable: a window with a fixed size can't be made full screen by the window manager
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: getSettings().theme === 'dark' ? '#121318' : '#e9edf3',
    webPreferences: { ...appWebPreferences(), backgroundThrottling: false },
  });
  const w = win;
  w.setTitle('Lithe Lock');
  registerShellSurface(w);
  w.setAlwaysOnTop(true, 'screen-saver');
  state.set({ locked: true, waitUntil: 0, liveHint: isLiveSession() });
  w.once('ready-to-show', () => {
    w.show();
    w.setFullScreen(true); // after show (a full-screen window in the constructor maps early)
    w.focus();
    keepFullScreen(w);
  });
  w.webContents.on('leave-html-full-screen', () => {
    if (!w.isDestroyed() && state.get().locked) setTimeout(() => keepFullScreen(w), 50);
  });
  // something else got focus (a new window): take it back while locked
  w.on('blur', () => {
    if (!w.isDestroyed() && state.get().locked) setTimeout(() => !w.isDestroyed() && w.focus(), 100);
  });
  screen.on('display-metrics-changed', () => {
    if (!w.isDestroyed()) w.setBounds(screen.getPrimaryDisplay().bounds);
  });
  loadPage(w, 'lock');
}

function unlock(): void {
  state.set({ locked: false, waitUntil: 0, liveHint: false });
  const w = win;
  win = null;
  if (!w || w.isDestroyed()) return;
  void w.webContents.executeJavaScript('navigator.keyboard && navigator.keyboard.unlock(); document.exitFullscreen().catch(() => {})', true).catch(() => undefined);
  w.setClosable(true);
  setTimeout(() => {
    if (!w.isDestroyed()) w.destroy();
  }, 150);
}

export const isLocked = () => state.get().locked;
/** services/iris: nobody's voice is listened to while the screen is locked. */
export const onLockChange = (cb: (locked: boolean) => void) => state.onChange((s) => cb(s.locked));

export function startLock(): void {
  handle('lock:unlock', async (e, password) => {
    if (!win || e.sender !== win.webContents || !isStr(password, 512)) return false;
    const now = Date.now();
    if (state.get().waitUntil > now) return false;
    if (await checkPassword(password)) {
      unlock();
      return true;
    }
    failures += 1;
    // after 3 wrong tries, a growing pause (5 s, 10 s, ... up to a minute)
    if (failures >= 3) state.set({ ...state.get(), waitUntil: Date.now() + Math.min(60, 5 * (failures - 2)) * 1000 });
    return false;
  });
  on('lock:lock', () => lockScreen());
}
