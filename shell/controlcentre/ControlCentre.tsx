import { useCallback, useState, type ReactNode } from 'react';
import { useSettings } from '@shared/app/mount';
import { useEscapeToClose, useOnShown, useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AudioState, BluetoothState, NetworkState, PowerState, WifiNetwork } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import {
  BatteryIcon,
  BluetoothIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EthernetIcon,
  LockIcon,
  MoonIcon,
  SpeakerIcon,
  SpeakerMutedIcon,
  SunIcon,
  WifiIcon,
  WifiOffIcon,
  wifiLevel,
} from '@shared/ui/icons';
import { Panel } from '@shared/ui/Panel';
import { Slider } from '@shared/ui/Slider';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';

const lithe = window.lithe;
type View = 'main' | 'wifi' | 'bluetooth';

/**
 * Control Centre: Wi-Fi, Bluetooth, dark mode, display brightness, sound, battery.
 * Wi-Fi and Bluetooth open a detail view with their lists.
 */
export function ControlCentre() {
  const [view, setView] = useState<View>('main');
  useOnShown(
    useCallback(() => {
      setView('main');
      lithe?.network.scan();
    }, [])
  );
  useEscapeToClose(useCallback(() => (view === 'main' ? lithe?.shell.close() : setView('main')), [view]));

  return (
    <Panel className="w-[340px]">
      {view === 'main' && <MainView onOpen={setView} />}
      {view === 'wifi' && <WifiView onBack={() => setView('main')} />}
      {view === 'bluetooth' && <BluetoothView onBack={() => setView('main')} />}
    </Panel>
  );
}

// ------------------------------------------------------------------ main view

function MainView({ onOpen }: { onOpen: (v: View) => void }) {
  const settings = useSettings();
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const bt = useTopic<BluetoothState | null>(lithe?.bluetooth, null);
  const audio = useTopic<AudioState | null>(lithe?.audio, null);
  const power = useTopic<PowerState | null>(lithe?.power, null);
  const dark = settings.theme === 'dark';

  const wifiSubtitle = !net?.available
    ? t('controlcentre.unavailable')
    : !net.wifiAvailable
      ? net.connection?.kind === 'ethernet'
        ? t('controlcentre.ethernet.connected')
        : t('controlcentre.wifi.noAdapter')
      : !net.wifiEnabled
        ? t('common.off')
        : net.connection?.kind === 'wifi'
          ? net.connection.name
          : t('controlcentre.wifi.notConnected');

  const btConnected = bt?.devices.filter((d) => d.connected) ?? [];
  const btSubtitle = !bt?.available
    ? t('controlcentre.bluetooth.noAdapter')
    : !bt.powered
      ? t('common.off')
      : btConnected.length === 1
        ? btConnected[0]!.name
        : btConnected.length > 1
          ? t('controlcentre.bluetooth.devices', { count: btConnected.length })
          : t('common.on');

  const ethernetOnly = !!net?.available && !net.wifiAvailable;

  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="grid grid-cols-2 gap-2">
        <Tile
          on={ethernetOnly ? net?.connection?.kind === 'ethernet' : !!net?.wifiEnabled}
          disabled={!net?.available || (!net.wifiAvailable && !ethernetOnly)}
          icon={ethernetOnly ? <EthernetIcon size={17} /> : net?.wifiEnabled ? <WifiIcon size={17} /> : <WifiOffIcon size={17} />}
          title={ethernetOnly ? t('controlcentre.ethernet') : t('controlcentre.wifi')}
          subtitle={wifiSubtitle}
          onToggle={ethernetOnly ? undefined : () => lithe?.network.setWifiEnabled(!net?.wifiEnabled)}
          onOpen={net?.wifiAvailable ? () => onOpen('wifi') : undefined}
        />
        <Tile
          on={!!bt?.powered}
          disabled={!bt?.available}
          icon={<BluetoothIcon size={17} />}
          title={t('controlcentre.bluetooth')}
          subtitle={btSubtitle}
          onToggle={() => lithe?.bluetooth.setPowered(!bt?.powered)}
          onOpen={bt?.available ? () => onOpen('bluetooth') : undefined}
        />
      </div>
      <Tile
        on={dark}
        icon={<MoonIcon size={17} />}
        title={t('controlcentre.darkMode')}
        subtitle={dark ? t('common.on') : t('common.off')}
        onToggle={() => lithe?.settings.set({ theme: dark ? 'light' : 'dark' })}
      />

      {power?.brightness !== null && power?.brightness !== undefined && (
        <Section title={t('controlcentre.display')}>
          <Slider
            label={t('controlcentre.brightness')}
            value={power.brightness}
            onChange={(v) => lithe?.power.setBrightness(v)}
            icon={<SunIcon size={16} />}
          />
        </Section>
      )}

      <Section title={t('controlcentre.sound')}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text hover:bg-hover disabled:opacity-40"
            disabled={!audio?.available}
            onClick={() => audio && lithe?.audio.setMuted(!audio.muted)}
            aria-label={audio?.muted ? t('controlcentre.unmute') : t('controlcentre.mute')}
            data-tip={audio?.muted ? t('controlcentre.unmute') : t('controlcentre.mute')}
          >
            {audio?.muted ? <SpeakerMutedIcon size={18} /> : <SpeakerIcon size={18} level={2} />}
          </button>
          <Slider
            label={t('controlcentre.volume')}
            value={audio?.muted ? 0 : (audio?.volume ?? 0)}
            disabled={!audio?.available}
            onChange={(v) => lithe?.audio.setVolume(v)}
          />
        </div>
        {!audio?.available && <p className="mt-1 text-[12px] text-muted">{t('controlcentre.sound.unavailable')}</p>}
      </Section>

      {power?.battery && (
        <div className="flex items-center justify-between rounded-[10px] bg-tile px-3 py-2">
          <span className="font-medium">{t('controlcentre.battery')}</span>
          <span className="flex items-center gap-2 text-muted tabular-nums">
            {power.battery.charging ? t('controlcentre.battery.charging') : ''} {power.battery.percent}%
            <BatteryIcon size={22} percent={power.battery.percent} charging={power.battery.charging} className="text-text" />
          </span>
        </div>
      )}
    </div>
  );
}

