import { BrowserWindow, screen } from 'electron';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import type { PickRequest } from '../../shared/ipc';
import { handle, isStr, on } from '../hub';
import { appWebPreferences, loadPage } from '../pages';
import { px } from '../scale';
import { getSettings } from '../services/settings';
import { registerShellSurface } from '../services/windows';

/**
 * LitheOS's own open/save dialog (instead of GTK's, which looked foreign and ignored dark
 * mode). One window per request, modal to the window that asked: its page (shell/filepicker)
 * browses with the Files service and answers with the chosen paths, which are checked here.
 */

interface Pending {
  req: PickRequest;
  resolve: (paths: string[] | null) => void;
}
const pending = new Map<number, Pending>();

const SIZE = { width: 820, height: 540 };

const matches = (req: PickRequest, p: string) =>
  !req.extensions?.length || req.extensions.includes(path.extname(p).slice(1).toLowerCase());

/** Checks the page's answer: real files for opening, a file in a real folder for saving. */
function validate(req: PickRequest, answer: unknown): string[] | null {
  if (!Array.isArray(answer) || !answer.length || answer.length > 500) return null;
  const out: string[] = [];
  for (const p of answer) {
    if (!isStr(p, 4096) || !path.isAbsolute(p)) return null;
    const clean = path.normalize(p);
    try {
      if (req.mode === 'folder') {
        if (!statSync(clean).isDirectory()) return null;
      } else if (req.mode === 'open') {
        if (!statSync(clean).isFile() || !matches(req, clean)) return null;
      } else if (!statSync(path.dirname(clean)).isDirectory() || path.basename(clean).length === 0) return null;
    } catch {
      return null;
    }
    out.push(clean);
  }
  return req.mode !== 'save' && !req.multiple ? out.slice(0, 1) : out;
}

/**
 * Shows the dialog; resolves with the chosen paths, or null when cancelled. Pass the window
 * that asks (it can't be used meanwhile, like any dialog).
 */
export function pickFiles(req: PickRequest, parent: BrowserWindow | null = null): Promise<string[] | null> {
  const owner = parent && !parent.isDestroyed() && parent.isVisible() ? parent : null;
  const area = owner ? owner.getBounds() : screen.getPrimaryDisplay().workArea;
  const wa = screen.getDisplayMatching(area).workArea;
  const width = Math.min(px(SIZE.width), wa.width - 20);
  const height = Math.min(px(SIZE.height), wa.height - 20);
  const x = Math.round(Math.max(wa.x, Math.min(area.x + (area.width - width) / 2, wa.x + wa.width - width)));
  const y = Math.round(Math.max(wa.y, Math.min(area.y + (area.height - height) / 3, wa.y + wa.height - height)));

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: px(520),
    minHeight: px(360),
    frame: false,
    show: false,
    parent: owner ?? undefined,
    modal: !!owner,
    alwaysOnTop: !owner,
    skipTaskbar: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: req.title,
    backgroundColor: getSettings().theme === 'dark' ? '#1c1c1e' : '#f5f5f7',
    webPreferences: appWebPreferences(),
  });
  registerShellSurface(win);
  const id = win.webContents.id;
  return new Promise((resolve) => {
    let done = false;
    const finish = (paths: string[] | null) => {
      if (done) return;
      done = true;
      pending.delete(id);
      resolve(paths);
      if (!win.isDestroyed()) win.close();
    };
    pending.set(id, { req, resolve: finish });
    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });
    win.on('closed', () => finish(null));
    loadPage(win, 'filepicker');
  });
}

export function startFilePicker(): void {
  handle('picker:request', (e) => pending.get(e.sender.id)?.req ?? null);
  on('picker:answer', (e, answer) => {
    const p = pending.get(e.sender.id);
    if (!p) return;
    if (answer === null) return p.resolve(null);
    const paths = validate(p.req, answer);
    if (paths) p.resolve(paths);
  });
  // the dialog's own header moves it (frameless window), following the pointer
  const drags = new Map<number, { px: number; py: number; x: number; y: number }>();
  on('picker:drag', (e, phase) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || !pending.has(e.sender.id)) return;
    const c = screen.getCursorScreenPoint();
    if (phase === 'start') {
      const [x, y] = win.getPosition();
      drags.set(e.sender.id, { px: c.x, py: c.y, x: x!, y: y! });
    } else if (phase === 'move') {
      const d = drags.get(e.sender.id);
      if (d) win.setPosition(d.x + c.x - d.px, d.y + c.y - d.py);
    } else drags.delete(e.sender.id);
  });
}

/** The user's Pictures folder, else home (where image dialogs start). */
export function picturesDir(home: string): string {
  const p = path.join(home, 'Pictures');
  return existsSync(p) ? p : home;
}
