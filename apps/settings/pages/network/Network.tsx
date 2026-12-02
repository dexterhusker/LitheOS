import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { NetworkDetails, NetworkState, WifiNetwork } from '@shared/ipc';
import type { Navigate, SearchEntry } from '../../registry';
import { ConnectionEditor, NetworkMore, SEARCH as EXTRA_SEARCH } from './Extras';
import { Button } from '@shared/ui/Button';
import { Card, Row, SectionTitle } from '@shared/ui/Card';
import { CheckIcon, EthernetIcon, LockIcon, WifiIcon, WifiOffIcon, wifiLevel } from '@shared/ui/icons';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'network', label: 'settings.network', kw: 'settings.kw.network' },
  { page: 'connection', label: 'settings.network.details', kw: 'settings.kw.connection' },
  ...EXTRA_SEARCH,
];

export function NetworkPage({ navigate }: { navigate: Navigate }) {
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const [open, setOpen] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ ssid: string; text: string } | null>(null);

  useEffect(() => {
    lithe?.network.scan();
  }, []);

  if (!net?.available) {
    return (
      <Card>
        <Row icon={<WifiOffIcon size={20} />} label={t('controlcentre.unavailable')} description={t('settings.network.noManager')} />
      </Card>
    );
  }

  const connect = async (n: WifiNetwork, pw?: string) => {
    if (!lithe) return;
    setError(null);
    const res = await lithe.network.connect(n.ssid, pw);
    if (res.ok) {
      setOpen(null);
      setPassword('');
    } else if (res.error === 'wrong-password') {
      setOpen(n.ssid);
      if (pw) setError({ ssid: n.ssid, text: t('controlcentre.wifi.wrongPassword') });
    } else {
      setError({ ssid: n.ssid, text: res.error === 'unsupported' ? t('controlcentre.wifi.unsupported') : t('controlcentre.wifi.failed') });
    }
  };

  const c = net.connection;
  return (
    <>
      <Card>
        <Row
          icon={c?.kind === 'wifi' ? <WifiIcon size={20} level={wifiLevel(c.strength)} /> : c ? <EthernetIcon size={20} /> : <WifiOffIcon size={20} />}
          label={c ? (c.kind === 'ethernet' ? t('controlcentre.ethernet.connected') : c.name) : t('controlcentre.wifi.notConnected')}
          description={c?.ip ? t('settings.network.ip', { ip: c.ip }) : undefined}
          onClick={c ? () => navigate('connection') : undefined}
        />
      </Card>

      {net.wifiAvailable && (
        <>
          <SectionTitle>{t('controlcentre.wifi')}</SectionTitle>
          <Card>
            <Row icon={<WifiIcon size={20} />} label={t('controlcentre.wifi')}>
              <Toggle label={t('controlcentre.wifi')} checked={net.wifiEnabled} onChange={(v) => lithe?.network.setWifiEnabled(v)} />
            </Row>
            {net.wifiEnabled &&
              (net.networks.length === 0 ? (
                <div className="flex items-center gap-2 px-4 py-4 text-[13px] text-muted">
                  <Spinner /> {t('controlcentre.wifi.searching')}
                </div>
              ) : (
                net.networks.map((n) => (
                  <div key={n.ssid}>
                    <Row
                      icon={<WifiIcon size={20} level={wifiLevel(n.strength)} />}
                      label={
                        <span className="flex items-center gap-1.5">
                          {n.ssid}
                          {n.secure && <LockIcon size={12} className="text-muted" />}
                        </span>
                      }
                      description={n.active ? t('settings.network.connected') : n.known ? t('settings.network.saved') : undefined}
                    >
                      {net.connecting === n.ssid ? (
                        <Spinner />
                      ) : n.active ? (
                        <CheckIcon size={16} className="text-accent" />
                      ) : (
                        <Button
                          variant="primary"
                          onClick={() => {
                            if (n.secure && !n.known) {
                              setOpen(open === n.ssid ? null : n.ssid);
                              setPassword('');
                              setError(null);
                            } else void connect(n);
                          }}
                        >
                          {t('settings.network.connect')}
                        </Button>
                      )}
                      {n.known && (
                        <Button variant="plain" onClick={() => lithe?.network.forget(n.ssid)}>
                          {t('settings.network.forget')}
                        </Button>
                      )}
                    </Row>
                    {open === n.ssid && (
                      <form
                        className="flex items-start gap-2 px-4 pb-3 pl-[60px]"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (password) void connect(n, password);
                        }}
                      >
                        <div className="flex-1">
                          <TextField
                            reveal
                            autoFocus
                            value={password}
                            invalid={error?.ssid === n.ssid}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={t('controlcentre.wifi.password')}
                            aria-label={t('controlcentre.wifi.password')}
                          />
                          {error?.ssid === n.ssid && <p className="mt-1 text-[12px] text-danger">{error.text}</p>}
                        </div>
                        <Button variant="primary" type="submit" disabled={!password || net.connecting === n.ssid}>
                          {t('controlcentre.wifi.join')}
                        </Button>
                      </form>
                    )}
                    {open !== n.ssid && error?.ssid === n.ssid && (
                      <p className="px-4 pb-3 pl-[60px] text-[12px] text-danger">{error.text}</p>
                    )}
                  </div>
                ))
              ))}
          </Card>
        </>
      )}
      <NetworkMore navigate={navigate} />
    </>
  );
}

