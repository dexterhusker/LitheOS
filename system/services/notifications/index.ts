import { interface as dbusInterface, NameFlag, RequestNameReply, Variant } from 'dbus-next';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Toast } from '../../../shared/ipc';
import { getSessionBus } from '../../dbus';
import { isBool, isNum, isStr, on, topic } from '../../hub';
import { bufferUrl, fileUrl, iconUrl, releaseBufferUrl } from '../../icons';
import { encodePng } from '../../png';
import { getApp, launchApp } from '../apps';
import { focusApp } from '../windows';
import { playAlert } from '../audio/mixer';
import { getSettings, onSettingsChange } from '../settings';
import { flashScreen } from '../../surfaces/flash';

/**
 * Notifications: LitheOS is the desktop's notification server (org.freedesktop.Notifications
 * on the session bus), so notify-send, Firefox, etc. show their notifications as our toasts.
 * Spec: https://specifications.freedesktop.org/notification-spec/
 */

const DEFAULT_TIMEOUT = 5000;
const MAX_VISIBLE = 5;
const REASON_EXPIRED = 1;
const REASON_DISMISSED = 2;
const REASON_CLOSED = 3;

interface Note extends Toast {
  timeout: number; // ms, 0 = stays until dismissed
  appId: string | null;
  hasDefault: boolean;
  critical: boolean;
}

const toasts = topic<Toast[]>('notifications', []);
const notes: Note[] = []; // newest first
const timers = new Map<number, NodeJS.Timeout>();
let nextId = 1;
let held = false;
let emitClosed: (id: number, reason: number) => void = () => undefined;
let emitAction: (id: number, key: string) => void = () => undefined;

const listeners = new Set<(t: Toast[]) => void>();

/** The toasts window follows the list (system/surfaces/toasts.ts). */
export const onToastsChange = (cb: (t: Toast[]) => void) => listeners.add(cb);

/** A game in full screen (services/gaming) silences notifications too. */
let gameQuiet = false;
export function setGameQuiet(on: boolean): void {
  gameQuiet = on;
  publish();
}
/** Do not disturb: no toasts (critical ones still show). */
const quiet = () => getSettings().notifications.dnd || gameQuiet;

function publish(): void {
  const list = notes
    .filter((n) => !quiet() || n.critical)
    .slice(0, MAX_VISIBLE)
    .map(({ id, appName, title, body, icon, actions }) => ({ id, appName, title, body, icon, actions }));
  toasts.set(list);
  for (const cb of listeners) cb(list);
}

function schedule(n: Note): void {
  clearTimeout(timers.get(n.id));
  timers.delete(n.id);
  if (n.timeout > 0 && !held) timers.set(n.id, setTimeout(() => closeNote(n.id, REASON_EXPIRED), n.timeout));
}

export function closeNote(id: number, reason: number): void {
  const i = notes.findIndex((n) => n.id === id);
  if (i < 0) return;
  const [n] = notes.splice(i, 1);
  clearTimeout(timers.get(id));
  timers.delete(id);
  releaseBufferUrl(n!.icon);
  // the window hides with its last toast, so it never reports the pointer leaving
  if (notes.length === 0) held = false;
  publish();
  emitClosed(id, reason);
}

/** Raw pixels from the image-data hint (iiibiiay) -> PNG URL. */
function imageFromData(v: unknown): string | null {
  const a = v as [number, number, number, boolean, number, number, Buffer];
  if (!Array.isArray(a) || a.length < 7) return null;
  const [w, h, stride, hasAlpha, bits, channels, data] = a;
  if (bits !== 8 || w <= 0 || h <= 0 || w > 1024 || h > 1024 || !Buffer.isBuffer(data)) return null;
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const s = y * stride + x * channels;
      const d = (y * w + x) * 4;
      rgba[d] = data[s] ?? 0;
      rgba[d + 1] = data[s + 1] ?? 0;
      rgba[d + 2] = data[s + 2] ?? 0;
      rgba[d + 3] = hasAlpha ? (data[s + 3] ?? 255) : 255;
    }
  }
  return bufferUrl(encodePng(w, h, rgba));
}

/** An icon given as a path, a file:// URL or an icon name. */
function imageFromName(name: string): string | null {
  if (!name) return null;
  let p = name;
  if (p.startsWith('file://')) {
    try {
      p = fileURLToPath(p);
    } catch {
      return null;
    }
  }
  if (p.startsWith('/')) return existsSync(p) ? fileUrl(p) : null;
  return iconUrl(p, 64);
}

const hint = (hints: Record<string, Variant>, ...keys: string[]) => {
  for (const k of keys) if (hints[k] !== undefined) return hints[k]!.value;
  return undefined;
};

/** Plain text only: we don't announce body-markup, but some apps send it anyway. */
const plain = (s: string) =>
  s
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .slice(0, 2000);

