import { screen, type BrowserWindow } from 'electron';
import type { DialogAnswer, DialogRequest, MenuEntry, MenuRequest, PopupName, Rect } from '../../shared/ipc';
import type { SpotlightRequest } from '../../shared/iris';
import { isLocked } from './lock';
import { handle, isBool, isRect, isStr, on, senderWindow, topic } from '../hub';
import type { PageName } from '../pages';
import { handBackFocus, isLitheAppWindow, registerShellSurface } from '../services/windows';

const xidOfWin = (w: BrowserWindow) => {
  const b = w.getNativeWindowHandle();
  return b.length >= 4 ? b.readUInt32LE(0) : 0;
};
import { clampToScreen, createPopupWindow, onContentSize, sendShown, toScreen } from './common';
import { topbarHeight } from './topbar';
import { px } from '../scale';

/**
 * Popups (Control Centre, calendar), menus and dialogs: each is its own frameless,
 * always-on-top window, sized to its content, that closes when it loses focus (a click
 * anywhere else) or on Esc. Windows are created on first use and then kept hidden, so they
 * open instantly the next time.
 */

export const openPopup = topic<PopupName | null>('shell:open', null);

/** A click on a popup's own button closes the popup (blur) and then asks to open it again. */
const REOPEN_GUARD_MS = 300;

class Surface {
  win: BrowserWindow | null = null;
  size: { width: number; height: number } | null = null;
  private lastHidden = 0;
  private shownAt = 0;
  private waitingForSize = false;
  /**
   * The full-screen window that opened this (menu of a Select, a dialog). openbox keeps a
   * full-screen window above the dock and top bar only while it *or one of its transient
   * windows* has focus: without this, opening a menu brought the top bar and dock over it.
   */
  private owner: BrowserWindow | null = null;

  setOwner(win: BrowserWindow | null): void {
    // our app windows (and full-screen ones), not shell surfaces like the top bar or dock
    this.owner = win && !win.isDestroyed() && (win.isFullScreen() || isLitheAppWindow(xidOfWin(win))) ? win : null;
  }

  constructor(
    private page: PageName,
    private title: string,
    private place: (size: { width: number; height: number }) => Rect,
    private onHide: () => void = () => undefined
  ) {}

  get visible(): boolean {
    return !!this.win && !this.win.isDestroyed() && this.win.isVisible();
  }

  get justHidden(): boolean {
    return Date.now() - this.lastHidden < REOPEN_GUARD_MS;
  }

  private ensure(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win;
    const win = createPopupWindow(this.page, this.title);
    this.win = win;
    registerShellSurface(win);
    // Close on blur, but not for a late blur from the previous showing (a dialog shown again
    // right after it was answered, e.g. "wrong password, try again"): it must have been shown
    // for a moment and still be without focus shortly after.
    win.on('blur', () => {
      if (Date.now() - this.shownAt < 300) return;
      setTimeout(() => {
        if (this.visible && !this.win!.isFocused()) this.hide();
      }, 60);
    });
    onContentSize(win, (size) => {
      this.size = size;
      if (this.waitingForSize) {
        this.waitingForSize = false;
        this.reveal();
      } else if (this.visible) win.setBounds(this.place(size));
    });
    win.on('closed', () => {
      this.win = null;
      this.size = null;
    });
    return win;
  }

  /**
   * Shows the window. With `fresh` (new menu/dialog content) it waits for the page to report
   * the size of that content first; the page reports it each time its request changes.
   */
  show(fresh = false): void {
    this.ensure();
    if (this.size && !fresh) {
      this.reveal();
      return;
    }
    this.waitingForSize = true;
    setTimeout(() => {
      // no report came (page still loading, or nothing changed): show with what we know
      if (this.waitingForSize && this.size) {
        this.waitingForSize = false;
        this.reveal();
      }
    }, 300);
  }

  private reveal(): void {
    const win = this.win;
    if (!win || win.isDestroyed() || !this.size) return;
    win.setParentWindow(this.owner && !this.owner.isDestroyed() ? this.owner : null);
    win.setBounds(this.place(this.size));
    sendShown(win);
    this.shownAt = Date.now();
    win.show();
    win.focus();
  }

  hide(): void {
    this.waitingForSize = false;
    if (!this.visible) return;
    if (handBackFocus(this.win!)) {
      const showing = this.shownAt;
      // (not if the same surface was shown again meanwhile with something new)
      setTimeout(() => this.shownAt === showing && this.hideNow(), 60);
      return;
    }
    this.hideNow();
  }

  private hideNow(): void {
    if (!this.visible) return;
    this.win!.hide();
    if (this.owner) {
      this.owner = null;
      this.win!.setParentWindow(null);
    }
    this.lastHidden = Date.now();
    this.onHide();
  }
}

// ------------------------------------------------------------------ Control Centre, calendar

/** Where each popup's button is; opened from the keyboard (lithe-ctl) before any click, the
 * popup goes to the right end of the top bar, where its button is. */
const anchors: Partial<Record<PopupName, Rect>> = {};
const anchorOf = (name: PopupName): Rect =>
  anchors[name] ?? { x: screen.getPrimaryDisplay().bounds.width - 8, y: 0, width: 0, height: topbarHeight() };

