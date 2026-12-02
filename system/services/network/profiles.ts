import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { MessageBus } from 'dbus-next';
import { translate } from '../../../shared/i18n';
import type { ConnectionSettings, NetProfile, NetProfiles } from '../../../shared/ipc';
import type { Settings } from '../../../shared/settingsSchema';
import { call, getAll, getSystemBus, onSignals, unwrap, Variant } from '../../dbus';
import { CONFIG_DIR, debounce, findExecutable, HOME, run, setChildEnv, useFakes } from '../../env';
import { handle, isStr, senderWindow, topic } from '../../hub';
import { pickFiles } from '../../surfaces/filePicker';
import { getSettings, onSettingsChange } from '../settings';

/**
 * Settings → Network & Wi-Fi beyond the Wi-Fi list (nm.ts): every saved connection, each
 * one's settings (fixed IP, DNS and DNS-over-TLS, metered, MAC address), hidden networks,
 * VPNs (WireGuard, OpenVPN: imported from their files), the Wi-Fi hotspot, and the proxy.
 * All through NetworkManager's D-Bus API (nmcli only to import VPN files); changes come back
 * as NetworkManager's signals.
 */

const NM = 'org.freedesktop.NetworkManager';
const NM_PATH = '/org/freedesktop/NetworkManager';
const SETTINGS_PATH = `${NM_PATH}/Settings`;
const IF_SETTINGS = `${NM}.Settings`;
const IF_CONN = `${NM}.Settings.Connection`;
const HOTSPOT_ID = 'LitheOS Hotspot';
const WIFI_CAP_AP = 0x40;

const EMPTY: NetProfiles = { connections: [], hotspot: null, apCapable: false };
const state = topic<NetProfiles>('network:profiles', EMPTY);

type Dict = Record<string, Record<string, Variant>>;

const typeOf = (t: string): NetProfile['type'] =>
  t === '802-11-wireless' ? 'wifi' : t === '802-3-ethernet' ? 'ethernet' : t === 'vpn' ? 'vpn' : t === 'wireguard' ? 'wireguard' : 'other';

// ------------------------------------------------------------------ fake

let fake: NetProfiles & { settings: Record<string, ConnectionSettings> } = {
  connections: [
    { uuid: 'w1', id: 'Home Wi-Fi', type: 'wifi', active: true, device: 'wlan0', rx: 0, tx: 0, secondaries: [] },
    { uuid: 'w2', id: 'Café Libre', type: 'wifi', active: false, device: null, rx: 0, tx: 0, secondaries: [] },
    { uuid: 'e1', id: 'Wired connection 1', type: 'ethernet', active: false, device: null, rx: 0, tx: 0, secondaries: [] },
    { uuid: 'v1', id: 'Office (WireGuard)', type: 'wireguard', active: false, device: null, rx: 0, tx: 0, secondaries: [] },
  ],
  hotspot: null,
  apCapable: true,
  settings: {},
};
const fakeSettings = (uuid: string): ConnectionSettings =>
  fake.settings[uuid] ?? {
    uuid,
    ipv4: { method: 'auto', address: '', prefix: 24, gateway: '', dns: [], ignoreAutoDns: false },
    ipv6: { method: 'auto' },
    metered: 'unknown',
    mac: 'default',
    dnsOverTls: -1,
    autoconnect: true,
  };

// ------------------------------------------------------------------ reading

async function bus(): Promise<MessageBus | null> {
  return useFakes ? null : getSystemBus();
}

async function connectionPaths(b: MessageBus): Promise<string[]> {
  const [conns] = await call(b, NM, SETTINGS_PATH, IF_SETTINGS, 'ListConnections').catch(() => [[]]);
  return (conns as string[]) ?? [];
}

async function pathOf(b: MessageBus, uuid: string): Promise<string | null> {
  const [p] = await call(b, NM, SETTINGS_PATH, IF_SETTINGS, 'GetConnectionByUuid', 's', [uuid]).catch(() => [null]);
  return (p as string) ?? null;
}

