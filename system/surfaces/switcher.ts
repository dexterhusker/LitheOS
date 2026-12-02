import { BrowserWindow, desktopCapturer, screen } from 'electron';
import type { SwitcherState } from '../../shared/ipc';
import { isNum, on, topic } from '../hub';
import { appWebPreferences, loadPage } from '../pages';
import { px } from '../scale';
import { getApp } from '../services/apps';
import { addCommand } from '../services/control';
import { getSettings } from '../services/settings';
import { appWindowRects } from '../services/windowLayout';
import { activateWindow, getWindowsState, onWindowsChange, registerShellSurface } from '../services/windows';
import { getX11 } from '../x11client';
import { surfaceBackground } from '../compositor';

/**
 * Alt+Tab (Settings → System → Multitasking): a window in the middle of the screen with the
 * open windows, most recent first. openbox's Alt+Tab keybind runs `lithe-ctl switcher next`
 * (rc.xml, written by services/wmconfig); each press moves the choice; letting go of Alt
 * switches (the page sees the key go up). Thumbnails or just app icons.
 */

const state = topic<SwitcherState | null>('switcher', null);
let win: BrowserWindow | null = null;
/** Windows in the order of last use (most recent first), kept as focus changes. */
let recent: number[] = [];
let altCheck: NodeJS.Timeout | null = null;

function trackFocus(): void {
  const { activeId, windows } = getWindowsState();
  const ids = new Set(windows.map((w) => w.id));
  recent = recent.filter((id) => ids.has(id));
  if (activeId && ids.has(activeId)) recent = [activeId, ...recent.filter((id) => id !== activeId)];
  for (const w of [...windows].reverse()) if (!recent.includes(w.id)) recent.push(w.id);
}

function create(): BrowserWindow {
  const w = new BrowserWindow({
    width: 600,
    height: 200,
    frame: false,
    show: false,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    ...surfaceBackground(getSettings().theme === 'dark' ? '#28282b' : '#f2f2f5'),
    webPreferences: appWebPreferences(),
  });
  w.setTitle('Lithe Switcher');
  registerShellSurface(w);
  w.on('blur', () => cancel());
  w.once('closed', () => {
    win = null;
  });
  loadPage(w, 'switcher');
  return w;
}

async function open(step: number): Promise<void> {
  const cur = state.get();
  if (cur && win?.isVisible()) {
    const n = cur.items.length;
    state.set({ ...cur, index: (((cur.index + step) % n) + n) % n });
    checkAltSoon();
    return;
  }
  trackFocus();
  const { windows } = getWindowsState();
  const s = getSettings().multitasking;
  let ids = recent.filter((id) => windows.some((w) => w.id === id));
  // only the windows on the screen the pointer is on
  if (s.switcherScope === 'current' && screen.getAllDisplays().length > 1) {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
    const rects = await appWindowRects();
    ids = ids.filter((id) => {
      const r = rects.find((x) => x.id === id)?.rect;
      if (!r) return true; // minimised: keep
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      return cx >= d.x && cx < d.x + d.width && cy >= d.y && cy < d.y + d.height;
    });
  }
  if (ids.length === 0) return;
  const items = ids.map((id) => {
    const w = windows.find((x) => x.id === id)!;
    const app = w.appId ? getApp(w.appId) : null;
    return { id, title: w.title, app: app?.name ?? w.wmClass, icon: app?.icon ?? w.icon, thumb: null, minimized: w.minimized };
  });
  const index = ids.length > 1 ? (step > 0 ? 1 : ids.length - 1) : 0;
  state.set({ items, index, style: s.switcher });
  win ??= create();
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const thumbs = s.switcher === 'thumbnails';
  const cellW = px(thumbs ? 196 : 104);
  const width = Math.min(d.width - px(80), items.length * cellW + px(32));
  const height = px(thumbs ? 196 : 130);
  win.setBounds({ x: Math.round(d.x + (d.width - width) / 2), y: Math.round(d.y + (d.height - height) / 2), width, height });
  win.show();
  win.focus();
  checkAltSoon();
  if (thumbs) void captureThumbs(ids);
}

async function captureThumbs(ids: number[]): Promise<void> {
  try {
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: px(180), height: px(112) }, fetchWindowIcons: false });
    const cur = state.get();
    if (!cur) return;
    const byId = new Map(sources.map((s) => [Number(/^window:(\d+)/.exec(s.id)?.[1]), s.thumbnail]));
    state.set({
      ...cur,
      items: cur.items.map((it) => {
        const th = ids.includes(it.id) ? byId.get(it.id) : undefined;
        return th && !th.isEmpty() ? { ...it, thumb: th.toDataURL() } : it;
      }),
    });
  } catch (e) {
    console.error('[switcher] no thumbnails:', (e as Error).message);
  }
}

/**
 * Alt let go before our window had the keyboard (a quick Alt+Tab): the page never sees the key
 * go up. So shortly after each step, ask X whether Alt is still held; if not, switch.
 */
function checkAltSoon(): void {
  if (altCheck) clearTimeout(altCheck);
  altCheck = setTimeout(() => {
    altCheck = null;
    void getX11().then((x) => {
      if (!x || !state.get()) return;
      x.X.QueryPointer(x.root, (err, p) => {
        const ALT = 0x8; // Mod1
        if (!err && !(p.keyMask & ALT)) commit();
      });
    });
  }, 250);
}

function hide(): void {
  if (altCheck) clearTimeout(altCheck);
  altCheck = null;
  state.set(null);
  if (win && !win.isDestroyed()) win.hide();
}

function commit(index?: number): void {
  const cur = state.get();
  if (!cur) return;
  const item = cur.items[index ?? cur.index];
  hide();
  if (item) activateWindow(item.id);
}

function cancel(): void {
  if (state.get()) hide();
}

export function startSwitcher(): void {
  onWindowsChange(trackFocus);
  addCommand('switcher', ([dir]) => void open(dir === 'prev' ? -1 : 1));
  on('switcher:commit', (_e, i) => commit(isNum(i) ? i : undefined));
  on('switcher:cancel', () => cancel());
  on('switcher:step', (_e, by) => {
    if (isNum(by)) void open(by);
  });
}
