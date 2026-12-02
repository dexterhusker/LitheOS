import { interface as dbusInterface, type MessageBus } from 'dbus-next';
import type { BluetoothDevice, BluetoothState, BtAudio } from '../../../shared/ipc';
import { call, getSystemBus, hasOwner, onSignals, setProp, unwrap, Variant } from '../../dbus';
import { run, useFakes } from '../../env';
import { handle, isBool, isStr, on, topic } from '../../hub';

/**
 * Bluetooth through BlueZ (D-Bus): adapter power, paired devices (connect/disconnect/forget),
 * and pairing new ones from Settings. Re-read on BlueZ signals, never polled.
 *
 * Pairing uses LitheOS's agent with the "NoInputNoOutput" capability ("Just Works"):
 * headphones, speakers and mice pair; devices that need a PIN typed or compared (some
 * keyboards) don't yet.
 */

const BLUEZ = 'org.bluez';
const AGENT_PATH = '/org/litheos/bluetooth/agent';
const state = topic<BluetoothState>('bluetooth', {
  available: false,
  powered: false,
  devices: [],
  discovering: false,
  nearby: [],
  name: '',
});

interface BtBackend {
  start(): Promise<void>;
  setName(name: string): Promise<boolean>;
  setPowered(on: boolean): Promise<void>;
  setDiscovering(on: boolean): Promise<void>;
  connect(id: string): Promise<boolean>;
  disconnect(id: string): Promise<boolean>;
  pair(id: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
}

/** The pairing agent: accepts "Just Works" pairing and the services of paired devices. */
class Agent extends dbusInterface.Interface {
  Release(): void {}
  AuthorizeService(): void {}
  RequestAuthorization(): void {}
  Cancel(): void {}
}
Agent.configureMembers({
  methods: {
    Release: { inSignature: '', outSignature: '' },
    AuthorizeService: { inSignature: 'os', outSignature: '' },
    RequestAuthorization: { inSignature: 'o', outSignature: '' },
    Cancel: { inSignature: '', outSignature: '' },
  },
});

class BluezBackend implements BtBackend {
  private bus: MessageBus | null = null;
  private adapter: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  async start(): Promise<void> {
    this.bus = await getSystemBus();
    if (!this.bus) return;
    await onSignals(this.bus, `type='signal',sender='${BLUEZ}'`, () => true, () => this.refreshSoon()).catch(() => undefined);
    await onSignals(
      this.bus,
      `type='signal',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='${BLUEZ}'`,
      (m) => m.member === 'NameOwnerChanged' && m.body[0] === BLUEZ,
      () => {
        this.refreshSoon();
        void this.registerAgent();
      }
    ).catch(() => undefined);
    this.bus.export(AGENT_PATH, new Agent('org.bluez.Agent1'));
    await this.registerAgent();
    await this.refresh();
  }

  private async registerAgent(): Promise<void> {
    if (!this.bus || !(await hasOwner(this.bus, BLUEZ))) return;
    try {
      await call(this.bus, BLUEZ, '/org/bluez', 'org.bluez.AgentManager1', 'RegisterAgent', 'os', [AGENT_PATH, 'NoInputNoOutput']);
      await call(this.bus, BLUEZ, '/org/bluez', 'org.bluez.AgentManager1', 'RequestDefaultAgent', 'o', [AGENT_PATH]);
    } catch (e) {
      if (!/AlreadyExists/.test((e as Error).message ?? '')) console.error('[bluetooth] agent:', (e as Error).message);
    }
  }

