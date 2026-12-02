import type { Rect } from '../../shared/ipc';
import { debounce } from '../env';
import { call, CONFIGURE_NOTIFY, EV, getX11, PROPERTY_NOTIFY, type X11 } from '../x11client';

/**
 * Where the apps' windows are on screen (their frames, title bar included), for the dock's
 * "hide when a window covers it" and the window switcher. Event-driven: X tells us when a
 * frame moves, appears or disappears (SubstructureNotify on the root), and when the window
 * list or the active window changes.
 */

const MAP_NOTIFY = 19;
const UNMAP_NOTIFY = 18;

export interface AppWindowRect {
  id: number;
  rect: Rect;
  active: boolean;
}

type Atoms = Record<'clientList' | 'active' | 'wmType' | 'normal' | 'dialog' | 'wmState' | 'hidden' | 'skipTaskbar' | 'frameExtents', number>;
let ready: Promise<{ x: X11; A: Atoms } | null> | null = null;

function init() {
  ready ??= getX11().then(async (x) => {
    if (!x) return null;
    const a = (n: string) => x.atom(n);
    const A = {
      clientList: await a('_NET_CLIENT_LIST_STACKING'),
      active: await a('_NET_ACTIVE_WINDOW'),
      wmType: await a('_NET_WM_WINDOW_TYPE'),
      normal: await a('_NET_WM_WINDOW_TYPE_NORMAL'),
      dialog: await a('_NET_WM_WINDOW_TYPE_DIALOG'),
      wmState: await a('_NET_WM_STATE'),
      hidden: await a('_NET_WM_STATE_HIDDEN'),
      skipTaskbar: await a('_NET_WM_STATE_SKIP_TASKBAR'),
      frameExtents: await a('_NET_FRAME_EXTENTS'),
    };
    x.selectRoot(EV.SUBSTRUCTURE_NOTIFY | EV.PROPERTY_CHANGE);
    return { x, A };
  });
  return ready;
}

/** Visible app windows (not minimised, not shell surfaces), bottom to top. */
export async function appWindowRects(): Promise<AppWindowRect[]> {
  const r = await init();
  if (!r) return [];
  const { x, A } = r;
  const active = (await x.getWords(x.root, A.active))[0] ?? 0;
  const out: AppWindowRect[] = [];
  for (const id of await x.getWords(x.root, A.clientList)) {
    try {
      const types = await x.getWords(id, A.wmType);
      if (types.length && !types.includes(A.normal) && !types.includes(A.dialog)) continue;
      const state = await x.getWords(id, A.wmState);
      if (state.includes(A.hidden) || state.includes(A.skipTaskbar)) continue;
      const g = await call<{ width: number; height: number }>((cb) => x.X.GetGeometry(id, cb));
      const at = await call<{ destX: number; destY: number }>((cb) => x.X.TranslateCoordinates(id, x.root, 0, 0, cb));
      const [l = 0, rr = 0, t = 0, b = 0] = await x.getWords(id, A.frameExtents);
      out.push({ id, active: id === active, rect: { x: at.destX - l, y: at.destY - t, width: g.width + l + rr, height: g.height + t + b } });
    } catch {
      // closed meanwhile
    }
  }
  return out;
}

/** Calls `cb` (soon, once) after windows moved, appeared, disappeared or changed focus. */
export function onWindowLayoutChange(cb: () => void): () => void {
  let off: (() => void) | null = null;
  let stopped = false;
  const soon = debounce(cb, 120);
  void init().then((r) => {
    if (!r || stopped) return;
    off = r.x.onEvent((ev) => {
      if (ev.type === CONFIGURE_NOTIFY || ev.type === MAP_NOTIFY || ev.type === UNMAP_NOTIFY) soon();
      else if (ev.type === PROPERTY_NOTIFY && ev.wid === r.x.root && (ev.atom === r.A.clientList || ev.atom === r.A.active)) soon();
    });
  });
  return () => {
    stopped = true;
    off?.();
  };
}

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
