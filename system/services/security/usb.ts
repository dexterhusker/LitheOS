import type { UsbDevice } from '../../../shared/ipc';
import { call, getSystemBus, onSignals, unwrap } from '../../dbus';
import { usbName } from './state';

/**
 * USBGuard on the system bus (usbguard-dbus): which devices it is holding back. Watched
 * through its signals; the list is asked for once when the guard comes on (lithe-security's
 * polkit rule allows listing; allowing a device goes through lithe-security and a password).
 */

const NAME = 'org.usbguard1';
const PATH = '/org/usbguard1/Devices';
const IFACE = 'org.usbguard.Devices1';
/** DevicePresenceChanged events, and rule targets. */
const REMOVED = 3;
const INSERTED = 1;
const ALLOW = 0;

export interface UsbEvents {
  /** A device is blocked; `fresh`: it was just plugged in. */
  blocked: (d: UsbDevice, fresh: boolean) => void;
  /** Allowed or unplugged. */
  gone: (id: number) => void;
}

let subscribed = false;

export async function watchUsb(events: UsbEvents): Promise<void> {
  const bus = await getSystemBus();
  if (!bus) return;
  if (!subscribed) {
    subscribed = true;
    await onSignals(
      bus,
      `type='signal',interface='${IFACE}'`,
      (m) => m.interface === IFACE,
      (m) => {
        const body = (m.body as unknown[]).map(unwrap);
        const id = Number(body[0]);
        if (m.member === 'DevicePresenceChanged') {
          const [, event, target, rule] = body as [number, number, number, string];
          if (event === REMOVED || target === ALLOW) events.gone(id);
          else events.blocked({ id, name: usbName(String(rule)) }, event === INSERTED);
        } else if (m.member === 'DevicePolicyChanged') {
          // (id, old target, new target, device rule, ...)
          if (Number(body[2]) === ALLOW) events.gone(id);
        }
      }
    ).catch((e) => {
      subscribed = false;
      console.error('[security] cannot watch USBGuard:', (e as Error).message);
    });
  }
  // the daemon may still be starting: a second try shortly after
  for (let i = 0; i < 3; i += 1) {
    try {
      const [list] = await call(bus, NAME, PATH, IFACE, 'listDevices', 's', ['block']);
      for (const [id, rule] of unwrap(list) as [number, string][]) events.blocked({ id: Number(id), name: usbName(String(rule)) }, false);
      return;
    } catch (e) {
      if (i === 2) console.error('[security] cannot list USB devices:', (e as Error).message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
