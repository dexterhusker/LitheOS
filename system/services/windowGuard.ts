import type { Rect } from '../../shared/ipc';
import { showSnap } from '../surfaces/snap';
import { call, CONFIGURE_NOTIFY, EV, getX11, PROPERTY_NOTIFY, type X11 } from '../x11client';
import { getSettings } from './settings';
import { isLitheAppWindow, isShellWindow } from './windows';

/**
 * Window guard, for the top edge only (left, right, bottom and other monitors are untouched):
 *  - a window pushed against the top bar (pointer in the bar when released) fills the screen
 *    between top bar and dock, like dragging a window to the top edge on macOS;
 *  - a window whose title bar ended up under the top bar (and so can't be grabbed again) is
 *    moved back to just below it.
 * Full screen (the app's own button) is different: it covers everything and is left alone.
 *
 * Event-driven (no polling while nothing moves): we listen to ConfigureNotify on the root
 * window, which the X server sends whenever openbox moves a window frame. The only timer runs
 * while a frame is above the limit and the mouse button is still down, to catch the release.
 */

const BUTTON_MASK = 0x100 | 0x200 | 0x400; // mouse buttons 1-3 held
const NORTH_WEST_GRAVITY = 1;
/** Pointer this close to the left/right screen edge: the window takes half the screen. */
const EDGE = 6;
/** ...and this close to the top or bottom too: a quarter. */
const CORNER = 90;

type Zone = 'fill' | 'left' | 'right' | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | null;

export function startWindowGuard(): void {
  void getX11().then((x) => {
    if (x) void run(x).catch((e) => console.error('[windowGuard] stopped:', e));
  });
}

