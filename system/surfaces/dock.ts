import { BrowserWindow, screen } from 'electron';
import type { DockPosition, Rect } from '../../shared/ipc';
import { surfaceBackground } from '../compositor';
import { clamp, isBool, isNum, isRect, isStr, on, topic } from '../hub';
import { appWebPreferences, loadPage } from '../pages';
import { onScaleChange, px } from '../scale';
import { getSettings, onSettingsChange, updateSettings } from '../services/settings';
import { registerShellSurface } from '../services/windows';
import { getX11 } from '../x11client';
import { setStrut } from '../x11';
import { hidePreviews, onPreviewsHover, showPreviews } from './previews';
import { hideTip } from './tip';
import { onContentSize } from './common';
import { topbarHeight } from './topbar';
import { appWindowRects, onWindowLayoutChange, overlaps } from '../services/windowLayout';

/** Space between the dock and its screen edge. */
const GAP = 8;
/** Thickness of the strip an auto-hidden dock leaves along its edge (pointer there = show). */
const REVEAL_STRIP = 2;
const HIDE_DELAY_MS = 600;
/** Length of the slide in/out (the page's transition, shell/dock/Dock.tsx). */
const SLIDE_MS = 220;
/** The pointer must rest this long where the hidden dock sits before it slides in. */
const REVEAL_DWELL_MS = 120;

const hiddenTopic = topic<boolean>('dock:hidden', false);

/**
 * The dock: an X11 *dock* window, exactly as big as the dock, centred along the bottom edge or
 * down the left/right edge (Settings → Personalisation). openbox never moves dock windows and
 * keeps them above apps; the strut keeps maximised windows clear of it.
 *
 * Hovering never resizes the window (that made the dock jump under the pointer): icons
 * magnify inside the dock; names (tooltips) and window previews are their own windows. The
 * window only grows while an icon bounces (the page adds room above it).
 *
 * Auto-hide: the dock slides out, then the window shrinks to a thin strip along the whole
 * edge. It comes back when the pointer touches that strip, or rests where the dock would be:
 * that is watched with XInput2 pointer-motion events (only while hidden), so nothing
 * invisible covers the apps there.
 */
