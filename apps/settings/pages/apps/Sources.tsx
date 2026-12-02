import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { SourcesState } from '@shared/ipc';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { Toggle } from '@shared/ui/Toggle';
import { ErrorLine, FeatureGate, useAdminAction } from '../../components';
import type { SearchEntry } from '../../registry';
import { useSecurity } from '../security/Levels';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'sources', label: 'settings.page.sources', kw: 'settings.kw.sources' },
  { page: 'sources', anchor: 'auto-updates', label: 'settings.src.autoUpdates', desc: 'settings.src.autoUpdates.desc' },
];

const EMPTY: SourcesState = { flathub: false, backports: false, nonFree: false, autoUpdates: false };

export function SourcesPage() {
  const s = useTopic<SourcesState>(lithe?.sources, EMPTY);
  const action = useAdminAction();
  // from level 2 the security level keeps security updates on
  const security = useSecurity();
  const byLevel = security.parts.some((p) => p.id === 'updates' && p.state === 'ok');
  const row = (key: keyof SourcesState) => (
    <Row
      label={t(`settings.src.${key}` as TranslationKey)}
      description={t(key === 'autoUpdates' && byLevel ? 'settings.src.autoUpdates.level' : (`settings.src.${key}.desc` as TranslationKey))}
      anchor={key === 'autoUpdates' ? 'auto-updates' : undefined}
    >
      <Toggle
        label={t(`settings.src.${key}` as TranslationKey)}
        checked={s[key] || (key === 'autoUpdates' && byLevel)}
        disabled={action.busy || (key === 'autoUpdates' && byLevel)}
        onChange={(on) => void action.run(() => lithe!.sources.set(key, on))}
      />
    </Row>
  );
  return (
    <>
      <FeatureGate feature="flatpak" title={t('settings.src.flathub')} description={t('settings.src.flatpak.install')}>
        <Card>{row('flathub')}</Card>
      </FeatureGate>
      <SectionTitle>{t('settings.src.debian')}</SectionTitle>
      <Card>
        {row('nonFree')}
        {row('backports')}
        <ErrorLine>{action.error}</ErrorLine>
      </Card>
      <SectionTitle>{t('settings.src.updates')}</SectionTitle>
      <FeatureGate feature="updatesAuto" title={t('settings.src.autoUpdates')} description={t('settings.src.autoUpdates.install')}>
        <Card>{row('autoUpdates')}</Card>
      </FeatureGate>
      <Note>{t('settings.src.note')}</Note>
    </>
  );
}
