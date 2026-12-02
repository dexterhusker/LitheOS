import { Message, sessionBus, systemBus, Variant, type MessageBus } from 'dbus-next';
import { existsSync } from 'node:fs';

/**
 * D-Bus connections shared by the services (NetworkManager, BlueZ, UPower and logind on the
 * system bus; notifications on the session bus), and small helpers around raw messages
 * (faster than proxy objects, which introspect every object first).
 */

const SIGNAL = 4; // dbus-next MessageType.SIGNAL at runtime

function connect(make: () => MessageBus, label: string): Promise<MessageBus | null> {
  return new Promise((resolve) => {
    let bus: MessageBus;
    try {
      bus = make();
    } catch (e) {
      console.error(`[dbus] no ${label} bus:`, (e as Error).message);
      resolve(null);
      return;
    }
    let settled = false;
    const done = (v: MessageBus | null) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    bus.on('connect', () => done(bus));
    bus.on('error', (err) => {
      if (!settled) console.error(`[dbus] no ${label} bus:`, err?.message ?? err);
      done(null);
    });
    setTimeout(() => done(null), 4000);
  });
}

let sys: Promise<MessageBus | null> | null = null;
let ses: Promise<MessageBus | null> | null = null;

export function getSystemBus(): Promise<MessageBus | null> {
  if (process.platform !== 'linux') return Promise.resolve(null);
  sys ??= connect(() => systemBus(), 'system');
  return sys;
}

export function getSessionBus(): Promise<MessageBus | null> {
  if (process.platform !== 'linux') return Promise.resolve(null);
  if (!ses) {
    let address = process.env.DBUS_SESSION_BUS_ADDRESS;
    const userBus = `/run/user/${process.getuid?.() ?? 0}/bus`;
    if (!address && existsSync(userBus)) address = `unix:path=${userBus}`;
    ses = address ? connect(() => sessionBus({ busAddress: address }), 'session') : Promise.resolve(null);
  }
  return ses;
}

/** Calls a method; resolves with the reply's body. Rejects with a DBusError. */
export async function call(
  bus: MessageBus,
  destination: string,
  path: string,
  iface: string,
  member: string,
  signature = '',
  body: unknown[] = []
): Promise<any[]> {
  const reply = await bus.call(new Message({ destination, path, interface: iface, member, signature, body }));
  return reply?.body ?? [];
}

/** Variant -> plain value (recursively through arrays and dicts). */
export function unwrap(v: any): any {
  if (v instanceof Variant) return unwrap(v.value);
  if (Array.isArray(v)) return v.map(unwrap);
  if (v && typeof v === 'object' && !Buffer.isBuffer(v) && v.constructor === Object) {
    const out: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) out[k] = unwrap(val);
    return out;
  }
  return v;
}

export async function getAll(bus: MessageBus, dest: string, path: string, iface: string): Promise<Record<string, any>> {
  const [props] = await call(bus, dest, path, 'org.freedesktop.DBus.Properties', 'GetAll', 's', [iface]);
  return unwrap(props ?? {});
}

export async function setProp(bus: MessageBus, dest: string, path: string, iface: string, name: string, value: Variant) {
  await call(bus, dest, path, 'org.freedesktop.DBus.Properties', 'Set', 'ssv', [iface, name, value]);
}

/** Subscribes to signals matching a rule ("type='signal',sender='org.bluez'"). */
export async function onSignals(bus: MessageBus, rule: string, filter: (m: Message) => boolean, cb: (m: Message) => void) {
  await call(bus, 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'AddMatch', 's', [rule]);
  bus.on('message', (m) => {
    if (m.type === (SIGNAL as unknown) && filter(m)) {
      try {
        cb(m);
      } catch (e) {
        console.error('[dbus] signal handler failed:', e);
      }
    }
  });
}

/** Whether a name (service) is currently on the bus. */
export async function hasOwner(bus: MessageBus, name: string): Promise<boolean> {
  try {
    const [has] = await call(bus, 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', 's', [name]);
    return !!has;
  } catch {
    return false;
  }
}

export { Variant };
