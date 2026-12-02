import type { ConnectResult, NetworkDetails, NetworkState } from '../../../shared/ipc';
import type { NetworkBackend } from './index';

/** Pretend networks for development. The password of every secured network is "password". */
export class FakeNetwork implements NetworkBackend {
  private publish: (s: NetworkState) => void = () => undefined;
  private state: NetworkState = {
    available: true,
    wifiAvailable: true,
    wifiEnabled: true,
    connection: { kind: 'wifi', name: 'Home-5G', strength: 82, ip: '192.168.1.34' },
    networks: [
      { ssid: 'Home-5G', strength: 82, secure: true, known: true, active: true },
      { ssid: 'Office', strength: 64, secure: true, known: true, active: false },
      { ssid: 'Café Central', strength: 51, secure: false, known: false, active: false },
      { ssid: 'Neighbour-2.4G', strength: 38, secure: true, known: false, active: false },
      { ssid: 'Library Guest', strength: 22, secure: false, known: false, active: false },
    ],
    connecting: null,
  };

  async start(publish: (s: NetworkState) => void): Promise<void> {
    this.publish = publish;
    // LITHE_FAKE_NET=ethernet: a cable and no Wi-Fi adapter, like the VirtualBox VM
    if (process.env.LITHE_FAKE_NET === 'ethernet') {
      this.state = {
        ...this.state,
        wifiAvailable: false,
        wifiEnabled: false,
        networks: [],
        connection: { kind: 'ethernet', name: 'Wired connection 1', strength: 100, ip: '10.0.2.15' },
      };
    }
    publish(this.state);
  }

  private set(patch: Partial<NetworkState>): void {
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }

  async setWifiEnabled(on: boolean): Promise<void> {
    this.set({
      wifiEnabled: on,
      connection: on ? this.state.connection : null,
      networks: this.state.networks.map((n) => ({ ...n, active: on && n.active })),
    });
  }

  async scan(): Promise<void> {
    this.set({
      networks: this.state.networks.map((n) => ({
        ...n,
        strength: Math.max(5, Math.min(99, n.strength + Math.round(Math.random() * 10 - 5))),
      })),
    });
  }

  async connect(ssid: string, password?: string): Promise<ConnectResult> {
    const net = this.state.networks.find((n) => n.ssid === ssid);
    if (!net) return { ok: false, error: 'not-found' };
    this.set({ connecting: ssid });
    await new Promise((r) => setTimeout(r, 1200));
    const ok = !net.secure || (net.known && !password) || password === 'password';
    if (!ok) {
      this.set({ connecting: null });
      return { ok: false, error: 'wrong-password' };
    }
    this.set({
      connecting: null,
      connection: { kind: 'wifi', name: ssid, strength: net.strength, ip: '192.168.1.34' },
      networks: this.state.networks.map((n) => ({ ...n, active: n.ssid === ssid, known: n.known || n.ssid === ssid })),
    });
    return { ok: true };
  }

  async forget(ssid: string): Promise<void> {
    this.set({
      networks: this.state.networks.map((n) => (n.ssid === ssid ? { ...n, known: false, active: false } : n)),
      connection: this.state.connection?.name === ssid ? null : this.state.connection,
    });
  }

  async details(): Promise<NetworkDetails | null> {
    await new Promise((r) => setTimeout(r, 150));
    const c = this.state.connection;
    if (!c) return null;
    return {
      kind: c.kind,
      name: c.name,
      device: c.kind === 'wifi' ? 'wlp2s0' : 'enp0s3',
      mac: c.kind === 'wifi' ? '3c:a9:f4:12:7e:01' : '08:00:27:5a:c1:9e',
      speed: c.kind === 'wifi' ? 433 : 1000,
      ipv4: c.ip ? [`${c.ip}/24`] : [],
      ipv6: ['fe80::a00:27ff:fe5a:c19e/64'],
      gateway: c.kind === 'wifi' ? '192.168.1.1' : '10.0.2.2',
      dns: c.kind === 'wifi' ? ['192.168.1.1', '1.1.1.1'] : ['10.0.2.3'],
      ...(c.kind === 'wifi' ? { security: 'WPA2', band: 5, signal: c.strength } : {}),
    };
  }

  async disconnect(): Promise<void> {
    this.set({ connection: null, networks: this.state.networks.map((n) => ({ ...n, active: false })) });
  }
}
