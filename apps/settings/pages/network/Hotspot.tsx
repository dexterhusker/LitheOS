import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { t } from '@shared/i18n';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row } from '@shared/ui/Card';
import { HotspotIcon } from '@shared/ui/icons';
import { Segmented } from '@shared/ui/Segmented';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine } from '../../components';
import type { SearchEntry } from '../../registry';
import { useProfiles } from './Extras';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [{ page: 'hotspot', label: 'settings.page.hotspot', kw: 'settings.kw.hotspot' }];

/** Wi-Fi joining code (phones' cameras read it): WIFI:T:WPA;S:name;P:password;; */
const wifiCode = (ssid: string, pw: string) => {
  const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:WPA;S:${esc(ssid)};P:${esc(pw)};;`;
};

/** A random password that is easy to type: four groups of four letters and digits. */
const randomPassword = () => {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  const a = new Uint32Array(16);
  crypto.getRandomValues(a);
  return [...a].map((n, i) => chars[n % chars.length]! + (i % 4 === 3 && i < 15 ? '-' : '')).join('');
};

export function HotspotPage() {
  const p = useProfiles();
  const h = p.hotspot;
  const [ssid, setSsid] = useState(h?.ssid || 'LitheOS');
  const [password, setPassword] = useState(() => randomPassword());
  const [band, setBand] = useState<'2.4' | '5'>(h?.band ?? '2.4');
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const on = !!h?.active;
  /** Started from this page: its password is known here (for the code). */
  const [started, setStarted] = useState(false);

  useEffect(() => {
    if (!on || !started) return setQr(null);
    QRCode.toString(wifiCode(h!.ssid, password), { type: 'svg', margin: 1, color: { dark: '#000000', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [on, started, h?.ssid, password]);

  if (!p.apCapable) {
    return (
      <Card>
        <Row icon={<HotspotIcon size={20} />} label={t('settings.hs.unsupported')} description={t('settings.hs.unsupported.desc')} />
      </Card>
    );
  }

  const toggle = async (want: boolean) => {
    setError(null);
    const ok = await lithe!.network.hotspot(want, ssid.trim(), password, band);
    if (!ok) setError(want ? t('settings.hs.failed') : t('settings.failed'));
    setStarted(ok && want);
  };

  return (
    <>
      <Card>
        <Row icon={<HotspotIcon size={20} />} label={t('settings.page.hotspot')} description={on ? t('settings.net.hotspotOn', { name: h!.ssid }) : t('settings.hs.desc')}>
          <Toggle label={t('settings.page.hotspot')} checked={on} onChange={(v) => void toggle(v)} disabled={!on && (ssid.trim().length === 0 || password.length < 8)} />
        </Row>
        <Row label={t('settings.hs.name')}>
          <TextField value={ssid} maxLength={32} disabled={on} onChange={(e) => setSsid(e.target.value)} aria-label={t('settings.hs.name')} className="w-[200px]" />
        </Row>
        <Row label={t('controlcentre.wifi.password')} description={password.length < 8 ? t('settings.hs.passwordShort') : undefined}>
          <TextField reveal value={password} maxLength={63} disabled={on} onChange={(e) => setPassword(e.target.value)} aria-label={t('controlcentre.wifi.password')} className="w-[200px]" />
          <Button disabled={on} onClick={() => setPassword(randomPassword())}>
            {t('settings.hs.newPassword')}
          </Button>
        </Row>
        <Row label={t('settings.hs.band')} description={t('settings.hs.band.desc')}>
          <Segmented
            label={t('settings.hs.band')}
            value={band}
            onChange={setBand}
            options={[
              { value: '2.4', label: '2.4 GHz' },
              { value: '5', label: '5 GHz' },
            ]}
          />
        </Row>
        <ErrorLine>{error}</ErrorLine>
        {qr && (
          <div className="lithe-row flex items-center gap-4 px-4 py-4">
            {/* white behind the code in both themes: cameras need the contrast */}
            <span className="block h-[150px] w-[150px] shrink-0 overflow-hidden rounded-[8px] border border-line bg-[var(--lithe-picker-white)] p-1" dangerouslySetInnerHTML={{ __html: qr }} />
            <span className="text-[13px] text-muted">{t('settings.hs.qr')}</span>
          </div>
        )}
      </Card>
      <Note>{t('settings.hs.note')}</Note>
    </>
  );
}