export function notify(
  appName: string,
  replacesId: number,
  appIcon: string,
  summary: string,
  body: string,
  actions: string[],
  hints: Record<string, Variant>,
  expireTimeout: number
): number {
  const desktopEntry = hint(hints, 'desktop-entry') as string | undefined;
  const appId = desktopEntry ? (getApp(`${desktopEntry}.desktop`) ? `${desktopEntry}.desktop` : null) : null;
  const icon =
    imageFromData(hint(hints, 'image-data', 'image_data')) ??
    imageFromName((hint(hints, 'image-path', 'image_path') as string) ?? '') ??
    imageFromName(appIcon) ??
    imageFromData(hint(hints, 'icon_data')) ??
    (appId ? getApp(appId)?.icon ?? null : null);
  const pairs: { key: string; label: string }[] = [];
  for (let i = 0; i + 1 < actions.length; i += 2) pairs.push({ key: actions[i]!, label: plain(actions[i + 1]!) });
  const urgency = hint(hints, 'urgency') as number | undefined;
  const timeout =
    urgency === 2 || expireTimeout === 0 ? 0 : expireTimeout > 0 ? Math.max(2000, expireTimeout) : DEFAULT_TIMEOUT;

  const existing = replacesId ? notes.findIndex((n) => n.id === replacesId) : -1;
  const id = existing >= 0 ? replacesId : nextId++;
  const note: Note = {
    id,
    appName: plain(appName),
    title: plain(summary),
    body: plain(body),
    icon,
    actions: pairs.filter((a) => a.key !== 'default').slice(0, 3),
    timeout,
    appId,
    hasDefault: pairs.some((a) => a.key === 'default'),
    critical: urgency === 2,
  };
  // a new one: the alert sound and, for people who can't hear it, a flash
  if (existing < 0 && (!quiet() || note.critical)) {
    if (!hint(hints, 'suppress-sound')) playAlert('message-new-instant');
    if (getSettings().accessibility.visualAlerts) flashScreen();
  }
  if (existing >= 0) {
    releaseBufferUrl(notes[existing]!.icon === icon ? null : notes[existing]!.icon);
    notes[existing] = note;
  } else notes.unshift(note);
  schedule(note);
  publish();
  return id;
}

/** A click on the toast (key 'default') or one of its buttons. */
function invoke(id: number, key: string): void {
  const n = notes.find((x) => x.id === id);
  if (!n) return;
  if (key === 'default') {
    if (n.hasDefault) emitAction(id, 'default');
    // bring the app forward (or start it if it isn't running)
    const appId = n.appId;
    if (appId && !focusApp(appId) && !n.hasDefault) void launchApp(appId);
  } else if (n.actions.some((a) => a.key === key)) emitAction(id, key);
  closeNote(id, REASON_DISMISSED);
}

class NotificationsInterface extends dbusInterface.Interface {
  Notify(
    appName: string, replacesId: number, appIcon: string, summary: string, body: string,
    actions: string[], hints: Record<string, Variant>, expireTimeout: number
  ): number {
    return notify(appName, replacesId, appIcon, summary, body, actions, hints, expireTimeout);
  }
  CloseNotification(id: number): void {
    closeNote(id, REASON_CLOSED);
  }
  GetCapabilities(): string[] {
    return ['body', 'actions', 'icon-static'];
  }
  GetServerInformation(): string[] {
    return ['LitheOS', 'LitheOS', process.env.npm_package_version ?? '0.1.0', '1.2'];
  }
  NotificationClosed(id: number, reason: number): number[] {
    return [id, reason];
  }
  ActionInvoked(id: number, key: string): [number, string] {
    return [id, key];
  }
}
NotificationsInterface.configureMembers({
  methods: {
    Notify: { inSignature: 'susssasa{sv}i', outSignature: 'u' },
    CloseNotification: { inSignature: 'u', outSignature: '' },
    GetCapabilities: { inSignature: '', outSignature: 'as' },
    GetServerInformation: { inSignature: '', outSignature: 'ssss' },
  },
  signals: {
    NotificationClosed: { signature: 'uu' },
    ActionInvoked: { signature: 'us' },
  },
});

export function startNotifications(): void {
  onSettingsChange((s, p) => {
    if (s.notifications.dnd !== p.notifications.dnd) publish();
  });
  on('notifications:dismiss', (_e, id) => {
    if (isNum(id)) closeNote(id, REASON_DISMISSED);
  });
  on('notifications:invoke', (_e, id, key) => {
    if (isNum(id) && isStr(key, 256)) invoke(id, key);
  });
  on('notifications:hold', (_e, v) => {
    if (!isBool(v) || v === held) return;
    held = v;
    // paused while the pointer is over the toasts; restarted (in full) when it leaves
    for (const n of notes) schedule(n);
  });

  void getSessionBus().then(async (bus) => {
    if (!bus) {
      console.error('[notifications] no session bus: other apps cannot send notifications');
      return;
    }
    const iface = new NotificationsInterface('org.freedesktop.Notifications');
    bus.export('/org/freedesktop/Notifications', iface);
    emitClosed = (id, reason) => iface.NotificationClosed(id, reason);
    emitAction = (id, key) => iface.ActionInvoked(id, key);
    try {
      const reply = await bus.requestName(
        'org.freedesktop.Notifications',
        NameFlag.REPLACE_EXISTING | NameFlag.DO_NOT_QUEUE
      );
      if (reply !== RequestNameReply.PRIMARY_OWNER && reply !== RequestNameReply.ALREADY_OWNER) {
        console.error('[notifications] another notification server is running');
      }
    } catch (e) {
      console.error('[notifications] cannot own the notifications name:', e);
    }
  });
}
