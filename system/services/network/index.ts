import type { ConnectResult, NetworkDetails, NetworkState } from '../../../shared/ipc';
import { useFakes } from '../../env';
import { handle, isBool, isStr, on, topic } from '../../hub';
import { FakeNetwork } from './fake';
import { NmBackend } from './nm';
import { startNetworkProfiles } from './profiles';

/** Network: Wi-Fi list and connection state (NetworkManager), or a fake in development. */
export interface NetworkBackend {
  start(publish: (s: NetworkState) => void): Promise<void>;
  setWifiEnabled(on: boolean): Promise<void>;
  scan(): Promise<void>;
  connect(ssid: string, password?: string): Promise<ConnectResult>;
  disconnect(): Promise<void>;
  forget(ssid: string): Promise<void>;
  details(): Promise<NetworkDetails | null>;
}

const state = topic<NetworkState>('network', {
  available: false,
  wifiAvailable: false,
  wifiEnabled: false,
  connection: null,
  networks: [],
  connecting: null,
});

let backendRef: NetworkBackend | null = null;
export const getNetworkState = (): NetworkState => state.get();
export const setWifiEnabled = async (on: boolean): Promise<void> => backendRef?.setWifiEnabled(on);

export function startNetwork(): void {
  startNetworkProfiles();
  const backend: NetworkBackend = useFakes ? new FakeNetwork() : new NmBackend();
  backendRef = backend;
  void backend.start((s) => state.set(s)).catch((e) => console.error('[network] failed to start:', e));

  on('network:setWifiEnabled', (_e, v) => {
    if (isBool(v)) void backend.setWifiEnabled(v);
  });
  on('network:scan', () => void backend.scan());
  on('network:disconnect', () => void backend.disconnect());
  on('network:forget', (_e, ssid) => {
    if (isStr(ssid, 64)) void backend.forget(ssid);
  });
  handle('network:details', () => backend.details().catch(() => null));
  handle('network:connect', (_e, ssid, password) => {
    if (!isStr(ssid, 64) || (password !== undefined && password !== null && !isStr(password, 128))) {
      return { ok: false, error: 'not-found' } satisfies ConnectResult;
    }
    return backend.connect(ssid, (password as string | null) || undefined);
  });
}
