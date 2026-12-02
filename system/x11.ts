import { screen, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';

/** Small X11 helpers (via the standard x11-utils tools) for things Electron has no API for. */

export const isX11Session = (): boolean => process.platform === 'linux' && !!process.env.DISPLAY;

export function xidOf(win: BrowserWindow): string {
  const buf = win.getNativeWindowHandle();
  return `0x${(buf.length >= 4 ? buf.readUInt32LE(0) : 0).toString(16)}`;
}

function run(cmd: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 3000 }, (err) => resolve(!err)));
}

export interface Strut {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/**
 * Reserves screen edges for a shell surface (_NET_WM_STRUT_PARTIAL): openbox keeps maximised
 * windows out of that strip. Coordinates span the whole screen width/height.
 */
export function setStrut(win: BrowserWindow, s: Strut, screenW: number, screenH: number): Promise<boolean> {
  if (!isX11Session()) return Promise.resolve(false);
  // Electron sizes are in scaled units (Settings → Display → scale); X11 wants pixels.
  const k = screen.getPrimaryDisplay().scaleFactor || 1;
  const px = (v: number | undefined) => Math.round((v ?? 0) * k);
  const l = px(s.left);
  const r = px(s.right);
  const t = px(s.top);
  const b = px(s.bottom);
  screenW = px(screenW);
  screenH = px(screenH);
  // left, right, top, bottom, then the start/end of each strip along its edge.
  const value = [
    l, r, t, b,
    0, l ? screenH - 1 : 0,
    0, r ? screenH - 1 : 0,
    0, t ? screenW - 1 : 0,
    0, b ? screenW - 1 : 0,
  ].join(',');
  return run('xprop', [
    '-id', xidOf(win),
    '-f', '_NET_WM_STRUT_PARTIAL', '32c', '-set', '_NET_WM_STRUT_PARTIAL', value,
  ]);
}