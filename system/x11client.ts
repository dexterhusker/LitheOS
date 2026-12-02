import x11 from 'x11';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { isX11Session } from './x11';

/**
 * One shared node-x11 connection for every service that talks to the X server (window guard,
 * windows list...): an atom cache, property helpers and EWMH client messages.
 * Services subscribe to events with onEvent(); the root window's event mask is the union of
 * what they ask for (an X client has a single mask per window).
 */

// X event masks and event codes (X11 protocol constants).
export const EV = {
  SUBSTRUCTURE_NOTIFY: 0x00080000,
  SUBSTRUCTURE_REDIRECT: 0x00100000,
  PROPERTY_CHANGE: 0x00400000,
  STRUCTURE_NOTIFY: 0x00020000,
} as const;
export const CONFIGURE_NOTIFY = 22;
export const PROPERTY_NOTIFY = 28;
export const DESTROY_NOTIFY = 17;
const ANY_PROPERTY_TYPE = 0;

// Minimal typing of the parts of node-x11 we use (it ships without types).
export interface XClient {
  ChangeWindowAttributes(wid: number, attrs: { eventMask: number }): void;
  InternAtom(onlyIfExists: boolean, name: string, cb: (err: unknown, atom: number) => void): void;
  GetProperty(
    del: number, wid: number, name: number, type: number, offset: number, length: number,
    cb: (err: unknown, prop: { data: Buffer; type: number; format: number }) => void
  ): void;
  /** mode 0 replaces the property. */
  ChangeProperty(mode: number, wid: number, name: number, type: number, format: number, data: Buffer): void;
  QueryTree(wid: number, cb: (err: unknown, tree: { parent: number; children: number[] }) => void): void;
  QueryPointer(
    wid: number,
    cb: (err: unknown, p: { keyMask: number; rootX: number; rootY: number }) => void
  ): void;
  SendEvent(dest: number, propagate: number, mask: number, event: object): void;
  GetGeometry(wid: number, cb: (err: unknown, g: { xPos: number; yPos: number; width: number; height: number }) => void): void;
  TranslateCoordinates(
    src: number,
    dst: number,
    x: number,
    y: number,
    cb: (err: unknown, r: { destX: number; destY: number; child: number }) => void
  ): void;
  require(ext: 'xinput', cb: (err: unknown, ext: XInputExt) => void): void;
  require(ext: 'xkb', cb: (err: unknown, ext: XkbExt) => void): void;
  require(ext: 'screen-saver', cb: (err: unknown, ext: ScreenSaverExt) => void): void;
  on(event: 'event', cb: (ev: XEvent) => void): void;
  on(event: 'error', cb: (err: unknown) => void): void;
}

/** The part of node-x11's XInput extension we use (XI2 raw pointer motion). */
interface XInputExt {
  AllMasterDevices: number;
  xi2: unknown;
  XISelectEvents(window: number, masks: { deviceId: number; mask: string[] }): void;
}

/** The part of node-x11's XKEYBOARD extension we use (the active layout = group). */
interface XkbExt {
  UseCoreKbd: number;
  EventType: { StateNotify: number };
  GetState(device: number, cb: (err: unknown, s: { group: number; lockedGroup: number }) => void): void;
  SelectEvents(device: number, affect: number, clear: number, selectAll: number, affectMap: number, map: number): void;
  LatchLockState(
    device: number, affectModLocks: number, modLocks: number, lockGroup: boolean, groupLock: number,
    affectModLatches: number, modLatches: number, latchGroup: boolean, groupLatch: number
  ): void;
}

/** MIT-SCREEN-SAVER: idle time, and events when the screen saver (blanking) starts/stops. */
interface ScreenSaverExt {
  eventMask: { Notify: number };
  QueryInfo(drawable: number, cb: (err: unknown, info: { idle: number; state: number }) => void): void;
  SelectInput(drawable: number, mask: number): void;
}

export interface XEvent {
  type: number;
  wid: number;
  wid1?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  atom?: number;
  /** XI2 events: e.g. 'XIRawMotion'. */
  name?: string;
}

export const call = <T>(fn: (cb: (err: unknown, v: T) => void) => void) =>
  new Promise<T>((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))));

