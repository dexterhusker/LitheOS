/**
 * Which windows of other apps get LitheOS's frame even though they asked for none
 * (_MOTIF_WM_HINTS "no decorations"). Only a normal, resizable app window that draws no
 * frame of its own: forcing one on a window that does would give it two headers, and menus,
 * tooltips, dialogs, splash screens and full-screen windows must stay bare.
 */

/** _MOTIF_WM_HINTS: flags, functions, decorations, input mode, status. */
const HINT_DECORATIONS = 1 << 1;
const DECOR_ALL = 1;

export interface WindowFacts {
  motif: number[];
  /** _NET_WM_WINDOW_TYPE's first entry as a name, or null when the window sets none. */
  type: string | null;
  /** WM_TRANSIENT_FOR is set: it belongs to another window (a dialog, a popup). */
  transient: boolean;
  /** _GTK_FRAME_EXTENTS is set: the app draws its own header and shadow. */
  ownFrame: boolean;
  fullscreen: boolean;
  skipTaskbar: boolean;
  /** WM_NORMAL_HINTS allows one size only (splash screens). */
  fixedSize: boolean;
  /** As large as the screen (borderless full-screen games and players). */
  coversScreen: boolean;
  /** A window of LitheOS itself. */
  ours: boolean;
}

export const asksForNoFrame = (motif: number[]): boolean => motif.length >= 3 && (motif[0]! & HINT_DECORATIONS) !== 0 && motif[2] === 0;

export function mustFrame(w: WindowFacts): boolean {
  if (!asksForNoFrame(w.motif) || w.ours) return false;
  if (w.type !== null && w.type !== '_NET_WM_WINDOW_TYPE_NORMAL') return false;
  return !w.transient && !w.ownFrame && !w.fullscreen && !w.skipTaskbar && !w.fixedSize && !w.coversScreen;
}

/** The same hints, asking for the window manager's decorations. */
export function framedHints(motif: number[]): number[] {
  const out = [0, 0, 0, 0, 0].map((_, i) => motif[i] ?? 0);
  out[0] = (out[0]! | HINT_DECORATIONS) >>> 0;
  out[2] = DECOR_ALL;
  return out;
}

/** WM_NORMAL_HINTS (ICCCM): flags, 4 unused, min w/h (5, 6), max w/h (7, 8). */
export function isFixedSize(hints: number[]): boolean {
  const min = 1 << 4;
  const max = 1 << 5;
  if (hints.length < 9 || (hints[0]! & (min | max)) !== (min | max)) return false;
  return hints[5]! > 0 && hints[5] === hints[7] && hints[6] === hints[8];
}