const below = (name: PopupName, align: 'right' | 'center') => (size: { width: number; height: number }) => {
  const a = anchorOf(name);
  const y = topbarHeight() + px(5);
  const x = align === 'right' ? a.x + a.width - size.width : a.x + a.width / 2 - size.width / 2;
  return clampToScreen({ x, y, ...size });
};

const popups: Partial<Record<PopupName, Surface>> = {
  controlcentre: new Surface('controlcentre', 'Lithe Control Centre', below('controlcentre', 'right'), () =>
    onPopupHidden('controlcentre')
  ),
  calendar: new Surface('calendar', 'Lithe Calendar', below('calendar', 'center'), () => onPopupHidden('calendar')),
};

function onPopupHidden(name: PopupName): void {
  if (openPopup.get() === name) openPopup.set(null);
}

// ------------------------------------------------------------------ Spotlight (Super+Space)

const spotlightRequest = topic<SpotlightRequest>('spotlight:request', { n: 0, mode: 'type' });

/** Centred, a little above the middle; it grows downwards as results appear. */
const spotlight = new Surface('spotlight', 'Lithe Spotlight', (size) => {
  const wa = screen.getPrimaryDisplay().workArea;
  return clampToScreen({ x: wa.x + (wa.width - size.width) / 2, y: wa.y + wa.height * 0.16, ...size });
});

export const spotlightWindow = () => spotlight.win;

/** 'voice': show what was said and its answer instead of an empty field. */
export function showSpotlight(mode: SpotlightRequest['mode']): void {
  if (isLocked()) return;
  hidePopups();
  menu.hide();
  if (spotlight.visible) {
    if (mode === 'voice') spotlightRequest.set({ n: spotlightRequest.get().n + 1, mode });
    spotlight.win!.focus();
    return;
  }
  spotlightRequest.set({ n: spotlightRequest.get().n + 1, mode });
  spotlight.show();
}

export function toggleSpotlight(): void {
  if (spotlight.visible) spotlight.hide();
  else if (!spotlight.justHidden) showSpotlight('type');
}

/** The launcher registers itself here (it is full screen, see launcher.ts). */
let launcherToggle: (() => void) | null = null;
export function setLauncherToggle(fn: () => void): void {
  launcherToggle = fn;
}

export function togglePopup(name: PopupName, at?: Rect): void {
  if (name === 'launcher') {
    launcherToggle?.();
    return;
  }
  const p = popups[name];
  if (!p) return;
  if (p.visible) {
    p.hide();
    return;
  }
  if (p.justHidden) return; // the click that closed it was on its own button
  for (const other of Object.values(popups)) if (other !== p) other.hide();
  if (at) anchors[name] = at;
  openPopup.set(name);
  p.show();
}

export function hidePopups(): void {
  for (const p of Object.values(popups)) p.hide();
}

// ------------------------------------------------------------------ menus

const menuRequest = topic<MenuRequest | null>('shell:menuRequest', null);
let menuResolve: ((v: string | null) => void) | null = null;
let menuAt: { rect: Rect; placement: MenuRequest['placement'] } = {
  rect: { x: 0, y: 0, width: 0, height: 0 },
  placement: 'below',
};

const menu = new Surface(
  'menu',
  'Lithe Menu',
  (size) => {
    const a = menuAt.rect;
    let x = a.x;
    let y = a.y + a.height + 4;
    if (menuAt.placement === 'above') {
      x = a.x + a.width / 2 - size.width / 2;
      y = a.y - size.height - 6;
    } else if (menuAt.placement === 'right' || menuAt.placement === 'left') {
      x = menuAt.placement === 'right' ? a.x + a.width + 6 : a.x - size.width - 6;
      y = a.y + a.height / 2 - size.height / 2;
    } else if (menuAt.placement === 'pointer') {
      y = a.y;
      const s = screen.getDisplayMatching(a).bounds;
      if (y + size.height > s.y + s.height - 6) y = a.y - size.height; // flip up near the bottom
      if (x + size.width > s.x + s.width - 6) x = a.x - size.width; // flip left near the right edge
    }
    return clampToScreen({ x, y, ...size });
  },
  () => {
    settleMenu(null);
    afterMenu?.();
  }
);

/** The launcher keeps its focus around its own menus (see launcher.ts). */
export const isMenuVisible = () => menu.visible;
let afterMenu: (() => void) | null = null;
export function setAfterMenu(fn: () => void): void {
  afterMenu = fn;
}

function settleMenu(value: string | null): void {
  const r = menuResolve;
  menuResolve = null;
  r?.(value);
}

function validEntries(items: unknown): MenuEntry[] | null {
  if (!Array.isArray(items) || items.length > 60) return null;
  const out: MenuEntry[] = [];
  for (const it of items) {
    if (it === null) out.push(null);
    else if (it && isStr(it.id, 200) && isStr(it.label, 300)) {
      out.push({ id: it.id, label: it.label, disabled: !!it.disabled, checked: !!it.checked, danger: !!it.danger });
    } else return null;
  }
  return out;
}

