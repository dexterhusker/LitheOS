import { useEffect, useState } from 'react';
import { t, type TranslationKey } from '@shared/i18n';
import type { ConnectionSettings, Settings } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { ErrorLine, FeatureGate, setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';
import { useProfiles } from './Extras';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'dns-proxy', label: 'settings.page.dnsProxy', kw: 'settings.kw.dns' },
  { page: 'dns-proxy', anchor: 'dns', label: 'settings.dns.provider', kw: 'settings.kw.dnsProvider' },
  { page: 'dns-proxy', anchor: 'dot', label: 'settings.dns.dot', desc: 'settings.dns.dot.desc', kw: 'settings.kw.dot' },
  { page: 'dns-proxy', anchor: 'proxy', label: 'settings.proxy', kw: 'settings.kw.proxy' },
];

/** Well-known DNS services: IPv4 and IPv6 addresses. */
const PROVIDERS: Record<string, string[]> = {
  cloudflare: ['1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001'],
  quad9: ['9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9'],
  adguard: ['94.140.14.14', '94.140.15.15', '2a10:50c0::ad1:ff', '2a10:50c0::ad2:ff'],
  mullvad: ['194.242.2.2', '2a07:e340::2'],
};

function providerOf(dns: string[]): string {
  if (!dns.length) return 'auto';
  for (const [k, v] of Object.entries(PROVIDERS)) if (dns.every((x) => v.includes(x))) return k;
  return 'custom';
}

export function DnsProxyPage() {
  const s = useSettings();
  const p = useProfiles();
  const conn = p.connections.find((c) => c.active && (c.type === 'wifi' || c.type === 'ethernet'));
  const [cs, setCs] = useState<ConnectionSettings | null>(null);
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (conn) void lithe?.network.getSettings(conn.uuid).then((x) => {
      setCs(x);
      if (x && providerOf(x.ipv4.dns) === 'custom') setCustom(x.ipv4.dns.join(', '));
    });
  }, [conn?.uuid]);

  const setDns = async (dns: string[]) => {
    if (!cs) return;
    setError(null);
    const ok = await lithe!.network.updateSettings(cs.uuid, { ipv4: { ...cs.ipv4, dns, ignoreAutoDns: dns.length > 0 } });
    if (!ok) setError(t('settings.net.saveFailed'));
    setCs(await lithe!.network.getSettings(cs.uuid));
  };
  const provider = cs ? providerOf(cs.ipv4.dns) : 'auto';
  const proxy = s.network.proxy;
  const setProxy = (patch: Partial<Settings['network']['proxy']>) => setSettings({ network: { proxy: { ...proxy, ...patch } } });

  return (
    <>
      <SectionTitle anchor="dns">{t('settings.dns')}</SectionTitle>
      <Card>
        {!conn || !cs ? (
          <Row label={t('settings.dns.noConnection')} />
        ) : (
          <>
            <Row label={t('settings.dns.provider')} description={t('settings.dns.provider.desc', { name: conn.id })}>
              <Select
                label={t('settings.dns.provider')}
                value={provider}
                onChange={(v) => {
                  if (v === 'auto') void setDns([]);
                  else if (v !== 'custom') void setDns(PROVIDERS[v]!);
                  else setCustom(cs.ipv4.dns.join(', '));
                }}
                options={['auto', 'cloudflare', 'quad9', 'adguard', 'mullvad', 'custom'].map((v) => ({ value: v, label: t(`settings.dns.p.${v}` as TranslationKey) }))}
              />
            </Row>
            {(provider === 'custom' || custom) && (
              <Row label={t('settings.dns.custom')} description={t('settings.dns.custom.desc')}>
                <TextField value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="1.1.1.1, 8.8.8.8" aria-label={t('settings.dns.custom')} className="w-[220px]" />
                <Button onClick={() => void setDns(custom.split(/[,\s]+/).filter(Boolean))}>{t('settings.net.apply')}</Button>
              </Row>
            )}
          </>
        )}
        <ErrorLine>{error}</ErrorLine>
      </Card>

      <SectionTitle anchor="dot">{t('settings.dns.dot')}</SectionTitle>
      <FeatureGate feature="dot" title={t('settings.dns.dot')} description={t('settings.dns.dot.install')}>
        <Card>
          <Row label={t('settings.dns.dot')} description={t('settings.dns.dot.desc')}>
            <Segmented
              label={t('settings.dns.dot')}
              value={String(cs ? Math.max(0, cs.dnsOverTls) : 0)}
              onChange={(v) => {
                if (!cs) return;
                void lithe!.network.updateSettings(cs.uuid, { dnsOverTls: Number(v) }).then(async () => setCs(await lithe!.network.getSettings(cs.uuid)));
              }}
              options={[
                { value: '0', label: t('common.off') },
                { value: '1', label: t('settings.dns.dot.opportunistic') },
                { value: '2', label: t('settings.dns.dot.strict') },
              ]}
            />
          </Row>
        </Card>
      </FeatureGate>
      <Note>{t('settings.dns.dot.note')}</Note>

      <SectionTitle anchor="proxy">{t('settings.proxy')}</SectionTitle>
      <Card>
        <Row label={t('settings.proxy')} description={t('settings.proxy.desc')}>
          <Segmented
            label={t('settings.proxy')}
            value={proxy.mode}
            onChange={(mode) => setProxy({ mode })}
            options={(['off', 'auto', 'manual'] as const).map((m) => ({ value: m, label: t(`settings.proxy.${m}` as TranslationKey) }))}
          />
        </Row>
        {proxy.mode === 'auto' && (
          <Row label={t('settings.proxy.pac')}>
            <TextField defaultValue={proxy.pac} onBlur={(e) => setProxy({ pac: e.target.value.trim() })} placeholder="http://wpad/wpad.dat" aria-label={t('settings.proxy.pac')} className="w-[300px]" />
          </Row>
        )}
        {proxy.mode === 'manual' &&
          (['http', 'https', 'socks'] as const).map((k) => (
            <Row key={k} label={t(`settings.proxy.${k}` as TranslationKey)}>
              <TextField defaultValue={proxy[k]} onBlur={(e) => setProxy({ [k]: e.target.value.trim() })} placeholder="proxy.example.org:3128" aria-label={t(`settings.proxy.${k}` as TranslationKey)} className="w-[260px]" />
            </Row>
          ))}
        {proxy.mode === 'manual' && (
          <Row label={t('settings.proxy.ignore')}>
            <TextField defaultValue={proxy.ignore} onBlur={(e) => setProxy({ ignore: e.target.value.trim() })} aria-label={t('settings.proxy.ignore')} className="w-[260px]" />
          </Row>
        )}
      </Card>
      <Note>{t('settings.proxy.note')}</Note>
    </>
  );
}