const counter = (iface: string, which: 'rx' | 'tx') => {
  try {
    return Number(readFileSync(`/sys/class/net/${iface}/statistics/${which}_bytes`, 'utf8')) || 0;
  } catch {
    return 0;
  }
};

async function read(): Promise<void> {
  if (useFakes) {
    state.set({ connections: fake.connections, hotspot: fake.hotspot, apCapable: fake.apCapable });
    return;
  }
  const b = await bus();
  if (!b) return;
  try {
    const nm = await getAll(b, NM, NM_PATH, NM);
    const active = new Map<string, { path: string; device: string | null }>();
    for (const a of (nm.ActiveConnections as string[]) ?? []) {
      const ac = await getAll(b, NM, a, `${NM}.Connection.Active`).catch(() => null);
      if (!ac) continue;
      const dev = ((ac.Devices as string[]) ?? [])[0];
      const iface = dev ? ((await getAll(b, NM, dev, `${NM}.Device`).catch(() => ({}) as Record<string, unknown>)).IpInterface as string) : null;
      active.set(ac.Uuid as string, { path: a, device: iface || null });
    }
    let apCapable = false;
    for (const dev of (nm.Devices as string[]) ?? []) {
      const w = await getAll(b, NM, dev, `${NM}.Device.Wireless`).catch(() => null);
      if (w && ((w.WirelessCapabilities as number) ?? 0) & WIFI_CAP_AP) apCapable = true;
    }
    const connections: NetProfile[] = [];
    let hotspot: NetProfiles['hotspot'] = null;
    for (const p of await connectionPaths(b)) {
      const [raw] = await call(b, NM, p, IF_CONN, 'GetSettings').catch(() => [null]);
      if (!raw) continue;
      const s = unwrap(raw) as Record<string, Record<string, unknown>>;
      const c = s.connection ?? {};
      const uuid = String(c.uuid ?? '');
      const act = active.get(uuid);
      const wifi = s['802-11-wireless'] ?? {};
      if (c.id === HOTSPOT_ID || wifi.mode === 'ap') {
        hotspot = {
          uuid,
          active: !!act,
          ssid: Buffer.from((wifi.ssid as number[]) ?? []).toString('utf8'),
          band: wifi.band === 'a' ? '5' : '2.4',
        };
        continue;
      }
      const type = typeOf(String(c.type ?? ''));
      if (type === 'other' && c.type !== 'gsm') continue; // bridges, loopback...
      connections.push({
        uuid,
        id: String(c.id ?? ''),
        type,
        active: !!act,
        device: act?.device ?? null,
        rx: act?.device ? counter(act.device, 'rx') : 0,
        tx: act?.device ? counter(act.device, 'tx') : 0,
        secondaries: Array.isArray(c.secondaries) ? (c.secondaries as string[]) : [],
      });
    }
    state.set({ connections, hotspot, apCapable });
  } catch (e) {
    console.error('[network] cannot read connections:', (e as Error).message);
  }
}

// ------------------------------------------------------------------ one connection's settings

const ipToNum = (ip: string) => ip.split('.').reduce((a, x) => (a << 8) + Number(x), 0) >>> 0;
const validIp4 = (ip: string) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(ip) && ip.split('.').every((x) => Number(x) <= 255);
const validIp6 = (ip: string) => /^[0-9a-f:]{2,39}$/i.test(ip) && ip.includes(':');

