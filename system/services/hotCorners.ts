import { screen } from 'electron';
import type { HotCornerAction } from '../../shared/settingsSchema';
import { run } from '../env';
import { toggleLauncher } from '../surfaces/launcher';
import { lockScreen } from '../surfaces/lock';
import { togglePopup } from '../surfaces/popups';
import { getX11 } from '../x11client';
import { getSettings, onSettingsChange } from './settings';
import { toggleShowDesktop } from './windows';

/**
 * Hot corners (Settings → System → Multitasking): push the pointer into a screen corner and
 * rest there a moment to open the launcher, show the desktop, lock, open Control Centre or
 * turn the screen off. Pointer movement comes from XInput2 raw motion, and only while at least
 * one corner has an action (nothing listens otherwise).
 */

/** How close to the corner (screen pixels) and how long to rest there. */
const REACH = 3;
const DWELL_MS = 180;

type Corner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

function cornerAt(): Corner | null {
  const p = screen.getCursorScreenPoint();
  const b = screen.getDisplayNearestPoint(p).bounds;
  const left = p.x <= b.x + REACH;
  const right = p.x >= b.x + b.width - 1 - REACH;
  const top = p.y <= b.y + REACH;
  const bottom = p.y >= b.y + b.height - 1 - REACH;
  if (top && left) return 'topLeft';
  if (top && right) return 'topRight';
  if (bottom && left) return 'bottomLeft';
  if (bottom && right) return 'bottomRight';
  return null;
}

function act(a: HotCornerAction): void {
  if (a === 'launcher') toggleLauncher();
  else if (a === 'desktop') void toggleShowDesktop();
  else if (a === 'lock') lockScreen();
  else if (a === 'controlcentre') togglePopup('controlcentre');
  else if (a === 'screenoff') void run('xset', ['dpms', 'force', 'off'], 2000);
}

export function startHotCorners(): void {
  let stop: (() => void) | null = null;
  let dwell: NodeJS.Timeout | null = null;
  /** The corner that already fired: it fires again only after the pointer left it. */
  let fired: Corner | null = null;

  const onMove = () => {
    const c = cornerAt();
    if (c !== fired) fired = null;
    if (!c || fired || dwell) return;
    dwell = setTimeout(() => {
      dwell = null;
      const now = cornerAt();
      const action = now ? getSettings().multitasking.corners[now] : 'none';
      if (now && action !== 'none') {
        fired = now;
        act(action);
      }
    }, DWELL_MS);
  };

  const sync = () => {
    const corners = getSettings().multitasking.corners;
    const any = Object.values(corners).some((a) => a !== 'none');
    if (any && !stop) {
      let active = true;
      stop = () => {
        active = false;
      };
      void getX11().then((x) => {
        if (!x || !active) return;
        const off = x.onPointerMotion(onMove);
        stop = () => {
          active = false;
          off();
        };
      });
    } else if (!any && stop) {
      stop();
      stop = null;
    }
  };
  sync();
  onSettingsChange((s, prev) => {
    if (JSON.stringify(s.multitasking.corners) !== JSON.stringify(prev.multitasking.corners)) sync();
  });
}
