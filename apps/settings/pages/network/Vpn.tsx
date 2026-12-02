import { useState } from 'react';
import { t } from '@shared/i18n';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { PlusIcon, ShieldIcon } from '@shared/ui/icons';
import { Badge } from '@shared/ui/Pills';
import { Toggle } from '@shared/ui/Toggle';
import { Checkbox } from '@shared/ui/Pills';
import { bytes, ErrorLine, FeatureGate } from '../../components';
import type { SearchEntry } from '../../registry';
import { useProfiles } from './Extras';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'vpn', label: 'settings.page.vpn', kw: 'settings.kw.vpn' },
  { page: 'vpn', anchor: 'vpn-import', label: 'settings.vpn.import', desc: 'settings.vpn.import.desc' },
  { page: 'vpn', anchor: 'vpn-auto', label: 'settings.vpn.auto', desc: 'settings.vpn.auto.desc' },
];

export function VpnPage() {
  const p = useProfiles();
  const vpns = p.connections.filter((c) => c.type === 'vpn' || c.type === 'wireguard');
  const wifis = p.connections.filter((c) => c.type === 'wifi');
  const [error, setError] = useState<string | null>(null);
  const [needsOpenvpn, setNeedsOpenvpn] = useState(false);

  const importFile = async () => {
    setError(null);
    const r = await lithe!.network.importVpn();
    if (r === 'failed') setError(t('settings.vpn.import.failed'));
    setNeedsOpenvpn(r === 'needs-openvpn');
  };

  /** "Always use this VPN on that Wi-Fi": the VPN starts with the network (secondaries). */
  const toggleAuto = async (wifiUuid: string, vpnUuid: string, on: boolean) => {
    const cs = await lithe!.network.getSettings(wifiUuid);
    const now = p.connections.find((c) => c.uuid === wifiUuid)?.secondaries ?? [];
    const next = on ? [...new Set([...now, vpnUuid])] : now.filter((x) => x !== vpnUuid);
    if (cs) await lithe!.network.updateSettings(wifiUuid, { secondaries: next });
  };

  return (
    <>
      <Card>
        {vpns.length === 0 && <Row icon={<ShieldIcon size={20} />} label={t('settings.vpn.none')} description={t('settings.vpn.none.desc')} />}
        {vpns.map((v) => (
          <Row
            key={v.uuid}
            icon={<ShieldIcon size={20} />}
            label={v.id}
            description={v.active ? t('settings.vpn.traffic', { rx: bytes(v.rx), tx: bytes(v.tx) }) : t('settings.vpn.off')}
            badge={<Badge>{v.type === 'wireguard' ? 'WireGuard' : 'OpenVPN'}</Badge>}
          >
            <Button variant="plain" onClick={() => void lithe?.network.forgetProfile(v.uuid)}>
              {t('settings.network.forget')}
            </Button>
            <Toggle label={v.id} checked={v.active} onChange={(on) => void lithe?.network.setActive(v.uuid, on)} />
          </Row>
        ))}
        <Row label={t('settings.vpn.import')} description={t('settings.vpn.import.desc')} anchor="vpn-import">
          <Button onClick={() => void importFile()}>
            <PlusIcon size={14} />
            {t('settings.vpn.import.button')}
          </Button>
        </Row>
        <ErrorLine>{error}</ErrorLine>
      </Card>
      {needsOpenvpn && (
        <>
          <div className="h-3" />
          <FeatureGate feature="openvpn" title={t('settings.vpn.openvpn')} description={t('settings.vpn.openvpn.desc')}>
            <Note>{t('settings.vpn.openvpn.ready')}</Note>
          </FeatureGate>
        </>
      )}

      {vpns.length > 0 && wifis.length > 0 && (
        <>
          <SectionTitle anchor="vpn-auto">{t('settings.vpn.auto')}</SectionTitle>
          <Card>
            {wifis.map((w) => (
              <div key={w.uuid} className="lithe-row flex flex-col gap-1.5 px-4 py-3">
                <span className="text-[13px]">{w.id}</span>
                <div className="flex flex-wrap gap-4">
                  {vpns.map((v) => (
                    <Checkbox key={v.uuid} label={v.id} checked={w.secondaries.includes(v.uuid)} onChange={(on) => void toggleAuto(w.uuid, v.uuid, on)} />
                  ))}
                </div>
              </div>
            ))}
          </Card>
          <Note>{t('settings.vpn.auto.desc')}</Note>
        </>
      )}
    </>
  );
}