async function getConnSettings(uuid: string): Promise<ConnectionSettings | null> {
  if (useFakes) return fakeSettings(uuid);
  const b = await bus();
  const p = b && (await pathOf(b, uuid));
  if (!b || !p) return null;
  const [raw] = await call(b, NM, p, IF_CONN, 'GetSettings');
  const s = unwrap(raw) as Record<string, Record<string, unknown>>;
  const v4 = s.ipv4 ?? {};
  const v6 = s.ipv6 ?? {};
  const addr = ((v4['address-data'] as { address?: string; prefix?: number }[]) ?? [])[0];
  const dns4 = ((v4['dns-data'] as string[]) ?? []).concat(((v4.dns as number[]) ?? []).map((n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24].join('.')));
  const dns6 = (v6['dns-data'] as string[]) ?? [];
  const cloned = String((s['802-11-wireless'] ?? s['802-3-ethernet'] ?? {})['cloned-mac-address'] ?? '');
  return {
    uuid,
    ipv4: {
      method: v4.method === 'manual' ? 'manual' : 'auto',
      address: addr?.address ?? '',
      prefix: addr?.prefix ?? 24,
      gateway: String(v4.gateway ?? ''),
      dns: [...new Set([...dns4, ...dns6])],
      ignoreAutoDns: v4['ignore-auto-dns'] === true,
    },
    ipv6: { method: v6.method === 'disabled' || v6.method === 'ignore' ? 'disabled' : 'auto' },
    metered: (s.connection?.metered as number) === 1 ? 'yes' : (s.connection?.metered as number) === 2 ? 'no' : 'unknown',
    mac: cloned === 'random' ? 'random' : cloned === 'stable' ? 'stable' : cloned === 'permanent' ? 'permanent' : 'default',
    dnsOverTls: Number(s.connection?.['dns-over-tls'] ?? -1),
    autoconnect: s.connection?.autoconnect !== false,
  };
}

/** Writes changed settings back (secrets included, or the Wi-Fi password would be lost). */
async function updateConnSettings(uuid: string, patch: Partial<ConnectionSettings>): Promise<boolean> {
  if (useFakes) {
    fake.settings[uuid] = { ...fakeSettings(uuid), ...patch, uuid } as ConnectionSettings;
    return true;
  }
  const b = await bus();
  const p = b && (await pathOf(b, uuid));
  if (!b || !p) return false;
  const [raw] = (await call(b, NM, p, IF_CONN, 'GetSettings')) as [Dict];
  const s: Dict = raw;
  // the secrets of the parts that have them
  for (const part of ['802-11-wireless-security', 'vpn', 'wireguard']) {
    if (!s[part]) continue;
    const [sec] = (await call(b, NM, p, IF_CONN, 'GetSecrets', 's', [part]).catch(() => [{}])) as [Dict];
    for (const [k, v] of Object.entries(sec?.[part] ?? {})) s[part]![k] = v;
  }
  s.connection ??= {};
  s.ipv4 ??= {};
  s.ipv6 ??= {};
  if (patch.ipv4) {
    const v = patch.ipv4;
    if (v.method === 'manual') {
      if (!validIp4(v.address) || (v.gateway && !validIp4(v.gateway)) || v.prefix < 1 || v.prefix > 32) return false;
      s.ipv4.method = new Variant('s', 'manual');
      s.ipv4['address-data'] = new Variant('aa{sv}', [{ address: new Variant('s', v.address), prefix: new Variant('u', v.prefix) }]);
      if (v.gateway) s.ipv4.gateway = new Variant('s', v.gateway);
      else delete s.ipv4.gateway;
    } else {
      s.ipv4.method = new Variant('s', 'auto');
      delete s.ipv4['address-data'];
      delete s.ipv4.gateway;
    }
    delete s.ipv4.addresses; // the old form, replaced by address-data
    const v4dns = v.dns.filter(validIp4);
    const v6dns = v.dns.filter(validIp6);
    s.ipv4.dns = new Variant('au', v4dns.map((ip) => {
      const n = ipToNum(ip);
      // NetworkManager wants network byte order in a host integer
      return ((n & 255) << 24 | ((n >> 8) & 255) << 16 | ((n >> 16) & 255) << 8 | (n >>> 24)) >>> 0;
    }));
    delete s.ipv4['dns-data'];
    s.ipv4['ignore-auto-dns'] = new Variant('b', v.ignoreAutoDns && v.dns.length > 0);
    s.ipv6.dns = new Variant('aay', v6dns.map((ip) => ipv6Bytes(ip)));
    s.ipv6['ignore-auto-dns'] = new Variant('b', v.ignoreAutoDns && v6dns.length > 0);
  }
  if (patch.ipv6) s.ipv6.method = new Variant('s', patch.ipv6.method === 'disabled' ? 'disabled' : 'auto');
  if (patch.metered) s.connection.metered = new Variant('i', patch.metered === 'yes' ? 1 : patch.metered === 'no' ? 2 : 0);
  if (patch.mac) {
    const part = s['802-11-wireless'] ? '802-11-wireless' : s['802-3-ethernet'] ? '802-3-ethernet' : null;
    if (part) {
      if (patch.mac === 'default') delete s[part]!['cloned-mac-address'];
      else s[part]!['cloned-mac-address'] = new Variant('s', patch.mac);
    }
  }
  if (patch.dnsOverTls !== undefined) s.connection['dns-over-tls'] = new Variant('i', Math.max(-1, Math.min(2, patch.dnsOverTls)));
  if (patch.autoconnect !== undefined) s.connection.autoconnect = new Variant('b', patch.autoconnect);
  if (patch.secondaries) s.connection.secondaries = new Variant('as', patch.secondaries);
  try {
    await call(b, NM, p, IF_CONN, 'Update', 'a{sa{sv}}', [s]);
    // an active connection uses the new settings once it is activated again
    if (state.get().connections.find((c) => c.uuid === uuid)?.active) await call(b, NM, NM_PATH, NM, 'ActivateConnection', 'ooo', [p, '/', '/']).catch(() => undefined);
    return true;
  } catch (e) {
    console.error('[network] cannot save the connection:', (e as Error).message);
    return false;
  }
}

