import { app, BrowserWindow } from 'electron';
import type { Settings } from '../shared/settingsSchema';
import { getSettings, onSettingsChange } from './services/settings';

/**
 * The UI scale (Settings → Display → Scale), applied live: every LitheOS page is zoomed by it
 * (Chromium page zoom, so text stays sharp), and the system sizes windows in screen pixels.
 * Pages measure themselves in their own (zoomed) units; preload.ts multiplies everything a
 * page sends (sizes, anchors) by its zoom, so system code only ever sees screen pixels.
 * Constants for screen sizes in system code go through px().
 *
 * (Before: Chromium's --force-device-scale-factor, which needs a restart of LitheOS.)
 */

let scale = 1;
const listeners = new Set<(next: number, prev: number) => void>();

const valid = (s: unknown): number => (typeof s === 'number' && s >= 0.75 && s <= 4 ? s : 1);

/**
 * The scale in use: Display → Scale, times the text size (Personalisation → Fonts) and
 * Accessibility → Large text. Our pages are zoomed as a whole (their sizes are in px), so a
 * bigger text size makes controls a little bigger too.
 */
export function effectiveScale(s: Settings): number {
  const text = s.appearance.fontScale * (s.accessibility.largeText ? 1.25 : 1);
  return valid(Number((s.display.scale * text).toFixed(3)));
}

export const uiScale = (): number => scale;

/** A size in LitheOS units (CSS px at 100%) to screen pixels. */
export const px = (n: number): number => Math.round(n * scale);

export function onScaleChange(fn: (next: number, prev: number) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function applyZoom(win: BrowserWindow): void {
  const wc = win.webContents;
  if (wc.isDestroyed()) return;
  if (Math.abs(wc.getZoomFactor() - scale) > 0.001) wc.setZoomFactor(scale);
}

export function startScale(): void {
  scale = effectiveScale(getSettings());
  // every window: zoomed when its page loads, and kept there (Ctrl+wheel zooms otherwise)
  app.on('browser-window-created', (_e, win) => {
    const apply = () => applyZoom(win);
    win.webContents.on('did-finish-load', apply);
    win.webContents.on('zoom-changed', () => setTimeout(apply, 0));
  });
  onSettingsChange((s, prev) => {
    const next = effectiveScale(s);
    if (next === effectiveScale(prev) || next === scale) return;
    const old = scale;
    scale = next;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) applyZoom(win);
    }
    for (const fn of listeners) fn(next, old);
  });
}