export function createDock(): BrowserWindow {
  let size = { width: 200, height: 64 };
  let restSize = 64;
  let hover = false;
  let previewHover = false;
  /** Smart hide: an app window covers the place where the dock sits. */
  let covered = false;
  /** Shown to the page (slid out) / the window is the reveal strip. */
  let hidden = getSettings().dock.autoHide;
  let collapsed = hidden;
  let hideTimer: NodeJS.Timeout | null = null;
  let slideTimer: NodeJS.Timeout | null = null;
  let lastStrut = '';

  const win = new BrowserWindow({
    type: 'dock',
    ...bounds(size, collapsed),
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    ...surfaceBackground(getSettings().theme === 'dark' ? '#2c2c2e' : '#ffffff'),
    webPreferences: appWebPreferences(),
  });
  win.setTitle('Lithe Dock');
  registerShellSurface(win);

  const strut = () => {
    const s = screen.getPrimaryDisplay().bounds;
    const { position } = getSettings().dock;
    const reserve = hides() ? 0 : restSize + px(GAP);
    const key = `${position}:${reserve}:${s.width}x${s.height}`;
    if (key === lastStrut) return;
    lastStrut = key;
    void setStrut(win, { [position]: reserve }, s.width, s.height);
  };

  const place = () => {
    if (win.isDestroyed()) return;
    win.setBounds(bounds(size, collapsed));
    strut();
  };

  const clearTimers = () => {
    if (hideTimer) clearTimeout(hideTimer);
    if (slideTimer) clearTimeout(slideTimer);
    hideTimer = slideTimer = null;
  };

  // ------------------------------------------------------------ revealing a hidden dock

  let stopWatching: (() => void) | null = null;
  let dwell: NodeJS.Timeout | null = null;
  const pointerWhereDockIs = () => {
    const p = screen.getCursorScreenPoint();
    const r = bounds(size, false);
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
  };
  const watchPointer = (on: boolean) => {
    if (!on) {
      stopWatching?.();
      stopWatching = null;
      if (dwell) clearTimeout(dwell);
      dwell = null;
      return;
    }
    if (stopWatching) return;
    let active = true;
    stopWatching = () => {
      active = false;
    };
    void getX11().then((x) => {
      if (!x || !active) return;
      const off = x.onPointerMotion(() => {
        if (dwell || !pointerWhereDockIs()) return;
        dwell = setTimeout(() => {
          dwell = null;
          if (hidden && pointerWhereDockIs()) show();
        }, REVEAL_DWELL_MS);
      });
      stopWatching = () => {
        active = false;
        off();
      };
    });
  };

  const show = () => {
    clearTimers();
    watchPointer(false);
    if (!hidden) return;
    // the window first, then the page slides the dock in
    collapsed = false;
    place();
    hidden = false;
    hiddenTopic.set(false);
  };

  const hide = () => {
    clearTimers();
    if (hidden) return;
    hidden = true;
    hiddenTopic.set(true);
    hideTip(win.webContents);
    hidePreviews(true);
    // the page slides the dock out, then the window becomes the strip
    slideTimer = setTimeout(() => {
      slideTimer = null;
      collapsed = true;
      place();
      watchPointer(true);
    }, SLIDE_MS);
  };

  const update = () => {
    const d = getSettings().dock;
    // auto-hide: always out of the way; smart hide: only while a window would cover it
    const wantHidden = d.autoHide || (d.smartHide && covered);
    if (!wantHidden || hover || previewHover) show();
    else if (!hidden && !hideTimer) {
      hideTimer = setTimeout(() => {
        hideTimer = null;
        hide();
      }, HIDE_DELAY_MS);
    }
  };

  win.once('ready-to-show', () => {
    win.showInactive(); // never steal focus from apps
    win.setVisibleOnAllWorkspaces(true);
    hiddenTopic.set(hidden);
    place();
    if (collapsed) watchPointer(true);
  });
  screen.on('display-metrics-changed', place);
  // a new UI scale: the page reports its new size; the strut and gap change too
  onScaleChange(() => {
    lastStrut = '';
    hideTip(win.webContents);
    hidePreviews(true);
    place();
  });

  onContentSize(win, (s) => {
    const max = screen.getPrimaryDisplay().bounds;
    const next = { width: clamp(s.width, 24, max.width - 2 * px(GAP)), height: clamp(s.height, 24, max.height - 2 * px(GAP)) };
    if (next.width === size.width && next.height === size.height) return;
    size = next;
    place();
  });

  // ------------------------------------------------------------ page messages

  on('dock:setRestSize', (e, h) => {
    if (e.sender !== win.webContents || !isNum(h)) return;
    const next = clamp(Math.ceil(h), 24, 400);
    if (next === restSize) return;
    restSize = next;
    place();
  });
  on('dock:setHover', (e, v) => {
    if (e.sender !== win.webContents || !isBool(v)) return;
    hover = v;
    if (!v) hidePreviews();
    update();
  });
  on('dock:preview', (e, key, rect) => {
    if (e.sender !== win.webContents) return;
    if (!isStr(key, 512) || !isRect(rect) || hidden) {
      hidePreviews();
      return;
    }
    const b = win.getContentBounds();
    const r: Rect = { x: b.x + rect.x, y: b.y + rect.y, width: rect.width, height: rect.height };
    if (showPreviews(key, r, getSettings().dock.position)) hideTip(win.webContents);
  });
  onPreviewsHover((v) => {
    previewHover = v;
    update();
  });
  on('dock:pin', (_e, id) => {
    if (!isStr(id, 512)) return;
    const pinned = getSettings().dock.pinned;
    if (!pinned.includes(id)) updateSettings({ dock: { pinned: [...pinned, id] } });
  });
  on('dock:unpin', (_e, id) => {
    if (!isStr(id, 512)) return;
    updateSettings({ dock: { pinned: getSettings().dock.pinned.filter((p) => p !== id) } });
  });
  // smart hide: watch where the windows are
  const checkCovered = async () => {
    if (win.isDestroyed()) return;
    const d = getSettings().dock;
    if (!d.smartHide || d.autoHide) {
      covered = false;
      return;
    }
    const rest = bounds(size, false);
    const rects = await appWindowRects();
    const next = rects.some((w) => overlaps(w.rect, rest));
    if (next !== covered) {
      covered = next;
      update();
    }
  };
  onWindowLayoutChange(() => void checkCovered());
  void checkCovered();

  onSettingsChange((s, prev) => {
    if (s.dock.smartHide !== prev.dock.smartHide) {
      lastStrut = '';
      void checkCovered().then(() => {
        place();
        update();
      });
    }
    if (s.dock.autoHide !== prev.dock.autoHide || s.dock.position !== prev.dock.position) {
      hideTip(win.webContents);
      hidePreviews(true);
      if (s.dock.position !== prev.dock.position) {
        // the old edge's reservation goes away with the new strut (all four sides are set)
        const scr = screen.getPrimaryDisplay().bounds;
        void setStrut(win, {}, scr.width, scr.height);
        lastStrut = '';
      }
      if (!hides()) watchPointer(false);
      place();
      update();
    }
  });

  win.once('closed', () => {
    clearTimers();
    watchPointer(false);
  });

  loadPage(win, 'dock');
  return win;
}

/** The dock can slide away (auto-hide or smart hide): it then reserves no screen space. */
const hides = () => getSettings().dock.autoHide || getSettings().dock.smartHide;

function bounds(size: { width: number; height: number }, collapsed: boolean) {
  const s = screen.getPrimaryDisplay().bounds;
  const position: DockPosition = getSettings().dock.position;
  // An auto-hiding dock reaches the screen edge (the page adds the gap as padding): a pointer
  // resting on the edge is then inside it and keeps it shown.
  const gap = hides() ? 0 : px(GAP);
  if (position === 'bottom') {
    if (collapsed) return { x: s.x, y: s.y + s.height - REVEAL_STRIP, width: s.width, height: REVEAL_STRIP };
    return { x: Math.round(s.x + (s.width - size.width) / 2), y: s.y + s.height - size.height - gap, width: size.width, height: size.height };
  }
  // left/right: centred in the space below the top bar; the reveal strip runs along that space
  const below = s.y + topbarHeight();
  if (collapsed) {
    const x = position === 'left' ? s.x : s.x + s.width - REVEAL_STRIP;
    return { x, y: below, width: REVEAL_STRIP, height: s.height - topbarHeight() };
  }
  const y = Math.round(below + (s.height - topbarHeight() - size.height) / 2);
  const x = position === 'left' ? s.x + gap : s.x + s.width - size.width - gap;
  return { x, y: Math.max(below, y), width: size.width, height: size.height };
}