function ipv6Bytes(ip: string): Buffer {
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g || '0', 16), i * 2));
  return out;
}

// ------------------------------------------------------------------ actions

async function forget(uuid: string): Promise<boolean> {
  if (useFakes) {
    fake.connections = fake.connections.filter((c) => c.uuid !== uuid);
    await read();
    return true;
  }
  const b = await bus();
  const p = b && (await pathOf(b, uuid));
  if (!b || !p) return false;
  return call(b, NM, p, IF_CONN, 'Delete').then(() => true, () => false);
}

async function setActive(uuid: string, on: boolean): Promise<boolean> {
  if (useFakes) {
    fake.connections = fake.connections.map((c) => (c.uuid === uuid ? { ...c, active: on, device: on ? 'wg0' : null, rx: on ? 182_340 : 0, tx: on ? 40_210 : 0 } : c));
    setTimeout(() => void read(), 300);
    return true;
  }
  const b = await bus();
  if (!b) return false;
  try {
    if (on) {
      const p = await pathOf(b, uuid);
      if (!p) return false;
      await call(b, NM, NM_PATH, NM, 'ActivateConnection', 'ooo', [p, '/', '/']);
    } else {
      const nm = await getAll(b, NM, NM_PATH, NM);
      for (const a of (nm.ActiveConnections as string[]) ?? []) {
        const ac = await getAll(b, NM, a, `${NM}.Connection.Active`).catch(() => null);
        if (ac?.Uuid === uuid) await call(b, NM, NM_PATH, NM, 'DeactivateConnection', 'o', [a]);
      }
    }
    return true;
  } catch (e) {
    console.error('[network] cannot switch the connection:', (e as Error).message);
    return false;
  }
}

async function wifiDevice(b: MessageBus): Promise<string | null> {
  const nm = await getAll(b, NM, NM_PATH, NM);
  for (const dev of (nm.Devices as string[]) ?? []) {
    const d = await getAll(b, NM, dev, `${NM}.Device`).catch(() => null);
    if (d?.DeviceType === 2) return dev;
  }
  return null;
}

