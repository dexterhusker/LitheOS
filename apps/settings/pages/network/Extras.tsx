import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, tn, type TranslationKey } from '@shared/i18n';
import type { ConnectionSettings, NetProfiles } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Disclosure, Note, Row, SectionTitle } from '@shared/ui/Card';
import { EthernetIcon, GlobeIcon, HotspotIcon, ShieldIcon, WifiIcon } from '@shared/ui/icons';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, PageLink } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'network', anchor: 'saved-networks', label: 'settings.net.saved', kw: 'settings.kw.savedNetworks' },
  { page: 'network', anchor: 'hidden-network', label: 'settings.net.hidden' },
  { page: 'connection', anchor: 'ip-settings', label: 'settings.net.ip', kw: 'settings.kw.staticIp' },
  { page: 'connection', anchor: 'metered', label: 'settings.net.metered', desc: 'settings.net.metered.desc' },
  { page: 'connection', anchor: 'mac', label: 'settings.net.mac', kw: 'settings.kw.mac' },
];

const EMPTY: NetProfiles = { connections: [], hotspot: null, apCapable: false };
export const useProfiles = () => useTopic<NetProfiles>(lithe?.network.profiles, EMPTY);

/** Network hub: the other pages (VPN, DNS, hotspot, firewall) and the saved networks. */
export function NetworkMore({ navigate }: { navigate: Navigate }) {
  const p = useProfiles();
  const vpns = p.connections.filter((c) => c.type === 'vpn' || c.type === 'wireguard');
  const saved = p.connections.filter((c) => c.type === 'wifi');
  const [hidden, setHidden] = useState({ open: false, ssid: '', password: '', error: false, busy: false });

  return (
    <>
      <SectionTitle>{t('settings.net.more')}</SectionTitle>
      <Card>
        <PageLink icon={<ShieldIcon size={20} />} label={t('settings.page.vpn')} description={vpns.find((v) => v.active)?.id ?? (vpns.length ? tn('settings.net.vpnCount', vpns.length) : t('settings.net.vpnNone'))} onClick={() => navigate('vpn')} />
        <PageLink icon={<GlobeIcon size={20} />} label={t('settings.page.dnsProxy')} description={t('settings.hub.dnsProxy')} onClick={() => navigate('dns-proxy')} />
        {p.apCapable && <PageLink icon={<HotspotIcon size={20} />} label={t('settings.page.hotspot')} description={p.hotspot?.active ? t('settings.net.hotspotOn', { name: p.hotspot.ssid }) : t('settings.hub.hotspot')} onClick={() => navigate('hotspot')} />}
        <PageLink icon={<ShieldIcon size={20} />} label={t('settings.page.firewall')} description={t('settings.hub.firewall')} onClick={() => navigate('firewall')} />
      </Card>

      <SectionTitle anchor="saved-networks">{t('settings.net.saved')}</SectionTitle>
      <Card>
        {saved.length === 0 && <Row label={t('settings.net.saved.none')} />}
        {saved.map((c) => (
          <Row key={c.uuid} icon={<WifiIcon size={20} />} label={c.id} description={c.active ? t('settings.network.connected') : undefined}>
            <Button variant="plain" onClick={() => void lithe?.network.forgetProfile(c.uuid)}>
              {t('settings.network.forget')}
            </Button>
          </Row>
        ))}
        <Row label={t('settings.net.hidden')} description={t('settings.net.hidden.desc')} anchor="hidden-network">
          <Button onClick={() => setHidden({ ...hidden, open: !hidden.open })}>{t('settings.net.hidden.join')}</Button>
        </Row>
        {hidden.open && (
          <form
            className="lithe-row flex items-start gap-2 px-4 py-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setHidden({ ...hidden, busy: true, error: false });
              const ok = await lithe!.network.connectHidden(hidden.ssid.trim(), hidden.password);
              setHidden(ok ? { open: false, ssid: '', password: '', error: false, busy: false } : { ...hidden, busy: false, error: true });
            }}
          >
            <TextField value={hidden.ssid} onChange={(e) => setHidden({ ...hidden, ssid: e.target.value })} placeholder={t('settings.net.hidden.name')} aria-label={t('settings.net.hidden.name')} autoFocus />
            <TextField reveal value={hidden.password} onChange={(e) => setHidden({ ...hidden, password: e.target.value })} placeholder={t('controlcentre.wifi.password')} aria-label={t('controlcentre.wifi.password')} invalid={hidden.error} />
            <Button variant="primary" type="submit" disabled={!hidden.ssid.trim() || hidden.busy}>
              {t('controlcentre.wifi.join')}
            </Button>
          </form>
        )}
        {hidden.error && <ErrorLine>{t('controlcentre.wifi.failed')}</ErrorLine>}
      </Card>
    </>
  );
}