// ------------------------------------------------------------------ dialogs

const dialogRequest = topic<DialogRequest | null>('shell:dialogRequest', null);
let dialogResolve: ((v: DialogAnswer) => void) | null = null;
let dialogTimer: NodeJS.Timeout | null = null;

const dialogSurface = new Surface(
  'dialog',
  'Lithe Dialog',
  (size) => {
    const s = screen.getPrimaryDisplay().workArea;
    return clampToScreen({ x: s.x + (s.width - size.width) / 2, y: s.y + (s.height - size.height) / 3, ...size });
  },
  () => settleDialog(null)
);

/** Answers the open dialog. A dialog closed without an answer gives false (confirm) / null. */
function settleDialog(value: DialogAnswer): void {
  if (dialogTimer) clearTimeout(dialogTimer);
  dialogTimer = null;
  const r = dialogResolve;
  const kind = dialogRequest.get()?.kind;
  dialogResolve = null;
  r?.(value === null && (kind === 'confirm' || kind === 'info') ? false : value);
}

function validDialog(d: unknown): DialogRequest | null {
  const r = d as Record<string, unknown> | null;
  const kinds = ['confirm', 'info', 'password', 'choice'];
  if (!r || !kinds.includes(r.kind as string) || !isStr(r.title, 300)) return null;
  const opt = (v: unknown) => (isStr(v, 2000) ? v : undefined);
  const rows = Array.isArray(r.rows)
    ? (r.rows as unknown[])
        .filter((x): x is [string, string] => Array.isArray(x) && isStr(x[0], 200) && isStr(x[1], 2000))
        .slice(0, 20)
    : undefined;
  const buttons = Array.isArray(r.buttons)
    ? (r.buttons as Record<string, unknown>[])
        .filter((b) => b && isStr(b.id, 100) && isStr(b.label, 200))
        .slice(0, 4)
        .map((b) => ({ id: b.id as string, label: b.label as string, danger: !!b.danger }))
    : undefined;
  return {
    kind: r.kind as DialogRequest['kind'],
    title: r.title,
    message: opt(r.message),
    icon: opt(r.icon) ?? null,
    rows,
    confirmLabel: opt(r.confirmLabel),
    cancelLabel: opt(r.cancelLabel),
    danger: !!r.danger,
    buttons,
    timeoutMs: typeof r.timeoutMs === 'number' && r.timeoutMs > 0 ? Math.min(r.timeoutMs, 600_000) : undefined,
    error: opt(r.error),
  };
}

/**
 * Shows a dialog window and resolves with the answer (used by system/ too: untrusted
 * shortcuts, administrator passwords, "keep this resolution?").
 */
export function showDialog(req: DialogRequest): Promise<DialogAnswer> {
  settleDialog(null); // a newer dialog replaces an open one
  dialogRequest.set(req);
  dialogSurface.show(true);
  return new Promise((resolve) => {
    dialogResolve = resolve;
    if (req.timeoutMs) {
      dialogTimer = setTimeout(() => {
        settleDialog(null);
        dialogSurface.hide();
      }, req.timeoutMs);
    }
  });
}

// ------------------------------------------------------------------ IPC

export function startPopups(): void {
  on('shell:toggle', (e, name, rect) => {
    if (name !== 'controlcentre' && name !== 'calendar' && name !== 'launcher') return;
    togglePopup(name, isRect(rect) ? toScreen(e, rect) : undefined);
  });

  // A popup/menu/dialog closes itself (Esc, or after an action).
  on('shell:close', (e) => {
    const win = senderWindow(e);
    for (const s of [...Object.values(popups), menu, dialogSurface, spotlight]) if (s.win === win) s.hide();
    if (win && launcherCloser) launcherCloser(win);
  });

  handle('shell:menu', (e, req) => {
    const r = req as MenuRequest | null;
    const items = validEntries(r?.items);
    if (!r || !items || !isRect(r.anchor)) return null;
    settleMenu(null); // a newer menu replaces an open one
    menuAt = {
      rect: toScreen(e, r.anchor),
      placement: ['above', 'left', 'right', 'pointer'].includes(r.placement) ? r.placement : 'below',
    };
    menuRequest.set({ items, anchor: r.anchor, placement: menuAt.placement });
    menu.setOwner(senderWindow(e));
    menu.show(true);
    return new Promise<string | null>((resolve) => {
      menuResolve = resolve;
    });
  });

  handle('shell:dialog', (e, req) => {
    const d = validDialog(req);
    if (!d) return null;
    const p = showDialog(d);
    dialogSurface.setOwner(senderWindow(e));
    return p;
  });

  on('shell:answer', (e, value) => {
    const win = senderWindow(e);
    if (win && win === menu.win) {
      settleMenu(isStr(value, 200) ? value : null);
      menu.hide();
    } else if (win && win === dialogSurface.win) {
      settleDialog(isBool(value) || isStr(value, 1000) ? value : null);
      dialogSurface.hide();
    }
  });
}

let launcherCloser: ((win: BrowserWindow) => void) | null = null;
export function setLauncherCloser(fn: (win: BrowserWindow) => void): void {
  launcherCloser = fn;
}