export const words = (buf: Buffer | undefined): number[] => {
  const out: number[] = [];
  if (!buf) return out;
  for (let i = 0; i + 4 <= buf.length; i += 4) out.push(buf.readUInt32LE(i));
  return out;
};

export interface X11 {
  X: XClient;
  root: number;
  atom(name: string): Promise<number>;
  /** A property as 32-bit values (CARDINAL, WINDOW, ATOM lists). */
  getWords(wid: number, prop: number, maxWords?: number): Promise<number[]>;
  /** A property as raw bytes. */
  getBytes(wid: number, prop: number, maxWords?: number): Promise<Buffer>;
  /** Adds events to the root window's mask. */
  selectRoot(mask: number): void;
  /** Sets this connection's event mask on a (client) window. */
  select(wid: number, mask: number): void;
  /** An EWMH client message to the root window (how pagers/docks ask the window manager). */
  sendToRoot(wid: number, messageType: number, data: number[]): void;
  onEvent(cb: (ev: XEvent) => void): () => void;
  /**
   * Calls `cb` whenever the pointer moves anywhere on the screen (XI2 raw motion: no position,
   * read it with screen.getCursorScreenPoint()). Only selected while someone listens.
   */
  onPointerMotion(cb: () => void): () => void;
  /** The active keyboard layout (XKB group 0-3); null without XKB. */
  keyboardGroup(): Promise<number | null>;
  /** Switch to layout `group`. */
  setKeyboardGroup(group: number): void;
  /** Called when the active layout changes (any way: keys, setxkbmap, us). */
  onKeyboardGroup(cb: (group: number) => void): () => void;
  /** Milliseconds since the last input; null without the screen saver extension. */
  idleMs(): Promise<number | null>;
  /** Called when X's screen saver (blanking after xset s N) turns on or off. */
  onScreenSaver(cb: (on: boolean) => void): () => void;
}

let pending: Promise<X11 | null> | null = null;

/** The shared connection (null outside an X11 session or if the X server can't be reached). */
export function getX11(): Promise<X11 | null> {
  if (!pending) pending = connect();
  return pending;
}

function connect(): Promise<X11 | null> {
  if (!isX11Session()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onConnect = (err: unknown, display: { client: XClient; screen: Array<{ root: number }> }) => {
      if (err) {
        console.error('[x11] cannot connect to the X server:', err);
        resolve(null);
        return;
      }
      resolve(wrap(display.client, display.screen[0]!.root));
    };
    // Normally the X server has a socket file in /tmp/.X11-unix. Under WSLg that folder is
    // read-only, so a nested server (Xephyr) only listens on the *abstract* socket of the same
    // name, which node-x11 doesn't try on its own (it falls back to TCP, which is off).
    const num = /:(\d+)/.exec(process.env.DISPLAY ?? '')?.[1] ?? '0';
    const socketFile = `/tmp/.X11-unix/X${num}`;
    try {
      if (existsSync(socketFile)) {
        x11.createClient(onConnect);
      } else {
        const stream = net.createConnection(`\0${socketFile}`);
        x11.createClient({ stream, display: process.env.DISPLAY }, onConnect);
      }
    } catch (e) {
      console.error('[x11] cannot connect to the X server:', e);
      resolve(null);
    }
  });
}