/** Settings → Network → the current connection: addresses, speed, hardware. */
export function ConnectionPage() {
  const net = useTopic<NetworkState | null>(lithe?.network, null);
  const [details, setDetails] = useState<NetworkDetails | null | undefined>(undefined);
  const conn = net?.connection;
  // read again whenever the connection changes (new address, other network...)
  const key = conn ? `${conn.kind}:${conn.name}:${conn.ip}` : '';
  useEffect(() => {
    let live = true;
    void lithe?.network.details().then((d) => live && setDetails(d));
    return () => {
      live = false;
    };
  }, [key]);

  if (details === undefined) {
    return (
      <div className="flex items-center gap-2 px-1 py-4 text-[13px] text-muted">
        <Spinner />
      </div>
    );
  }
  if (!details || !conn) {
    return (
      <Card>
        <Row icon={<WifiOffIcon size={20} />} label={t('controlcentre.wifi.notConnected')} />
      </Card>
    );
  }

  const wifi = details.kind === 'wifi';
  const rows: [string, string | null][] = [
    [t('settings.network.type'), t(wifi ? 'controlcentre.wifi' : details.kind === 'ethernet' ? 'settings.network.type.ethernet' : 'settings.network.type.other')],
    [t('settings.network.name'), details.name],
    ...(wifi
      ? ([
          [t('settings.network.security'), details.security === 'open' ? t('settings.network.security.open') : (details.security ?? null)],
          [t('settings.network.band'), details.band ? t('settings.network.bandValue', { ghz: details.band }) : null],
          [t('settings.network.signal'), details.signal !== undefined ? `${details.signal}%` : null],
        ] as [string, string | null][])
      : []),
    [t('settings.network.speed'), details.speed ? t('settings.network.speedValue', { speed: details.speed }) : null],
  ];
  // one address per line
  const addresses: [string, string | null][] = [
    [t('settings.network.ipv4'), details.ipv4.join('\n') || null],
    [t('settings.network.gateway'), details.gateway],
    [t('settings.network.dns'), details.dns.join('\n') || null],
    [t('settings.network.ipv6'), details.ipv6.join('\n') || null],
  ];
  const hardware: [string, string | null][] = [
    [t('settings.network.interface'), details.device || null],
    [t('settings.network.mac'), details.mac],
  ];

  const table = (list: [string, string | null][]) => (
    <Card>
      {list
        .filter(([, v]) => v)
        .map(([label, value]) => (
          <div key={label} className="flex min-h-[44px] items-start gap-4 px-4 py-3 text-[13px]">
            <span className="w-[180px] shrink-0 text-muted">{label}</span>
            <span className="min-w-0 flex-1 whitespace-pre-line break-all text-text [user-select:text]">{value}</span>
          </div>
        ))}
    </Card>
  );

  return (
    <>
      <Card>
        <Row
          icon={wifi ? <WifiIcon size={20} level={wifiLevel(conn.strength)} /> : <EthernetIcon size={20} />}
          label={wifi ? details.name : t('controlcentre.ethernet.connected')}
          description={details.ipv4[0] ? t('settings.network.ip', { ip: details.ipv4[0].split('/')[0]! }) : undefined}
        >
          {wifi && <Button onClick={() => lithe?.network.disconnect()}>{t('settings.network.disconnect')}</Button>}
        </Row>
      </Card>
      <SectionTitle>{t('settings.network.properties')}</SectionTitle>
      {table(rows)}
      <SectionTitle>{t('settings.network.addresses')}</SectionTitle>
      {table(addresses)}
      <SectionTitle>{t('settings.network.hardware')}</SectionTitle>
      {table(hardware)}
      <ConnectionEditor />
    </>
  );
}
