import { useEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { KeysState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { CopyIcon, KeyIcon, LockIcon, ShieldIcon } from '@shared/ui/icons';
import { Badge, ComingLaterPill } from '@shared/ui/Pills';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, PageLink, useAdminAction } from '../../components';
import { levelName, useSecurity } from './Levels';
import type { Navigate, SearchEntry } from '../../registry';

const lithe = window.lithe;

export { SecurityLevelsPage } from './Levels';

export const SEARCH: SearchEntry[] = [
  { page: 'security', label: 'settings.security', kw: 'settings.kw.security' },
  { page: 'security-levels', label: 'settings.page.securityLevels', kw: 'settings.kw.levels' },
  { page: 'security-levels', anchor: 'unlock', label: 'settings.sec.unlock' },
  { page: 'device-privacy', label: 'settings.page.devicePrivacy', kw: 'settings.kw.privacy' },
  { page: 'device-privacy', anchor: 'camera', label: 'settings.sec.camera' },
  { page: 'device-privacy', anchor: 'usb', label: 'settings.sec.usb' },
  { page: 'encryption-keys', label: 'settings.page.keys', kw: 'settings.kw.keys' },
  { page: 'encryption-keys', anchor: 'ssh', label: 'settings.keys.ssh', kw: 'settings.kw.ssh' },
];

const EMPTY: KeysState = { ssh: [], gpg: [], encrypted: null };

export function SecurityHub({ navigate }: { navigate: Navigate }) {
  const security = useSecurity();
  const level = security.level ?? security.saved;
  return (
    <Card>
      <PageLink
        icon={<ShieldIcon size={20} />}
        label={t('settings.page.securityLevels')}
        description={level !== null ? levelName(level) : t('settings.sec.levels.desc')}
        onClick={() => navigate('security-levels')}
      />
      <PageLink icon={<LockIcon size={20} />} label={t('settings.page.devicePrivacy')} description={t('settings.sec.privacy.desc')} onClick={() => navigate('device-privacy')} />
      <PageLink icon={<KeyIcon size={20} />} label={t('settings.page.keys')} description={t('settings.sec.keys.desc')} onClick={() => navigate('encryption-keys')} />
    </Card>
  );
}

/**
 * Cameras and USB approval are enforced by the security level's helper (drivers, USBGuard).
 * A system-wide microphone or location switch needs parts LitheOS doesn't have yet.
 */
export function DevicePrivacyPage() {
  const s = useSecurity();
  const camera = useAdminAction();
  const usb = useAdminAction();
  const ready = s.level !== null && s.pending === null;
  const strictUsb = s.level !== null && s.level >= 4;
  const usbPart = s.parts.find((p) => p.id === 'usb');
  const cameraText =
    s.level === 5 ? t('settings.sec.camera.level5') : !ready ? t('settings.sec.needsLevel') : t('settings.sec.camera.desc');
  const usbText =
    s.level === 5
      ? t('settings.sec.usb.level5')
      : !ready
        ? t('settings.sec.needsLevel')
        : usbPart && (usbPart.state === 'failed' || usbPart.state === 'unavailable' || usbPart.state === 'reboot')
          ? t(`settings.sec.why.${usbPart.why ?? 'no-package'}` as TranslationKey)
          : s.level === 4
            ? t('settings.sec.usb.level4')
            : t('settings.sec.usb.desc');
  const coming: TranslationKey[] = ['settings.sec.mic', 'settings.sec.location'];
  return (
    <>
      <Card>
        <Row label={t('settings.sec.camera')} description={cameraText} anchor="camera">
          <Toggle
            label={t('settings.sec.camera')}
            checked={s.camera}
            disabled={!ready || s.level === 5 || camera.busy || s.busy}
            onChange={(on) => void camera.run(() => lithe!.security.setCamera(on))}
          />
        </Row>
        <ErrorLine>{camera.error}</ErrorLine>
        <Row label={t('settings.sec.usb')} description={usbText} anchor="usb">
          <Toggle
            label={t('settings.sec.usb')}
            checked={strictUsb || s.usbAsk}
            disabled={!ready || strictUsb || usb.busy || s.busy}
            onChange={(on) => void usb.run(() => lithe!.security.setUsbAsk(on))}
          />
        </Row>
        <ErrorLine>{usb.error}</ErrorLine>
        {coming.map((key) => (
          <Row key={key} label={t(key)} description={t(`${key}.desc` as TranslationKey)} disabled badge={<ComingLaterPill />}>
            <Toggle label={t(key)} checked={true} onChange={() => undefined} disabled />
          </Row>
        ))}
      </Card>
      <Note>{t('settings.sec.privacy.note')}</Note>

      {s.usbGuard && (
        <>
          <SectionTitle anchor="blocked-usb">{t('settings.sec.usb.blocked')}</SectionTitle>
          <Card>
            {s.blockedUsb.length === 0 && <Row label={t('settings.sec.usb.blocked.none')} />}
            {s.blockedUsb.map((d) => (
              <Row key={d.id} label={d.name}>
                <Button disabled={usb.busy || s.busy} onClick={() => void usb.run(() => lithe!.security.usbDecision(d.id, 'once'))}>
                  {t('security.usb.once')}
                </Button>
                <Button disabled={usb.busy || s.busy} onClick={() => void usb.run(() => lithe!.security.usbDecision(d.id, 'always'))}>
                  {t('security.usb.always')}
                </Button>
              </Row>
            ))}
          </Card>
        </>
      )}
    </>
  );
}

export function KeysPage() {
  const keys = useTopic<KeysState>(lithe?.keys, EMPTY);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void lithe?.keys.refresh(), []);
  return (
    <>
      <SectionTitle>{t('settings.keys.disk')}</SectionTitle>
      <Card>
        <Row
          icon={<LockIcon size={20} />}
          label={t('settings.keys.luks')}
          description={keys.encrypted === null ? t('settings.keys.luks.unknown') : t(keys.encrypted ? 'settings.keys.luks.on' : 'settings.keys.luks.off')}
          badge={keys.encrypted !== null ? <Badge tone={keys.encrypted ? 'success' : 'neutral'}>{t(keys.encrypted ? 'settings.keys.encrypted' : 'settings.keys.notEncrypted')}</Badge> : undefined}
        />
      </Card>

      <SectionTitle anchor="ssh">{t('settings.keys.ssh')}</SectionTitle>
      <Card>
        {keys.ssh.length === 0 && <Row label={t('settings.keys.ssh.none')} description={t('settings.keys.ssh.none.desc')} />}
        {keys.ssh.map((k) => (
          <Row key={k.file} icon={<KeyIcon size={20} />} label={k.comment || k.file} description={`${k.type} · ${k.fingerprint}`}>
            <Button
              onClick={() =>
                void lithe?.keys.copySsh(k.file).then((ok) => {
                  if (ok) {
                    setCopied(k.file);
                    setTimeout(() => setCopied(null), 1500);
                  }
                })
              }
            >
              <CopyIcon size={14} />
              {copied === k.file ? t('settings.keys.copied') : t('settings.keys.copy')}
            </Button>
          </Row>
        ))}
        <Row label={t('settings.keys.new')} description={t('settings.keys.new.desc')}>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await lithe?.keys.newSsh();
              setBusy(false);
            }}
          >
            {t('settings.keys.newButton')}
          </Button>
        </Row>
      </Card>

      <SectionTitle>{t('settings.keys.gpg')}</SectionTitle>
      <Card>
        {keys.gpg.length === 0 && <Row label={t('settings.keys.gpg.none')} />}
        {keys.gpg.map((k) => (
          <Row key={k.id} icon={<KeyIcon size={20} />} label={k.uid || k.id} description={`${k.id} · ${k.created}`} />
        ))}
      </Card>
    </>
  );
}