function wrap(X: XClient, root: number): X11 {
  const atomCache = new Map<string, Promise<number>>();
  const listeners = new Set<(ev: XEvent) => void>();
  const motion = new Set<() => void>();
  let rootMask = 0;
  let xinput: Promise<XInputExt | null> | null = null;
  const selectMotion = (on: boolean) => {
    xinput ??= new Promise((resolve) =>
      X.require('xinput', (err, ext) => resolve(err || !ext?.xi2 ? null : ext))
    );
    void xinput.then((ext) => {
      if (!ext) return console.error('[x11] no XInput2: the auto-hidden dock only shows at the screen edge');
      ext.XISelectEvents(root, { deviceId: ext.AllMasterDevices, mask: on ? ['RawMotion'] : [] });
    });
  };

  X.on('event', (ev) => {
    if (ev.name === 'XIRawMotion') {
      for (const cb of motion) cb();
      return;
    }
    for (const cb of listeners) {
      try {
        cb(ev);
      } catch (e) {
        console.error('[x11] event handler failed:', e);
      }
    }
  });
  X.on('error', () => {
    // Requests on windows that closed in the meantime fail (BadWindow); nothing to do.
  });

  let xkb: Promise<XkbExt | null> | null = null;
  const groupListeners = new Set<(g: number) => void>();
  const useXkb = () =>
    (xkb ??= new Promise((resolve) =>
      X.require('xkb', (err, ext) => {
        if (err || !ext) return resolve(null);
        ext.SelectEvents(ext.UseCoreKbd, ext.EventType.StateNotify, 0, ext.EventType.StateNotify, 0, 0);
        resolve(ext);
      })
    ));
  let saver: Promise<ScreenSaverExt | null> | null = null;
  const saverListeners = new Set<(on: boolean) => void>();
  const useSaver = () =>
    (saver ??= new Promise((resolve) =>
      X.require('screen-saver', (err, ext) => {
        if (err || !ext) return resolve(null);
        ext.SelectInput(root, ext.eventMask.Notify);
        resolve(ext);
      })
    ));
  let lastGroup = -1;
  X.on('event', (ev) => {
    const e = ev as XEvent & { group?: number; state?: number };
    if (ev.name === 'XkbStateNotify' && typeof e.group === 'number' && e.group !== lastGroup) {
      lastGroup = e.group;
      for (const cb of groupListeners) cb(e.group);
    } else if (ev.name === 'ScreenSaverNotify' && typeof e.state === 'number' && e.state !== 2) {
      for (const cb of saverListeners) cb(e.state === 1);
    }
  });

  const getRaw = (wid: number, prop: number, maxWords = 1024) =>
    call<{ data: Buffer }>((cb) => X.GetProperty(0, wid, prop, ANY_PROPERTY_TYPE, 0, maxWords, cb)).then(
      (p) => p.data ?? Buffer.alloc(0)
    );

  return {
    X,
    root,
    atom(name) {
      let a = atomCache.get(name);
      if (!a) {
        a = call<number>((cb) => X.InternAtom(false, name, cb));
        atomCache.set(name, a);
      }
      return a;
    },
    getWords: async (wid, prop, maxWords) => words(await getRaw(wid, prop, maxWords)),
    getBytes: getRaw,
    selectRoot(mask) {
      rootMask |= mask;
      X.ChangeWindowAttributes(root, { eventMask: rootMask });
    },
    select(wid, mask) {
      X.ChangeWindowAttributes(wid, { eventMask: mask });
    },
    sendToRoot(wid, messageType, data) {
      const padded = [...data, 0, 0, 0, 0, 0].slice(0, 5);
      X.SendEvent(root, 0, EV.SUBSTRUCTURE_NOTIFY | EV.SUBSTRUCTURE_REDIRECT, {
        type: 33, // ClientMessage
        format: 32,
        wid,
        message_type: messageType,
        data: padded,
      });
    },
    onEvent(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onPointerMotion(cb) {
      motion.add(cb);
      if (motion.size === 1) selectMotion(true);
      return () => {
        if (motion.delete(cb) && motion.size === 0) selectMotion(false);
      };
    },
    async keyboardGroup() {
      const ext = await useXkb();
      if (!ext) return null;
      return call<{ group: number }>((cb) => ext.GetState(ext.UseCoreKbd, cb))
        .then((s) => s.group)
        .catch(() => null);
    },
    setKeyboardGroup(group) {
      void useXkb().then((ext) => ext?.LatchLockState(ext.UseCoreKbd, 0, 0, true, group, 0, 0, false, 0));
    },
    onKeyboardGroup(cb) {
      groupListeners.add(cb);
      void useXkb();
      return () => groupListeners.delete(cb);
    },
    async idleMs() {
      const ext = await useSaver();
      if (!ext) return null;
      return call<{ idle: number }>((cb) => ext.QueryInfo(root, cb))
        .then((i) => i.idle)
        .catch(() => null);
    },
    onScreenSaver(cb) {
      saverListeners.add(cb);
      void useSaver();
      return () => saverListeners.delete(cb);
    },
  };
}