/** A network that doesn't announce its name. */
async function connectHidden(ssid: string, password: string): Promise<boolean> {
  if (useFakes) {
    fake.connections = [...fake.connections, { uuid: `h${Date.now()}`, id: ssid, type: 'wifi', active: false, device: null, rx: 0, tx: 0, secondaries: [] }];
    await read();
    return password === '' || password === 'password';
  }
  const b = await bus();
  const dev = b && (await wifiDevice(b));
  if (!b || !dev) return false;
  const s: Dict = {
    connection: { id: new Variant('s', ssid), type: new Variant('s', '802-11-wireless') },
    '802-11-wireless': { ssid: new Variant('ay', Buffer.from(ssid, 'utf8')), hidden: new Variant('b', true) },
  };
  if (password) s['802-11-wireless-security'] = { 'key-mgmt': new Variant('s', 'wpa-psk'), psk: new Variant('s', password) };
  try {
    await call(b, NM, NM_PATH, NM, 'AddAndActivateConnection', 'a{sa{sv}}oo', [s, dev, '/']);
    return true;
  } catch (e) {
    console.error('[network] hidden network:', (e as Error).message);
    return false;
  }
}

/** WireGuard (.conf) or OpenVPN (.ovpn) from a file the user picks. */
async function importVpn(parent: Electron.BrowserWindow | null): Promise<'ok' | 'cancelled' | 'failed' | 'needs-openvpn'> {
  const lang = getSettings().language;
  const file = (await pickFiles({ mode: 'open', title: translate(lang, 'settings.vpn.import.title'), defaultPath: path.join(HOME, 'Downloads'), extensions: ['conf', 'ovpn'] }, parent))?.[0];
  if (!file) return 'cancelled';
  const type = file.endsWith('.ovpn') ? 'openvpn' : 'wireguard';
  if (useFakes) {
    fake.connections = [...fake.connections, { uuid: `v${Date.now()}`, id: path.basename(file).replace(/\.\w+$/, ''), type: type === 'openvpn' ? 'vpn' : 'wireguard', active: false, device: null, rx: 0, tx: 0, secondaries: [] }];
    await read();
    return 'ok';
  }
  if (type === 'openvpn' && !existsSync('/usr/lib/NetworkManager/VPN/nm-openvpn-service.name')) return 'needs-openvpn';
  if (!findExecutable('nmcli')) return 'failed';
  const out = await run('nmcli', ['connection', 'import', 'type', type, 'file', file], 20_000);
  await read();
  return out !== null ? 'ok' : 'failed';
}

/** Shares this computer's connection as a Wi-Fi network. */
async function startHotspot(ssid: string, password: string, band: '2.4' | '5'): Promise<boolean> {
  if (!ssid || password.length < 8 || password.length > 63) return false;
  if (useFakes) {
    fake.hotspot = { uuid: 'hs', active: true, ssid, band };
    await read();
    return true;
  }
  const b = await bus();
  const dev = b && (await wifiDevice(b));
  if (!b || !dev) return false;
  const old = state.get().hotspot;
  if (old) await forget(old.uuid);
  const s: Dict = {
    connection: { id: new Variant('s', HOTSPOT_ID), type: new Variant('s', '802-11-wireless'), autoconnect: new Variant('b', false) },
    '802-11-wireless': { ssid: new Variant('ay', Buffer.from(ssid, 'utf8')), mode: new Variant('s', 'ap'), band: new Variant('s', band === '5' ? 'a' : 'bg') },
    '802-11-wireless-security': { 'key-mgmt': new Variant('s', 'wpa-psk'), psk: new Variant('s', password) },
    ipv4: { method: new Variant('s', 'shared') },
    ipv6: { method: new Variant('s', 'ignore') },
  };
  try {
    await call(b, NM, NM_PATH, NM, 'AddAndActivateConnection', 'a{sa{sv}}oo', [s, dev, '/']);
    return true;
  } catch (e) {
    console.error('[network] hotspot:', (e as Error).message);
    return false;
  }
}

async function stopHotspot(): Promise<boolean> {
  const h = state.get().hotspot;
  if (!h) return false;
  if (useFakes) {
    fake.hotspot = { ...h, active: false };
    await read();
    return true;
  }
  return setActive(h.uuid, false);
}

// ------------------------------------------------------------------ proxy

/**
 * The proxy for apps: environment variables for apps LitheOS starts and for the session
 * (~/.config/environment.d), and GNOME's settings (GTK apps, Firefox and Chromium read those).
 */