async function run(x: X11): Promise<void> {
  const { X, root } = x;
  const atom = x.atom;
  const A = {
    workarea: await atom('_NET_WORKAREA'),
    clientList: await atom('_NET_CLIENT_LIST'),
    wmType: await atom('_NET_WM_WINDOW_TYPE'),
    typeDock: await atom('_NET_WM_WINDOW_TYPE_DOCK'),
    typeDesktop: await atom('_NET_WM_WINDOW_TYPE_DESKTOP'),
    wmState: await atom('_NET_WM_STATE'),
    fullscreen: await atom('_NET_WM_STATE_FULLSCREEN'),
    skipTaskbar: await atom('_NET_WM_STATE_SKIP_TASKBAR'),
    moveResize: await atom('_NET_MOVERESIZE_WINDOW'),
    wmMoveResize: await atom('_NET_WM_MOVERESIZE'),
    frameExtents: await atom('_NET_FRAME_EXTENTS'),
    maxVert: await atom('_NET_WM_STATE_MAXIMIZED_VERT'),
    maxHorz: await atom('_NET_WM_STATE_MAXIMIZED_HORZ'),
  };
  const prop = (wid: number, name: number) => x.getWords(wid, name);

  let topLimit = 0;
  let workWidth = 0;
  let work: Rect = { x: 0, y: 0, width: 0, height: 0 };
  let screenWidth = 0;
  const readWorkarea = async () => {
    const wa = await prop(root, A.workarea);
    topLimit = wa[1] ?? 0; // x, y, width, height of desktop 0
    workWidth = wa[2] ?? 0;
    work = { x: wa[0] ?? 0, y: wa[1] ?? 0, width: wa[2] ?? 0, height: wa[3] ?? 0 };
    screenWidth = (await call<{ width: number }>((cb) => X.GetGeometry(root, cb))).width;
  };
  await readWorkarea();

  x.selectRoot(EV.SUBSTRUCTURE_NOTIFY | EV.PROPERTY_CHANGE);

  /** The managed client window inside an openbox frame (frames are children of the root). */
  const clientOf = async (frame: number): Promise<number | null> => {
    const clients = new Set(await prop(root, A.clientList));
    if (clients.has(frame)) return frame;
    const queue = [frame];
    for (let depth = 0; depth < 3 && queue.length; depth += 1) {
      const next: number[] = [];
      for (const w of queue) {
        const tree = await new Promise<{ children: number[] }>((resolve, reject) =>
          X.QueryTree(w, (err, t) => (err ? reject(err) : resolve(t)))
        );
        for (const c of tree.children) {
          if (clients.has(c)) return c;
          next.push(c);
        }
      }
      queue.splice(0, queue.length, ...next);
    }
    return null;
  };

  // Last known geometry of every frame (frames are the root's children that openbox moves).
  const frameY = new Map<number, { x: number; y: number; width: number; height: number }>();
  const watching = new Set<number>();

  /** The client window of a frame, if it is an ordinary app window (not shell, not full screen). */
  const appClientOf = async (frame: number): Promise<number | null> => {
    const client = await clientOf(frame);
    if (!client || isShellWindow(client)) return null;
    const types = await prop(client, A.wmType);
    if (types.includes(A.typeDock) || types.includes(A.typeDesktop)) return null; // shell surfaces
    const state = await prop(client, A.wmState);
    if (state.includes(A.fullscreen)) return null; // meant to be at 0
    if (state.includes(A.skipTaskbar)) return null; // our launcher, popups and menus
    return client;
  };

  const sendToRoot = (client: number, messageType: number, data: number[]) => x.sendToRoot(client, messageType, data);

  /** Moves the frame back to just below the top bar. */
  const snapBelowBar = async (frame: number) => {
    const pos = frameY.get(frame);
    if (!pos || pos.y >= topLimit) return;
    const client = await appClientOf(frame);
    if (!client) return;
    // _NET_MOVERESIZE_WINDOW with north-west gravity: x/y are the frame's top-left corner.
    // flags: gravity | x and y present | source = pager/system (2).
    const flags = NORTH_WEST_GRAVITY | (1 << 8) | (1 << 9) | (2 << 12);
    sendToRoot(client, A.moveResize, [flags, pos.x, topLimit, 0, 0]);
  };

  /** Where a window dropped with the pointer at (px, py) goes (Settings → Multitasking). */
  const zoneAt = (px: number, py: number): Zone => {
    const m = getSettings().multitasking;
    if (py < topLimit) return m.fillOnTop ? 'fill' : null;
    if (!m.edgeTiling || !screenWidth) return null;
    const side = px <= EDGE ? 'left' : px >= screenWidth - 1 - EDGE ? 'right' : null;
    if (!side) return null;
    if (py < work.y + CORNER) return `top-${side}`;
    if (py > work.y + work.height - CORNER) return `bottom-${side}`;
    return side;
  };

  /** The frame's place for a zone, inside the work area. */
  const zoneRect = (z: Exclude<Zone, null>): Rect => {
    const { x: wx, y: wy, width: ww, height: wh } = work;
    const half = Math.round(ww / 2);
    const halfH = Math.round(wh / 2);
    switch (z) {
      case 'fill':
        return work;
      case 'left':
        return { x: wx, y: wy, width: half, height: wh };
      case 'right':
        return { x: wx + half, y: wy, width: ww - half, height: wh };
      case 'top-left':
        return { x: wx, y: wy, width: half, height: halfH };
      case 'top-right':
        return { x: wx + half, y: wy, width: ww - half, height: halfH };
      case 'bottom-left':
        return { x: wx, y: wy + halfH, width: half, height: wh - halfH };
      case 'bottom-right':
        return { x: wx + half, y: wy + halfH, width: ww - half, height: wh - halfH };
    }
  };

  /** Puts the window's frame on r (half or quarter of the screen). */
  const tile = async (frame: number, r: Rect) => {
    const client = await appClientOf(frame);
    if (!client) return;
    const [l = 0, rr = 0, t = 0, b = 0] = await prop(client, A.frameExtents);
    // not "filling the screen" any more, or openbox keeps it full size
    sendToRoot(client, A.wmState, [0, A.maxVert, A.maxHorz, 2, 0]);
    // x/y: the frame's corner (north-west gravity); width/height: the client's
    const flags = NORTH_WEST_GRAVITY | (1 << 8) | (1 << 9) | (1 << 10) | (1 << 11) | (2 << 12);
    sendToRoot(client, A.moveResize, [flags, r.x, r.y, Math.max(100, r.width - l - rr), Math.max(80, r.height - t - b)]);
  };

  /** Fills the space between the top bar and the dock (macOS: drag to the top edge). */
  const fillScreen = async (frame: number) => {
    const client = await appClientOf(frame);
    if (!client) return;
    // _NET_WM_STATE: action 1 = add, both maximised states, source = pager/system (2).
    sendToRoot(client, A.wmState, [1, A.maxVert, A.maxHorz, 2, 0]);
  };

  /**
   * Follows a window the user is dragging near the top. When the mouse is released:
   *  - pointer inside the top bar  -> the window fills the screen (between top bar and dock);
   *  - title bar under the top bar -> the window is moved back below it.
   */
  const watch = (frame: number, movedAlready: boolean) => {
    if (watching.has(frame)) return;
    watching.add(frame);
    let dragged = false;
    let last = { x: 0, y: Number.POSITIVE_INFINITY };
    const startSize = frameY.get(frame);
    // A drag is an app window that actually moves while a button is held. X also reports
    // windows that are only restacked (a filled window, while a top bar button is clicked)
    // and our own popups opening under the bar: neither may show a preview or snap.
    let moved = movedAlready;
    let isApp = false;
    void appClientOf(frame)
      .then((c) => (isApp = c !== null))
      .catch(() => undefined);
    const hasMoved = () => {
      const now = frameY.get(frame);
      if (startSize && now && (now.x !== startSize.x || now.y !== startSize.y)) moved = true;
      return moved;
    };
    /** A resize (its size changed) never snaps to an edge. */
    const resized = () => {
      const now = frameY.get(frame);
      return !!startSize && !!now && (now.width !== startSize.width || now.height !== startSize.height);
    };
    // Several frames can be watched at once (our own windows move too, the preview among
    // them): only the watch of the dragged app window may touch the preview.
    let previewing = false;
    const tick = () => {
      X.QueryPointer(root, (err, p) => {
        if (!err && p.keyMask & BUTTON_MASK) {
          dragged = true;
          last = { x: p.rootX, y: p.rootY };
          if (getSettings().multitasking.snapPreview && isApp && hasMoved()) {
            const z = resized() ? null : zoneAt(p.rootX, p.rootY);
            showSnap(z ? zoneRect(z) : null);
            previewing = true;
          }
          setTimeout(tick, 40);
          return;
        }
        watching.delete(frame);
        if (previewing) showSnap(null);
        const z = dragged && hasMoved() && !resized() ? zoneAt(last.x, last.y) : null;
        const action = z === 'fill' ? fillScreen(frame) : z ? tile(frame, zoneRect(z)) : snapBelowBar(frame);
        void action.catch(() => undefined); // the window may be gone already
      });
    };
    tick();
  };

  /**
   * Dragging the title bar of a screen-filling window: openbox (rc.xml) un-maximises it and
   * starts moving it, but from where the window was *before* it filled the screen, far from
   * the pointer. Like macOS, put the smaller window back under the pointer (same spot of the
   * title bar under the cursor) and restart the move from there.
   */
  let draggingOut = false;
  const dragOut = (frame: number, before: { x: number; width: number }, after: { width: number }) => {
    draggingOut = true;
    X.QueryPointer(root, (err, p) => {
      if (err || !(p.keyMask & BUTTON_MASK)) {
        draggingOut = false;
        return;
      }
      void (async () => {
        try {
          const client = await appClientOf(frame);
          // LitheOS's own apps do their drag-out themselves (system/apps/appWindow.ts)
          if (!client || isLitheAppWindow(client)) return;
          const ratio = Math.min(1, Math.max(0, (p.rootX - before.x) / Math.max(1, before.width)));
          const nx = Math.round(p.rootX - ratio * after.width);
          // Pointer in the middle of the title bar (its height = the frame's top extent).
          const extents = await prop(client, A.frameExtents); // left, right, top, bottom
          const titleHalf = Math.floor((extents[2] ?? 20) / 2);
          const ny = Math.max(topLimit, p.rootY - titleHalf);
          const MOVE = 8;
          const CANCEL = 11;
          // stop openbox's move, place the window under the pointer, start a new move there
          sendToRoot(client, A.wmMoveResize, [p.rootX, p.rootY, CANCEL, 1, 2]);
          const flags = NORTH_WEST_GRAVITY | (1 << 8) | (1 << 9) | (2 << 12);
          sendToRoot(client, A.moveResize, [flags, nx, ny, 0, 0]);
          // openbox measures the new move from the client area, not the frame, so the start
          // point is given one title-bar height higher (found by testing; without it the
          // window jumps up by that much on the first mouse movement).
          sendToRoot(client, A.wmMoveResize, [p.rootX, p.rootY - (extents[2] ?? 0), MOVE, 1, 2]);
        } finally {
          setTimeout(() => {
            draggingOut = false;
          }, 150);
        }
      })();
    });
  };

  x.onEvent((ev) => {
    if (ev.type === CONFIGURE_NOTIFY && ev.wid1 !== undefined) {
      // On a root SubstructureNotify, `wid` is the root and `wid1` the moved frame.
      const frame = ev.wid1;
      const before = frameY.get(frame);
      const now = { x: ev.x ?? 0, y: ev.y ?? 0, width: ev.width ?? 0, height: ev.height ?? 0 };
      frameY.set(frame, now);
      // Was filling the screen width at the top, and just got smaller: dragged out of "fill".
      if (
        !draggingOut &&
        before &&
        workWidth > 0 &&
        before.y === topLimit &&
        before.width >= workWidth &&
        now.width < before.width
      ) {
        dragOut(frame, before, now);
        return;
      }
      // At or above the top bar's edge (openbox's edge resistance often stops a dragged window
      // exactly at the edge, so <= catches "pushed against the top bar" too), or anywhere
      // while edge tiling is on: follow the drag until the mouse button is released.
      const movedNow = !!before && (before.x !== now.x || before.y !== now.y);
      if ((ev.y ?? 0) <= topLimit || getSettings().multitasking.edgeTiling) watch(frame, movedNow);
    } else if (ev.type === PROPERTY_NOTIFY && ev.wid === root && ev.atom === A.workarea) {
      void readWorkarea().catch(() => undefined);
    }
  });
}
