import type { MessageBus } from 'dbus-next';
import type { ConnectResult, NetworkDetails, NetworkState, WifiNetwork } from '../../../shared/ipc';
import { call, getAll, getSystemBus, hasOwner, onSignals, setProp, Variant } from '../../dbus';
import type { NetworkBackend } from './index';

/**
 * NetworkManager over D-Bus. State is re-read when NetworkManager sends a signal (devices,
 * access points, connections), at most twice a second. Passwords travel only inside D-Bus
 * messages to NetworkManager, never on a command line.
 */

const NM = 'org.freedesktop.NetworkManager';
const NM_PATH = '/org/freedesktop/NetworkManager';
const IF = {
  nm: NM,
  dev: `${NM}.Device`,
  wired: `${NM}.Device.Wired`,
  wifi: `${NM}.Device.Wireless`,
  ap: `${NM}.AccessPoint`,
  active: `${NM}.Connection.Active`,
  settings: `${NM}.Settings`,
  conn: `${NM}.Settings.Connection`,
};
const DEVICE_TYPE_WIFI = 2;
const STATE_ACTIVATED = 100;
const STATE_FAILED = 120;
const STATE_DISCONNECTED = 30;
const REASON_NO_SECRETS = 7;
const REASON_SUPPLICANT_DISCONNECT = 8;

// NM80211ApSecurityFlags
const KEY_MGMT_PSK = 0x100;
const KEY_MGMT_8021X = 0x200;
const KEY_MGMT_SAE = 0x400;
const AP_FLAGS_PRIVACY = 0x1;

interface Ap {
  path: string;
  ssid: string;
  strength: number;
  secure: boolean;
  /** NetworkManager key-mgmt value, or null when we can't join it (enterprise, WEP). */
  keyMgmt: 'wpa-psk' | 'sae' | 'none' | null;
}

const EMPTY: NetworkState = {
  available: false,
  wifiAvailable: false,
  wifiEnabled: false,
  connection: null,
  networks: [],
  connecting: null,
};

export class NmBackend implements NetworkBackend {
  private bus: MessageBus | null = null;
  private publish: (s: NetworkState) => void = () => undefined;
  private state: NetworkState = EMPTY;
  private wifiDev: string | null = null;
  private aps = new Map<string, Ap>();
  private known = new Map<string, string>(); // ssid -> connection path
  private knownDirty = true;
  private timer: NodeJS.Timeout | null = null;
  private waiter: ((r: ConnectResult) => void) | null = null;

  async start(publish: (s: NetworkState) => void): Promise<void> {
    this.publish = publish;
    this.bus = await getSystemBus();
    if (!this.bus) {
      publish(EMPTY);
      return;
    }
    const bus = this.bus;
    await onSignals(
      bus,
      `type='signal',sender='${NM}'`,
      (m) => m.path?.startsWith(NM_PATH),
      (m) => {
        if (m.interface === IF.settings || m.interface === IF.conn) this.knownDirty = true;
        if (m.interface === IF.dev && m.member === 'StateChanged' && m.path === this.wifiDev) {
          this.onDeviceState(m.body[0] as number, m.body[2] as number);
        }
        this.refreshSoon();
      }
    ).catch((e) => console.error('[network] cannot watch NetworkManager:', e));
    // NetworkManager (re)started or stopped
    await onSignals(
      bus,
      `type='signal',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='${NM}'`,
      (m) => m.member === 'NameOwnerChanged' && m.body[0] === NM,
      () => {
        this.knownDirty = true;
        this.refreshSoon();
      }
    ).catch(() => undefined);
    await this.refresh();
  }

