import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { BluetoothDevice, BluetoothState, BtAudio, InputState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Row, SectionTitle } from '@shared/ui/Card';
import { BatteryIcon, BluetoothIcon, GamepadIcon, KeyboardIcon, MouseIcon, PrinterIcon } from '@shared/ui/icons';
import { Badge } from '@shared/ui/Pills';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { PageLink } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';
import { Spinner } from '@shared/ui/Spinner';
import { Toggle } from '@shared/ui/Toggle';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'bluetooth', label: 'settings.devices', kw: 'settings.kw.bluetooth' },
  { page: 'bluetooth', anchor: 'bt-name', label: 'settings.bt.name', desc: 'settings.bt.name.desc' },
];

/** A headset's sound mode: music (A2DP, with its codec) or calls (with the microphone). */
function AudioProfile({ d }: { d: BluetoothDevice }) {
  const [audio, setAudio] = useState<BtAudio | null>(null);
  useEffect(() => {
    if (d.connected && d.kind.startsWith('audio')) void lithe?.bluetooth.audio(d.address).then(setAudio);
  }, [d.connected, d.address, d.kind]);
  if (!audio || audio.profiles.length < 2) return null;
  return (
    <Select
      label={t('settings.bt.profile')}
      value={audio.active}
      onChange={(profile) => void lithe?.bluetooth.setAudioProfile(audio.card, profile).then((ok) => ok && setAudio({ ...audio, active: profile }))}
      options={audio.profiles.filter((p) => p.name !== 'off').map((p) => ({ value: p.name, label: p.description }))}
    />
  );
}

function DeviceIcon({ d }: { d: BluetoothDevice }) {
  if (d.kind.startsWith('input-mouse') || d.kind.startsWith('input-tablet')) return <MouseIcon size={20} />;
  if (d.kind.startsWith('input-keyboard')) return <KeyboardIcon size={20} />;
  if (d.kind.startsWith('input-gaming')) return <GamepadIcon size={20} />;
  return <BluetoothIcon size={20} />;
}

/** Bluetooth & Devices: the other device pages, then Bluetooth itself. */
export function BluetoothPage({ navigate }: { navigate: Navigate }) {
  const input = useTopic<InputState | null>(lithe?.input, null);
  return (
    <>
      <Card>
        <PageLink icon={<MouseIcon size={20} />} label={t('settings.page.mouse')} description={input?.touchpad ? t('settings.hub.mouseTouchpad') : t('settings.hub.mouse')} onClick={() => navigate('mouse-touchpad')} />
        <PageLink icon={<KeyboardIcon size={20} />} label={t('settings.page.keyboard')} description={t('settings.hub.keyboard')} onClick={() => navigate('keyboard-hw')} />
        <PageLink icon={<PrinterIcon size={20} />} label={t('settings.page.printers')} description={t('settings.hub.printers')} onClick={() => navigate('printers')} />
        <PageLink icon={<GamepadIcon size={20} />} label={t('settings.page.controllers')} description={t('settings.hub.controllers')} onClick={() => navigate('controllers')} />
      </Card>
      <SectionTitle>{t('controlcentre.bluetooth')}</SectionTitle>
      <BluetoothCards />
    </>
  );
}

function BluetoothCards() {
  const bt = useTopic<BluetoothState | null>(lithe?.bluetooth, null);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  // stop looking for devices when leaving the page
  useEffect(() => () => lithe?.bluetooth.setDiscovering(false), []);

  if (!bt?.available) {
    return (
      <Card>
        <Row icon={<BluetoothIcon size={20} />} label={t('controlcentre.bluetooth.noAdapter')} />
      </Card>
    );
  }

  const run = async (id: string, action: () => Promise<boolean>) => {
    setBusy(id);
    setFailed(null);
    if (!(await action())) setFailed(id);
    setBusy(null);
  };

  return (
    <>
      <Card>
        <Row icon={<BluetoothIcon size={20} />} label={t('controlcentre.bluetooth')} description={bt.powered ? t('settings.bluetooth.visible') : undefined}>
          <Toggle label={t('controlcentre.bluetooth')} checked={bt.powered} onChange={(v) => lithe?.bluetooth.setPowered(v)} />
        </Row>
      </Card>

      {bt.powered && (
        <>
          <SectionTitle>{t('settings.bluetooth.myDevices')}</SectionTitle>
          <Card>
            {bt.devices.length === 0 && <Row label={t('controlcentre.bluetooth.none')} />}
            {bt.devices.map((d) => (
              <Row
                key={d.id}
                icon={<DeviceIcon d={d} />}
                label={d.name}
                badge={
                  d.battery !== null ? (
                    <Badge tone={d.battery <= 20 ? 'warning' : 'neutral'}>
                      <BatteryIcon size={14} percent={d.battery} /> {d.battery}%
                    </Badge>
                  ) : undefined
                }
                description={
                  failed === d.id
                    ? t('settings.bluetooth.failed')
                    : d.connected
                      ? t('controlcentre.bluetooth.connected')
                      : t('controlcentre.bluetooth.notConnected')
                }
              >
                {busy === d.id ? (
                  <Spinner />
                ) : (
                  <>
                    <AudioProfile d={d} />
                    <Button onClick={() => void run(d.id, () => (d.connected ? lithe!.bluetooth.disconnect(d.id) : lithe!.bluetooth.connect(d.id)))}>
                      {d.connected ? t('settings.bluetooth.disconnect') : t('settings.bluetooth.connect')}
                    </Button>
                    <Button variant="plain" onClick={() => void run(d.id, () => lithe!.bluetooth.remove(d.id))}>
                      {t('settings.bluetooth.remove')}
                    </Button>
                  </>
                )}
              </Row>
            ))}
          </Card>

          <Card>
            <Row label={t('settings.bt.name')} description={t('settings.bt.name.desc')} anchor="bt-name">
              <TextField
                value={name ?? bt.name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => {
                  if (name !== null && name.trim() && name !== bt.name) void lithe?.bluetooth.setName(name.trim());
                  setName(null);
                }}
                maxLength={60}
                aria-label={t('settings.bt.name')}
                className="w-[200px]"
              />
            </Row>
          </Card>

          <SectionTitle>{t('settings.bluetooth.add')}</SectionTitle>
          <Card>
            <Row label={bt.discovering ? t('settings.bluetooth.searching') : t('settings.bluetooth.addHint')}>
              {bt.discovering && <Spinner />}
              <Button variant={bt.discovering ? 'secondary' : 'primary'} onClick={() => lithe?.bluetooth.setDiscovering(!bt.discovering)}>
                {bt.discovering ? t('settings.bluetooth.stop') : t('settings.bluetooth.search')}
              </Button>
            </Row>
            {bt.nearby.map((d) => (
              <Row key={d.id} icon={<BluetoothIcon size={20} />} label={d.name} description={failed === d.id ? t('settings.bluetooth.failed') : undefined}>
                {busy === d.id ? (
                  <Spinner />
                ) : (
                  <Button variant="primary" onClick={() => void run(d.id, () => lithe!.bluetooth.pair(d.id))}>
                    {t('settings.bluetooth.pair')}
                  </Button>
                )}
              </Row>
            ))}
          </Card>
        </>
      )}
    </>
  );
}