  private refreshSoon(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.refresh().catch(() => undefined);
    }, 300);
  }

  private async refresh(): Promise<void> {
    const bus = this.bus!;
    if (!(await hasOwner(bus, BLUEZ))) {
      this.adapter = null;
      state.set({ available: false, powered: false, devices: [], discovering: false, nearby: [], name: '' });
      return;
    }
    const [objects] = await call(bus, BLUEZ, '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects');
    const all = unwrap(objects ?? {}) as Record<string, Record<string, Record<string, any>>>;
    let adapter: string | null = null;
    let powered = false;
    let discovering = false;
    let name = '';
    const devices: BluetoothDevice[] = [];
    const nearby: BluetoothDevice[] = [];
    for (const [path, ifaces] of Object.entries(all)) {
      const a = ifaces['org.bluez.Adapter1'];
      if (a && !adapter) {
        adapter = path;
        powered = !!a.Powered;
        discovering = !!a.Discovering;
        name = String(a.Alias || a.Name || '');
      }
      const d = ifaces['org.bluez.Device1'];
      if (!d) continue;
      const battery = ifaces['org.bluez.Battery1'];
      const dev: BluetoothDevice = {
        id: path,
        name: d.Alias || d.Name || d.Address,
        connected: !!d.Connected,
        address: String(d.Address ?? ''),
        kind: String(d.Icon ?? ''),
        battery: battery?.Percentage !== undefined ? Number(battery.Percentage) : null,
      };
      if (d.Paired) devices.push(dev);
      else if (d.Name && d.RSSI !== undefined) nearby.push(dev); // seen in this discovery, has a name
    }
    this.adapter = adapter;
    devices.sort((x, y) => Number(y.connected) - Number(x.connected) || x.name.localeCompare(y.name));
    nearby.sort((x, y) => x.name.localeCompare(y.name));
    state.set({ available: !!adapter, powered, devices: adapter ? devices : [], discovering, nearby: adapter ? nearby : [], name });
  }

  async setName(name: string): Promise<boolean> {
    if (!this.bus || !this.adapter) return false;
    return setProp(this.bus, BLUEZ, this.adapter, 'org.bluez.Adapter1', 'Alias', new Variant('s', name)).then(
      () => true,
      () => false
    );
  }

  async setPowered(on: boolean): Promise<void> {
    if (!this.bus || !this.adapter) return;
    await setProp(this.bus, BLUEZ, this.adapter, 'org.bluez.Adapter1', 'Powered', new Variant('b', on)).catch((e) =>
      console.error('[bluetooth] cannot switch power (blocked by rfkill?):', e?.message ?? e)
    );
  }

  async setDiscovering(on: boolean): Promise<void> {
    if (!this.bus || !this.adapter) return;
    await call(this.bus, BLUEZ, this.adapter, 'org.bluez.Adapter1', on ? 'StartDiscovery' : 'StopDiscovery').catch(() => undefined);
  }

  private async device(id: string, method: 'Connect' | 'Disconnect' | 'Pair'): Promise<boolean> {
    const s = state.get();
    if (!this.bus || ![...s.devices, ...s.nearby].some((d) => d.id === id)) return false;
    try {
      await call(this.bus, BLUEZ, id, 'org.bluez.Device1', method);
      if (method === 'Pair') {
        await setProp(this.bus, BLUEZ, id, 'org.bluez.Device1', 'Trusted', new Variant('b', true)).catch(() => undefined);
        await call(this.bus, BLUEZ, id, 'org.bluez.Device1', 'Connect').catch(() => undefined);
      }
      return true;
    } catch (e) {
      console.error(`[bluetooth] ${method} failed:`, (e as Error)?.message ?? e);
      return false;
    }
  }

  connect(id: string) {
    return this.device(id, 'Connect');
  }
  disconnect(id: string) {
    return this.device(id, 'Disconnect');
  }
  pair(id: string) {
    return this.device(id, 'Pair');
  }
  async remove(id: string): Promise<boolean> {
    if (!this.bus || !this.adapter || !state.get().devices.some((d) => d.id === id)) return false;
    try {
      await call(this.bus, BLUEZ, this.adapter, 'org.bluez.Adapter1', 'RemoveDevice', 'o', [id]);
      return true;
    } catch {
      return false;
    }
  }
}

class FakeBluetooth implements BtBackend {
  async start(): Promise<void> {
    state.set({
      available: true,
      powered: true,
      devices: [
        { id: '/fake/headphones', name: 'Headphones', connected: true, address: 'AA:BB:CC:00:11:22', kind: 'audio-headset', battery: 72 },
        { id: '/fake/mouse', name: 'Travel Mouse', connected: false, address: 'AA:BB:CC:33:44:55', kind: 'input-mouse', battery: 15 },
      ],
      discovering: false,
      nearby: [],
      name: 'lithe-pc',
    });
  }
  async setName(name: string): Promise<boolean> {
    this.set({ name });
    return true;
  }
  private set(patch: Partial<BluetoothState>) {
    state.set({ ...state.get(), ...patch });
  }
  async setPowered(on: boolean): Promise<void> {
    const s = state.get();
    this.set({ powered: on, devices: s.devices.map((d) => ({ ...d, connected: on && d.connected })), discovering: false, nearby: [] });
  }
  async setDiscovering(on: boolean): Promise<void> {
    this.set({ discovering: on, nearby: [] });
    if (on) setTimeout(() => state.get().discovering && this.set({ nearby: [{ id: '/fake/speaker', name: 'Kitchen Speaker', connected: false, address: 'AA:BB:CC:66:77:88', kind: 'audio-card', battery: null }] }), 1200);
  }
  private async toggle(id: string, connected: boolean): Promise<boolean> {
    await new Promise((r) => setTimeout(r, 700));
    this.set({ devices: state.get().devices.map((d) => (d.id === id ? { ...d, connected } : d)) });
    return true;
  }
  connect(id: string) {
    return this.toggle(id, true);
  }
  disconnect(id: string) {
    return this.toggle(id, false);
  }
  async pair(id: string): Promise<boolean> {
    await new Promise((r) => setTimeout(r, 1000));
    const s = state.get();
    const dev = s.nearby.find((d) => d.id === id);
    if (!dev) return false;
    this.set({ nearby: s.nearby.filter((d) => d.id !== id), devices: [...s.devices, { ...dev, connected: true }] });
    return true;
  }
  async remove(id: string): Promise<boolean> {
    this.set({ devices: state.get().devices.filter((d) => d.id !== id) });
    return true;
  }
}