  private refreshSoon(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh().catch((e) => console.error('[network] refresh failed:', e?.message ?? e));
    }, 500);
  }

  private set(patch: Partial<NetworkState>): void {
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }

  private async refresh(): Promise<void> {
    const bus = this.bus!;
    if (!(await hasOwner(bus, NM))) {
      this.wifiDev = null;
      this.set({ ...EMPTY });
      return;
    }
    const nm = await getAll(bus, NM, NM_PATH, IF.nm);
    let wifiDev: string | null = null;
    for (const dev of (nm.Devices as string[]) ?? []) {
      const d = await getAll(bus, NM, dev, IF.dev).catch(() => ({}) as Record<string, any>);
      if (d.DeviceType === DEVICE_TYPE_WIFI && !wifiDev) wifiDev = dev;
    }
    this.wifiDev = wifiDev;

    let activeAp = '/';
    this.aps.clear();
    if (wifiDev) {
      const w = await getAll(bus, NM, wifiDev, IF.wifi).catch(() => ({}) as Record<string, any>);
      activeAp = (w.ActiveAccessPoint as string) ?? '/';
      for (const apPath of (w.AccessPoints as string[]) ?? []) {
        const a = await getAll(bus, NM, apPath, IF.ap).catch(() => null);
        if (!a) continue;
        const ssid = Buffer.from(a.Ssid ?? []).toString('utf8');
        if (!ssid) continue; // hidden network
        const flags = ((a.WpaFlags as number) ?? 0) | ((a.RsnFlags as number) ?? 0);
        const privacy = ((a.Flags as number) ?? 0) & AP_FLAGS_PRIVACY;
        const keyMgmt: Ap['keyMgmt'] =
          flags & KEY_MGMT_PSK ? 'wpa-psk' : flags & KEY_MGMT_SAE ? 'sae' : flags & KEY_MGMT_8021X ? null : flags || privacy ? null : 'none';
        const ap: Ap = { path: apPath, ssid, strength: a.Strength ?? 0, secure: keyMgmt !== 'none', keyMgmt };
        const prev = this.aps.get(ssid);
        if (!prev || ap.strength > prev.strength || apPath === activeAp) this.aps.set(ssid, ap);
      }
    }

    if (this.knownDirty) {
      this.knownDirty = false;
      this.known.clear();
      const [conns] = await call(bus, NM, `${NM_PATH}/Settings`, IF.settings, 'ListConnections').catch(() => [[]]);
      for (const c of (conns as string[]) ?? []) {
        const [s] = await call(bus, NM, c, IF.conn, 'GetSettings').catch(() => [null]);
        const wifi = s?.['802-11-wireless']?.ssid?.value;
        if (wifi) this.known.set(Buffer.from(wifi).toString('utf8'), c);
      }
    }

    let activeSsid = '';
    for (const ap of this.aps.values()) if (ap.path === activeAp) activeSsid = ap.ssid;

    let connection: NetworkState['connection'] = null;
    const primary = nm.PrimaryConnection as string;
    if (primary && primary !== '/') {
      const a = await getAll(bus, NM, primary, IF.active).catch(() => null);
      if (a) {
        const type = a.Type as string;
        let ip: string | null = null;
        const ip4 = a.Ip4Config as string;
        if (ip4 && ip4 !== '/') {
          const c = await getAll(bus, NM, ip4, `${NM}.IP4Config`).catch(() => null);
          ip = (c?.AddressData as { address?: string }[] | undefined)?.[0]?.address ?? null;
        }
        if (type === '802-11-wireless') {
          connection = { kind: 'wifi', name: activeSsid || (a.Id as string), strength: this.aps.get(activeSsid)?.strength ?? 0, ip };
        } else if (type === '802-3-ethernet') connection = { kind: 'ethernet', name: a.Id as string, strength: 100, ip };
        else connection = { kind: 'other', name: a.Id as string, strength: 100, ip };
      }
    }

    const networks: WifiNetwork[] = [...this.aps.values()]
      .map((ap) => ({
        ssid: ap.ssid,
        strength: ap.strength,
        secure: ap.secure,
        known: this.known.has(ap.ssid),
        active: ap.ssid === activeSsid,
      }))
      .sort((a, b) => Number(b.active) - Number(a.active) || b.strength - a.strength)
      .slice(0, 40);

    this.set({
      available: true,
      wifiAvailable: !!wifiDev,
      wifiEnabled: !!nm.WirelessEnabled,
      connection,
      networks,
    });
  }

  private onDeviceState(state: number, reason: number): void {
    if (!this.waiter) return;
    if (state === STATE_ACTIVATED) this.waiter({ ok: true });
    else if (state === STATE_FAILED || (state === STATE_DISCONNECTED && reason === REASON_NO_SECRETS)) {
      const wrong = reason === REASON_NO_SECRETS || reason === REASON_SUPPLICANT_DISCONNECT;
      this.waiter({ ok: false, error: wrong ? 'wrong-password' : 'failed' });
    }
  }

  async setWifiEnabled(on: boolean): Promise<void> {
    if (!this.bus) return;
    await setProp(this.bus, NM, NM_PATH, IF.nm, 'WirelessEnabled', new Variant('b', on)).catch((e) =>
      console.error('[network] cannot switch Wi-Fi:', e?.message ?? e)
    );
  }

  async scan(): Promise<void> {
    if (!this.bus || !this.wifiDev) return;
    // Fails harmlessly when a scan ran moments ago.
    await call(this.bus, NM, this.wifiDev, IF.wifi, 'RequestScan', 'a{sv}', [{}]).catch(() => undefined);
  }

  async connect(ssid: string, password?: string): Promise<ConnectResult> {
    const bus = this.bus;
    const ap = this.aps.get(ssid);
    if (!bus || !this.wifiDev || !ap) return { ok: false, error: 'not-found' };
    if (ap.keyMgmt === null) return { ok: false, error: 'unsupported' };
    const known = this.known.get(ssid);
    let created: string | null = null;
    this.set({ connecting: ssid });
    try {
      const done = new Promise<ConnectResult>((resolve) => {
        const timeout = setTimeout(() => resolve({ ok: false, error: 'failed' }), 45_000);
        this.waiter = (r) => {
          clearTimeout(timeout);
          resolve(r);
        };
      });
      if (known && !password) {
        await call(bus, NM, NM_PATH, IF.nm, 'ActivateConnection', 'ooo', [known, this.wifiDev, ap.path]);
      } else {
        if (ap.secure && !password) return { ok: false, error: 'wrong-password' };
        // a new password for a saved network replaces the saved connection
        if (known) await call(bus, NM, known, IF.conn, 'Delete').catch(() => undefined);
        const settings: Record<string, Record<string, Variant>> = {
          connection: { id: new Variant('s', ssid), type: new Variant('s', '802-11-wireless') },
          '802-11-wireless': { ssid: new Variant('ay', Buffer.from(ssid, 'utf8')) },
        };
        if (ap.secure && password) {
          settings['802-11-wireless-security'] = {
            'key-mgmt': new Variant('s', ap.keyMgmt),
            psk: new Variant('s', password),
          };
        }
        const [conn] = await call(bus, NM, NM_PATH, IF.nm, 'AddAndActivateConnection', 'a{sa{sv}}oo', [
          settings,
          this.wifiDev,
          ap.path,
        ]);
        created = conn as string;
      }
      const result = await done;
      // don't keep a saved network with a wrong password
      if (!result.ok && created) await call(bus, NM, created, IF.conn, 'Delete').catch(() => undefined);
      return result;
    } catch (e) {
      console.error('[network] connect failed:', (e as Error)?.message ?? e);
      if (created) await call(bus, NM, created, IF.conn, 'Delete').catch(() => undefined);
      return { ok: false, error: 'failed' };
    } finally {
      this.waiter = null;
      this.knownDirty = true;
      this.set({ connecting: null });
      this.refreshSoon();
    }
  }

  async forget(ssid: string): Promise<void> {
    const conn = this.known.get(ssid);
    if (!this.bus || !conn) return;
    await call(this.bus, NM, conn, IF.conn, 'Delete').catch((e) => console.error('[network] forget failed:', e?.message ?? e));
    this.knownDirty = true;
    this.refreshSoon();
  }

  async details(): Promise<NetworkDetails | null> {
    const bus = this.bus;
    if (!bus) return null;
    const nm = await getAll(bus, NM, NM_PATH, IF.nm);
    const primary = nm.PrimaryConnection as string;
    if (!primary || primary === '/') return null;
    const a = await getAll(bus, NM, primary, IF.active);
    const dev = ((a.Devices as string[]) ?? [])[0];
    const type = a.Type as string;
    const kind: NetworkDetails['kind'] = type === '802-11-wireless' ? 'wifi' : type === '802-3-ethernet' ? 'ethernet' : 'other';
    const d = dev ? await getAll(bus, NM, dev, IF.dev).catch(() => ({}) as Record<string, any>) : {};

    const addrs = async (path: string, iface: string) => {
      if (!path || path === '/') return { list: [] as string[], gateway: null as string | null, dns: [] as string[] };
      const c = await getAll(bus, NM, path, iface).catch(() => ({}) as Record<string, any>);
      const list = ((c.AddressData as { address?: string; prefix?: number }[]) ?? [])
        .filter((x) => x.address)
        .map((x) => `${x.address}/${x.prefix ?? ''}`.replace(/\/$/, ''));
      const dns = ((c.NameserverData as { address?: string }[]) ?? []).map((x) => x.address ?? '').filter(Boolean);
      return { list, gateway: (c.Gateway as string) || null, dns };
    };
    const v4 = await addrs(a.Ip4Config as string, `${NM}.IP4Config`);
    const v6 = await addrs(a.Ip6Config as string, `${NM}.IP6Config`);

    const out: NetworkDetails = {
      kind,
      name: (a.Id as string) ?? '',
      device: (d.Interface as string) ?? '',
      mac: (d.HwAddress as string) || null,
      speed: null,
      ipv4: v4.list,
      ipv6: v6.list.filter((x) => !x.startsWith('fe80:')).concat(v6.list.filter((x) => x.startsWith('fe80:'))),
      gateway: v4.gateway ?? v6.gateway,
      dns: [...v4.dns, ...v6.dns],
    };
    if (kind === 'ethernet' && dev) {
      const w = await getAll(bus, NM, dev, IF.wired).catch(() => ({}) as Record<string, any>);
      out.speed = (w.Speed as number) || null;
      out.mac ??= (w.HwAddress as string) || null;
    }
    if (kind === 'wifi' && dev) {
      const w = await getAll(bus, NM, dev, IF.wifi).catch(() => ({}) as Record<string, any>);
      out.speed = w.Bitrate ? Math.round((w.Bitrate as number) / 1000) : null;
      out.mac ??= (w.HwAddress as string) || null;
      const apPath = w.ActiveAccessPoint as string;
      const ap = apPath && apPath !== '/' ? await getAll(bus, NM, apPath, IF.ap).catch(() => null) : null;
      if (ap) {
        const ssid = Buffer.from(ap.Ssid ?? []).toString('utf8');
        if (ssid) out.name = ssid;
        const rsn = (ap.RsnFlags as number) ?? 0;
        const wpa = (ap.WpaFlags as number) ?? 0;
        out.security =
          rsn & KEY_MGMT_SAE ? 'WPA3' : (rsn | wpa) & KEY_MGMT_8021X ? '802.1X' : rsn & KEY_MGMT_PSK ? 'WPA2' : wpa & KEY_MGMT_PSK ? 'WPA' : ((ap.Flags as number) ?? 0) & AP_FLAGS_PRIVACY ? 'WEP' : 'open';
        const mhz = (ap.Frequency as number) ?? 0;
        out.band = mhz >= 5925 ? 6 : mhz >= 4900 ? 5 : mhz >= 2400 ? 2.4 : null;
        out.signal = (ap.Strength as number) ?? 0;
      }
    }
    return out;
  }

  async disconnect(): Promise<void> {
    if (!this.bus || !this.wifiDev) return;
    await call(this.bus, NM, this.wifiDev, IF.dev, 'Disconnect').catch(() => undefined);
  }
}
