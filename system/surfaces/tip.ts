import { app, BrowserWindow, screen, type WebContents } from 'electron';
import type { Rect, TipPlacement } from '../../shared/ipc';
import { surfaceBackground } from '../compositor';
import { clamp, isRect, isStr, on, topic } from '../hub';
import { appWebPreferences, loadPage } from '../pages';
import { px } from '../scale';
import { registerShellSurface } from '../services/windows';
import { onContentSize, popupColor } from './common';

/**
 * Tooltips: one small X11 window (type notification, never focused) that every LitheOS page
 * shares, so a tip can reach outside its own window (top bar, dock, small popups) and always
 * looks the same. Pages ask through shell.tip (shared/app/tooltips.ts shows the ones of
 * elements with data-tip / title after a short hover; the dock shows its names at once).
 */

const textTopic = topic<string | null>('shell:tip', null);
const GAP = 6;

let win: BrowserWindow | null = null;
let size = { width: 60, height: 24 };
let text: string | null = null;
/** The element the tip belongs to, in screen pixels, and where the tip goes. */
let target: { rect: Rect; placement: TipPlacement } | null = null;
let owner: WebContents | null = null;

function place(): void {
  if (!win || win.isDestroyed() || !target || !text) return;
  const { rect: r, placement } = target;
  const s = screen.getDisplayMatching(r).bounds;
  const { width: w, height: h } = size;
  const gap = px(GAP);
  let x = r.x + r.width / 2 - w / 2;
  let y = r.y + r.height + gap;
  if (placement === 'above' || (placement === 'below' && y + h > s.y + s.height)) y = r.y - h - gap;
  if (placement === 'above' && y < s.y) y = r.y + r.height + gap;
  if (placement === 'right' || placement === 'left') {
    y = r.y + r.height / 2 - h / 2;
    x = placement === 'right' ? r.x + r.width + gap : r.x - w - gap;
  }
  win.setBounds({
    x: Math.round(clamp(x, s.x + 4, s.x + s.width - w - 4)),
    y: Math.round(clamp(y, s.y + 2, s.y + s.height - h - 2)),
    width: w,
    height: h,
  });
  if (!win.isVisible()) win.showInactive();
}

/** Shows `label` next to `rect` (screen pixels); the page measures it first if it is new. */
export function showTip(label: string, rect: Rect, placement: TipPlacement, from: WebContents | null = null): void {
  if (!win || win.isDestroyed()) return;
  target = { rect, placement };
  owner = from;
  if (label === text) place();
  else {
    text = label;
    textTopic.set(label); // the page reports its size, then place() shows it
  }
}

export function hideTip(from?: WebContents): void {
  if (from && owner && from !== owner) return; // another window's tip
  target = null;
  text = null;
  owner = null;
  textTopic.set(null);
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

export function createTip(): void {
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
    // it measures new text while hidden
    webPreferences: { ...appWebPreferences(), backgroundThrottling: false },
  });
  win.setTitle('Lithe Tip');
  registerShellSurface(win);
  onContentSize(win, (s) => {
    size = s;
    place();
  });

  on('shell:tip', (e, label, rect, placement) => {
    if (!isStr(label, 300) || !isRect(rect)) {
      hideTip(e.sender);
      return;
    }
    const b = BrowserWindow.fromWebContents(e.sender)?.getContentBounds();
    if (!b) return;
    const p: TipPlacement = placement === 'above' || placement === 'left' || placement === 'right' ? placement : 'below';
    showTip(label, { x: b.x + rect.x, y: b.y + rect.y, width: rect.width, height: rect.height }, p, e.sender);
  });
  // a window that hides or closes takes its tip with it
  const watch = (w: BrowserWindow) => {
    if (w === win) return;
    const wc = w.webContents;
    w.on('hide', () => hideTip(wc));
    w.on('minimize', () => hideTip(wc));
    wc.once('destroyed', () => hideTip(wc));
  };
  for (const w of BrowserWindow.getAllWindows()) watch(w);
  app.on('browser-window-created', (_e, w) => watch(w));
  loadPage(win, 'tip');
}
