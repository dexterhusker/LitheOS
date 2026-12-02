import { BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';

/**
 * Plumbing for the contract in shared/ipc.ts.
 *
 * A topic is a live value owned by system/: windows subscribe (`lithe:<name>:sub`) and get the
 * current value at once and again after every change. Only subscribed windows are sent data.
 * Channel names here must match system/preload.ts.
 */
export interface TopicHandle<T> {
  get(): T;
  set(value: T): void;
  /** Re-send the current value (after it was changed in place). */
  publish(): void;
  /** Main-side listeners: called after every set/publish. */
  onChange(cb: (value: T) => void): () => void;
}

/** One 'destroyed' listener per window, however many topics it follows. */
const cleanups = new WeakMap<WebContents, Set<() => void>>();
function whenDestroyed(wc: WebContents, cb: () => void): void {
  let set = cleanups.get(wc);
  if (!set) {
    const mine = new Set<() => void>();
    cleanups.set(wc, (set = mine));
    wc.once('destroyed', () => mine.forEach((f) => f()));
  }
  set.add(cb);
}

export function topic<T>(name: string, initial: T): TopicHandle<T> {
  let value = initial;
  const subscribers = new Set<WebContents>();
  const send = (wc: WebContents) => {
    if (!wc.isDestroyed()) wc.send(`lithe:${name}`, value);
  };

  ipcMain.handle(`lithe:${name}:get`, () => value);
  ipcMain.on(`lithe:${name}:sub`, (e) => {
    const wc = e.sender;
    if (!subscribers.has(wc)) {
      subscribers.add(wc);
      whenDestroyed(wc, () => subscribers.delete(wc));
    }
    send(wc);
  });

  const listeners = new Set<(value: T) => void>();
  const publish = () => {
    for (const wc of subscribers) send(wc);
    for (const cb of listeners) cb(value);
  };
  return {
    get: () => value,
    set(next) {
      value = next;
      publish();
    },
    publish,
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/** Handles a fire-and-forget message from any window. */
export function on(channel: string, fn: (e: IpcMainEvent, ...args: unknown[]) => void): void {
  ipcMain.on(`lithe:${channel}`, (e, ...args) => {
    try {
      fn(e, ...args);
    } catch (err) {
      console.error(`[ipc] ${channel} failed:`, err);
    }
  });
}

/** Handles a request that returns a value. */
export function handle(channel: string, fn: (e: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  ipcMain.handle(`lithe:${channel}`, (e, ...args) => fn(e, ...args));
}

/** The window a message came from. */
export const senderWindow = (e: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null =>
  BrowserWindow.fromWebContents(e.sender);

// Input checks: renderers are ours, but every value crossing IPC is still validated.
export const isStr = (v: unknown, max = 4096): v is string => typeof v === 'string' && v.length <= max;
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function isRect(v: unknown): v is { x: number; y: number; width: number; height: number } {
  const r = v as Record<string, unknown> | null;
  return !!r && isNum(r.x) && isNum(r.y) && isNum(r.width) && isNum(r.height);
}