/** The current connection's own settings: addresses, metered, MAC address. */
export function ConnectionEditor() {
  const p = useProfiles();
  const conn = p.connections.find((c) => c.active && (c.type === 'wifi' || c.type === 'ethernet'));
  const [cs, setCs] = useState<ConnectionSettings | null>(null);
  const [draft, setDraft] = useState<ConnectionSettings['ipv4'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setCs(null);
    setDraft(null);
    if (conn) void lithe?.network.getSettings(conn.uuid).then(setCs);
  }, [conn?.uuid]);
  if (!conn || !cs) return null;
  const save = async (patch: Partial<ConnectionSettings>) => {
    setError(null);
    const ok = await lithe!.network.updateSettings(cs.uuid, patch);
    if (!ok) setError(t('settings.net.saveFailed'));
    setCs(await lithe!.network.getSettings(cs.uuid));
  };
  const v4 = draft ?? cs.ipv4;

  return (
    <>
      <SectionTitle anchor="ip-settings">{t('settings.net.ip')}</SectionTitle>
      <Card>
        <Row icon={conn.type === 'wifi' ? <WifiIcon size={20} /> : <EthernetIcon size={20} />} label={t('settings.net.ipv4')} description={t('settings.net.ip.desc')}>
          <Segmented
            label={t('settings.net.ipv4')}
            value={v4.method}
            onChange={(method) => setDraft({ ...v4, method })}
            options={[
              { value: 'auto', label: t('settings.net.ip.auto') },
              { value: 'manual', label: t('settings.net.ip.manual') },
            ]}
          />
        </Row>
        {v4.method === 'manual' && (
          <>
            <Row label={t('settings.network.ipv4')}>
              <TextField value={v4.address} onChange={(e) => setDraft({ ...v4, address: e.target.value })} placeholder="192.168.1.50" aria-label={t('settings.network.ipv4')} className="w-[160px]" />
              <span className="text-muted">/</span>
              <TextField value={String(v4.prefix)} onChange={(e) => setDraft({ ...v4, prefix: Number(e.target.value) || 24 })} aria-label={t('settings.net.prefix')} className="w-[56px]" />
            </Row>
            <Row label={t('settings.network.gateway')}>
              <TextField value={v4.gateway} onChange={(e) => setDraft({ ...v4, gateway: e.target.value })} placeholder="192.168.1.1" aria-label={t('settings.network.gateway')} className="w-[160px]" />
            </Row>
          </>
        )}
        <Row label={t('settings.network.dns')} description={t('settings.net.dns.desc')}>
          <TextField
            value={v4.dns.join(', ')}
            onChange={(e) => setDraft({ ...v4, dns: e.target.value.split(/[,\s]+/).filter(Boolean), ignoreAutoDns: e.target.value.trim() !== '' })}
            placeholder={t('settings.net.dns.auto')}
            aria-label={t('settings.network.dns')}
            className="w-[240px]"
          />
        </Row>
        {draft && (
          <Row label={t('settings.dsp.pending')}>
            <Button onClick={() => setDraft(null)}>{t('common.cancel')}</Button>
            <Button
              variant="primary"
              onClick={() => {
                const d = draft;
                setDraft(null);
                void save({ ipv4: d });
              }}
            >
              {t('settings.net.apply')}
            </Button>
          </Row>
        )}
        <Row label={t('settings.net.metered')} description={t('settings.net.metered.desc')} anchor="metered">
          <Toggle label={t('settings.net.metered')} checked={cs.metered === 'yes'} onChange={(on) => void save({ metered: on ? 'yes' : 'no' })} />
        </Row>
        <Disclosure description={t('settings.net.advanced.desc')}>
          <Row label={t('settings.net.mac')} description={t('settings.net.mac.desc')} anchor="mac">
            <Select
              label={t('settings.net.mac')}
              value={cs.mac === 'permanent' ? 'default' : cs.mac}
              onChange={(mac) => void save({ mac })}
              options={(['default', 'stable', 'random'] as const).map((m) => ({ value: m, label: t(`settings.net.mac.${m}` as TranslationKey) }))}
            />
          </Row>
          <Row label={t('settings.net.ipv6')}>
            <Toggle label={t('settings.net.ipv6')} checked={cs.ipv6.method !== 'disabled'} onChange={(on) => void save({ ipv6: { method: on ? 'auto' : 'disabled' } })} />
          </Row>
          <Row label={t('settings.net.autoconnect')}>
            <Toggle label={t('settings.net.autoconnect')} checked={cs.autoconnect} onChange={(autoconnect) => void save({ autoconnect })} />
          </Row>
        </Disclosure>
        <ErrorLine>{error}</ErrorLine>
      </Card>
      <Note>{t('settings.net.reconnectNote')}</Note>
    </>
  );
}