async function applyProxy(p: Settings['network']['proxy']): Promise<void> {
  const env = path.join(CONFIG_DIR, '..', 'environment.d', '90-lithe-proxy.conf');
  const vars: Record<string, string | null> = { http_proxy: null, https_proxy: null, all_proxy: null, no_proxy: null };
  if (p.mode === 'manual') {
    if (p.http) vars.http_proxy = `http://${p.http}`;
    if (p.https || p.http) vars.https_proxy = `http://${p.https || p.http}`;
    if (p.socks) vars.all_proxy = `socks5://${p.socks}`;
    vars.no_proxy = p.ignore;
  }
  for (const [k, v] of Object.entries(vars)) {
    setChildEnv(k, v);
    setChildEnv(k.toUpperCase(), v);
  }
  try {
    const lines = Object.entries(vars).filter(([, v]) => v).flatMap(([k, v]) => [`${k}=${v}`, `${k.toUpperCase()}=${v}`]);
    if (lines.length) {
      mkdirSync(path.dirname(env), { recursive: true });
      writeFileSync(env, `# Written by LitheOS (Settings → Network → Proxy)\n${lines.join('\n')}\n`);
    } else rmSync(env, { force: true });
  } catch (e) {
    console.error('[network] proxy file:', (e as Error).message);
  }
  if (useFakes || !findExecutable('gsettings')) return;
  const gs = (...a: string[]) => run('gsettings', ['set', ...a], 3000);
  await gs('org.gnome.system.proxy', 'mode', p.mode === 'off' ? 'none' : p.mode);
  if (p.mode === 'auto') await gs('org.gnome.system.proxy', 'autoconfig-url', p.pac);
  if (p.mode === 'manual') {
    const hp = (v: string): [string, string] => {
      const m = /^(.+):(\d+)$/.exec(v);
      return m ? [m[1]!, m[2]!] : [v, '0'];
    };
    for (const [scheme, value] of [['http', p.http], ['https', p.https || p.http], ['socks', p.socks]] as const) {
      const [host, port] = hp(value);
      await gs(`org.gnome.system.proxy.${scheme}`, 'host', host);
      await gs(`org.gnome.system.proxy.${scheme}`, 'port', port);
    }
    await gs('org.gnome.system.proxy', 'ignore-hosts', `[${p.ignore.split(',').map((h) => `'${h.trim().replace(/'/g, '')}'`).join(', ')}]`);
  }
}

// ------------------------------------------------------------------ start

export function startNetworkProfiles(): void {
  void read();
  void applyProxy(getSettings().network.proxy);
  onSettingsChange((s, p) => {
    if (JSON.stringify(s.network.proxy) !== JSON.stringify(p.network.proxy)) void applyProxy(s.network.proxy);
  });
  if (!useFakes) {
    void getSystemBus().then(async (b) => {
      if (!b) return;
      const soon = debounce(() => void read(), 400);
      await onSignals(b, `type='signal',sender='${NM}'`, (m) => !!m.path?.startsWith(NM_PATH), soon).catch(() => undefined);
    });
  }
  handle('netp:get', (_e, uuid) => (isStr(uuid, 64) ? getConnSettings(uuid) : null));
  handle('netp:update', (_e, uuid, patch) => (isStr(uuid, 64) && patch && typeof patch === 'object' ? updateConnSettings(uuid, patch as Partial<ConnectionSettings>) : false));
  handle('netp:forget', (_e, uuid) => (isStr(uuid, 64) ? forget(uuid) : false));
  handle('netp:setActive', (_e, uuid, on) => (isStr(uuid, 64) ? setActive(uuid, on === true) : false));
  handle('netp:hidden', (_e, ssid, pw) => (isStr(ssid, 32) && ssid && isStr(pw, 63) ? connectHidden(ssid, pw) : false));
  handle('netp:importVpn', (e) => importVpn(senderWindow(e)));
  handle('netp:hotspot', (_e, on, ssid, pw, band) =>
    on === true ? (isStr(ssid, 32) && isStr(pw, 63) && (band === '2.4' || band === '5') ? startHotspot(ssid, pw, band) : false) : stopHotspot()
  );
}