function Tile({
  on,
  icon,
  title,
  subtitle,
  onToggle,
  onOpen,
  disabled = false,
}: {
  on: boolean;
  icon: ReactNode;
  title: string;
  subtitle: string;
  onToggle?: () => void;
  onOpen?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className={`flex items-center gap-2 rounded-[12px] bg-tile p-2 ${disabled ? 'opacity-50' : ''}`}>
      <button
        type="button"
        disabled={disabled || !onToggle}
        onClick={onToggle}
        aria-pressed={on}
        aria-label={title}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
          on ? 'bg-accent text-on-accent' : 'bg-control text-text'
        }`}
      >
        {icon}
      </button>
      <button
        type="button"
        disabled={disabled || !onOpen}
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold leading-tight">{title}</span>
          <span className="block truncate text-[11px] leading-tight text-muted">{subtitle}</span>
        </span>
        {onOpen && !disabled && <ChevronRightIcon size={14} className="shrink-0 text-muted" />}
      </button>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-[12px] bg-tile px-3 pb-3 pt-2">
      <div className="mb-1.5 text-[12px] font-semibold">{title}</div>
      {children}
    </div>
  );
}

function DetailHeader({ title, onBack, right }: { title: string; onBack: () => void; right?: ReactNode }) {
  return (
    <div className="flex items-center gap-1 border-b border-line px-2 py-2">
      <button
        type="button"
        onClick={onBack}
        className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-hover"
        aria-label={t('common.back')}
      >
        <ChevronLeftIcon size={16} />
      </button>
      <span className="flex-1 text-[13px] font-semibold">{title}</span>
      {right}
    </div>
  );
}

// ------------------------------------------------------------------ Wi-Fi

function WifiView({ onBack }: { onBack: () => void }) {
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const [asking, setAsking] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ ssid: string; text: string } | null>(null);

  const connect = async (n: WifiNetwork, pw?: string) => {
    if (!lithe) return;
    setError(null);
    const res = await lithe.network.connect(n.ssid, pw);
    if (res.ok) {
      setAsking(null);
      setPassword('');
      return;
    }
    if (res.error === 'wrong-password') {
      setAsking(n.ssid);
      setError({ ssid: n.ssid, text: pw ? t('controlcentre.wifi.wrongPassword') : '' });
    } else {
      setError({
        ssid: n.ssid,
        text: res.error === 'unsupported' ? t('controlcentre.wifi.unsupported') : t('controlcentre.wifi.failed'),
      });
    }
  };

  const choose = (n: WifiNetwork) => {
    if (n.active || net?.connecting) return;
    if (n.secure && !n.known) {
      setAsking(asking === n.ssid ? null : n.ssid);
      setPassword('');
      setError(null);
    } else void connect(n);
  };

  return (
    <div className="flex max-h-[460px] flex-col">
      <DetailHeader
        title={t('controlcentre.wifi')}
        onBack={onBack}
        right={
          <Toggle
            label={t('controlcentre.wifi')}
            checked={!!net?.wifiEnabled}
            onChange={(v) => lithe?.network.setWifiEnabled(v)}
          />
        }
      />
      <div className="flex-1 overflow-y-auto p-1.5">
        {!net?.wifiEnabled ? (
          <p className="px-3 py-6 text-center text-muted">{t('controlcentre.wifi.off')}</p>
        ) : net.networks.length === 0 ? (
          <p className="flex items-center justify-center gap-2 px-3 py-6 text-muted">
            <Spinner /> {t('controlcentre.wifi.searching')}
          </p>
        ) : (
          net.networks.map((n) => (
            <div key={n.ssid}>
              <button
                type="button"
                onClick={() => choose(n)}
                className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left hover:bg-hover"
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                    n.active ? 'bg-accent text-on-accent' : 'bg-control'
                  }`}
                >
                  <WifiIcon size={15} level={wifiLevel(n.strength)} />
                </span>
                <span className="min-w-0 flex-1 truncate">{n.ssid}</span>
                {net.connecting === n.ssid ? (
                  <Spinner />
                ) : n.active ? (
                  <CheckIcon size={15} className="text-accent" />
                ) : n.secure ? (
                  <LockIcon size={13} className="text-muted" />
                ) : null}
              </button>
              {asking === n.ssid && (
                <form
                  className="flex flex-col gap-2 px-2.5 pb-2 pt-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (password) void connect(n, password);
                  }}
                >
                  <TextField
                    reveal
                    autoFocus
                    value={password}
                    invalid={!!error?.text && error.ssid === n.ssid}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('controlcentre.wifi.password')}
                    aria-label={t('controlcentre.wifi.password')}
                    style={error?.text && error.ssid === n.ssid ? { animation: 'lithe-shake 0.3s' } : undefined}
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button variant="plain" onClick={() => setAsking(null)}>
                      {t('common.cancel')}
                    </Button>
                    <Button variant="primary" type="submit" disabled={!password || net.connecting === n.ssid}>
                      {t('controlcentre.wifi.join')}
                    </Button>
                  </div>
                </form>
              )}
              {error?.ssid === n.ssid && error.text && (
                <p className="px-3 pb-2 text-[12px] text-danger">{error.text}</p>
              )}
            </div>
          ))
        )}
      </div>
      {net?.connection?.kind === 'wifi' && (
        <div className="border-t border-line p-1.5">
          <button
            type="button"
            onClick={() => lithe?.network.disconnect()}
            className="w-full rounded-[8px] px-2.5 py-1.5 text-left hover:bg-hover"
          >
            {t('controlcentre.wifi.disconnect', { name: net.connection.name })}
          </button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Bluetooth

function BluetoothView({ onBack }: { onBack: () => void }) {
  const bt = useTopic<BluetoothState | null>(lithe?.bluetooth, null);
  const [busy, setBusy] = useState<string | null>(null);

  const toggle = async (id: string, connected: boolean) => {
    if (!lithe || busy) return;
    setBusy(id);
    await (connected ? lithe.bluetooth.disconnect(id) : lithe.bluetooth.connect(id));
    setBusy(null);
  };

  return (
    <div className="flex max-h-[420px] flex-col">
      <DetailHeader
        title={t('controlcentre.bluetooth')}
        onBack={onBack}
        right={
          <Toggle
            label={t('controlcentre.bluetooth')}
            checked={!!bt?.powered}
            onChange={(v) => lithe?.bluetooth.setPowered(v)}
          />
        }
      />
      <div className="flex-1 overflow-y-auto p-1.5">
        {!bt?.powered ? (
          <p className="px-3 py-6 text-center text-muted">{t('controlcentre.bluetooth.off')}</p>
        ) : bt.devices.length === 0 ? (
          <p className="px-3 py-6 text-center text-muted">{t('controlcentre.bluetooth.none')}</p>
        ) : (
          bt.devices.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => void toggle(d.id, d.connected)}
              className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left hover:bg-hover"
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  d.connected ? 'bg-accent text-on-accent' : 'bg-control'
                }`}
              >
                <BluetoothIcon size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{d.name}</span>
                <span className="block text-[11px] text-muted">
                  {d.connected ? t('controlcentre.bluetooth.connected') : t('controlcentre.bluetooth.notConnected')}
                </span>
              </span>
              {busy === d.id && <Spinner />}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