let backendRef: BtBackend | null = null;
export const getBluetoothState = (): BluetoothState => state.get();
export const setBluetoothPowered = async (on: boolean): Promise<void> => backendRef?.setPowered(on);

export function startBluetooth(): void {
  const backend: BtBackend = useFakes ? new FakeBluetooth() : new BluezBackend();
  backendRef = backend;
  void backend.start().catch((e) => console.error('[bluetooth] failed to start:', e));
  on('bluetooth:setPowered', (_e, v) => {
    if (isBool(v)) void backend.setPowered(v);
  });
  on('bluetooth:setDiscovering', (_e, v) => {
    if (isBool(v)) void backend.setDiscovering(v);
  });
  handle('bluetooth:connect', (_e, id) => (isStr(id, 256) ? backend.connect(id) : false));
  handle('bluetooth:disconnect', (_e, id) => (isStr(id, 256) ? backend.disconnect(id) : false));
  handle('bluetooth:pair', (_e, id) => (isStr(id, 256) ? backend.pair(id) : false));
  handle('bluetooth:remove', (_e, id) => (isStr(id, 256) ? backend.remove(id) : false));
  handle('bluetooth:setName', (_e, name) => (isStr(name, 60) && name.trim() ? backend.setName(name.trim()) : false));
  handle('bluetooth:audio', (_e, address) => (isStr(address, 20) ? audioProfiles(address) : null));
  handle('bluetooth:setAudioProfile', (_e, card, profile) =>
    isStr(card, 120) && isStr(profile, 120) && /^[w.:-]+$/.test(card + profile) ? setAudioProfile(card, profile) : false
  );
}

/** A headset's sound modes (PipeWire's card profiles): music (A2DP, with codec) or calls (HSP/HFP). */
async function audioProfiles(address: string): Promise<BtAudio | null> {
  if (useFakes) {
    return {
      card: 'bluez_card.AA_BB_CC_00_11_22',
      active: fakeProfile,
      profiles: [
        { name: 'a2dp-sink-aac', description: 'High Fidelity Playback (A2DP Sink, codec AAC)' },
        { name: 'a2dp-sink-sbc', description: 'High Fidelity Playback (A2DP Sink, codec SBC)' },
        { name: 'headset-head-unit', description: 'Headset Head Unit (HSP/HFP)' },
        { name: 'off', description: 'Off' },
      ],
    };
  }
  const out = await run('pactl', ['-f', 'json', 'list', 'cards'], 5000);
  try {
    const cards = JSON.parse(out ?? '[]') as { name: string; active_profile: string; properties?: Record<string, string>; profiles?: Record<string, { description: string; available: boolean }> }[];
    const card = cards.find((c) => (c.properties?.['api.bluez5.address'] ?? c.properties?.['device.string'] ?? '').toUpperCase() === address.toUpperCase());
    if (!card) return null;
    return {
      card: card.name,
      active: card.active_profile,
      profiles: Object.entries(card.profiles ?? {})
        .filter(([, p]) => p.available)
        .map(([name, p]) => ({ name, description: p.description })),
    };
  } catch {
    return null;
  }
}
let fakeProfile = 'a2dp-sink-aac';

async function setAudioProfile(card: string, profile: string): Promise<boolean> {
  if (useFakes) {
    fakeProfile = profile;
    return true;
  }
  return (await run('pactl', ['set-card-profile', card, profile], 5000)) !== null;
}
