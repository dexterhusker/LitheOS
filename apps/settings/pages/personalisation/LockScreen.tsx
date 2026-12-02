import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import { LOCK_DELAYS, type EditionState, type Settings } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Row, SectionTitle } from '@shared/ui/Card';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Toggle } from '@shared/ui/Toggle';
import { seconds, setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'lockscreen', label: 'settings.page.lockscreen', kw: 'settings.kw.lock' },
  { page: 'lockscreen', anchor: 'lock-background', label: 'settings.ls.background' },
  { page: 'lockscreen', anchor: 'lock-clock', label: 'settings.ls.clock' },
  { page: 'lockscreen', anchor: 'lock-media', label: 'settings.ls.media' },
  { page: 'lockscreen', anchor: 'lock-delay', label: 'settings.ls.delay', desc: 'settings.ls.delay.desc', kw: 'settings.kw.lockDelay' },
  { page: 'lockscreen', anchor: 'lock-suspend', label: 'settings.ls.onSuspend' },
  { page: 'lockscreen', anchor: 'auto-login', label: 'settings.ls.skipAtStart', desc: 'settings.ls.skipAtStart.desc', kw: 'settings.kw.autoLogin' },
];

export function LockScreenPage() {
  const s = useSettings();
  const L = s.lockscreen;
  const edition = useTopic<EditionState | null>(lithe?.edition, null);
  const set = (lockscreen: Partial<Settings['lockscreen']>) => setSettings({ lockscreen });
  const name = L.picture ? L.picture.slice(L.picture.lastIndexOf('/') + 1) : null;

  return (
    <>
      <Card>
        <Row label={t('settings.ls.background')} description={L.background === 'picture' && name ? name : t('settings.ls.background.desc')} anchor="lock-background">
          <Segmented
            label={t('settings.ls.background')}
            value={L.background}
            onChange={(background) => {
              if (background === 'picture' && !L.picture) void lithe?.desktop.chooseLockPicture();
              else set({ background });
            }}
            options={[
              { value: 'wallpaper', label: t('settings.ls.background.wallpaper') },
              { value: 'picture', label: t('settings.ls.background.picture') },
            ]}
          />
        </Row>
        {L.background === 'picture' && (
          <Row label={t('settings.ls.picture')}>
            <Button onClick={() => void lithe?.desktop.chooseLockPicture()}>{t('settings.ls.picture.change')}</Button>
          </Row>
        )}
        <Row label={t('settings.ls.clock')} anchor="lock-clock">
          <Segmented
            label={t('settings.ls.clock')}
            value={L.clock}
            onChange={(clock) => set({ clock })}
            options={(['large', 'corner', 'hidden'] as const).map((c) => ({ value: c, label: t(`settings.ls.clock.${c}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.ls.showUser')}>
          <Toggle label={t('settings.ls.showUser')} checked={L.showUser} onChange={(showUser) => set({ showUser })} />
        </Row>
        <Row label={t('settings.ls.media')} description={t('settings.ls.media.desc')} anchor="lock-media">
          <Toggle label={t('settings.ls.media')} checked={L.media} onChange={(media) => set({ media })} />
        </Row>
      </Card>

      <SectionTitle>{t('settings.ls.when')}</SectionTitle>
      <Card>
        <Row label={t('settings.ls.delay')} description={t('settings.ls.delay.desc')} anchor="lock-delay">
          <Select
            label={t('settings.ls.delay')}
            value={String(L.delay)}
            onChange={(v) => set({ delay: Number(v) as Settings['lockscreen']['delay'] })}
            options={LOCK_DELAYS.map((d) => ({ value: String(d), label: seconds(d) }))}
          />
        </Row>
        <Row label={t('settings.ls.onSuspend')} anchor="lock-suspend">
          <Toggle label={t('settings.ls.onSuspend')} checked={L.onSuspend} onChange={(onSuspend) => set({ onSuspend })} />
        </Row>
        {edition?.installed && (
          <Row label={t('settings.ls.skipAtStart')} description={t('settings.ls.skipAtStart.desc')} anchor="auto-login">
            <Toggle label={t('settings.ls.skipAtStart')} checked={L.skipAtStart} onChange={(skipAtStart) => set({ skipAtStart })} />
          </Row>
        )}
        <Row label={t('settings.ls.lockNow')} description={t('settings.ls.lockNow.desc')}>
          <Button onClick={() => lithe?.lock.lock()}>{t('settings.ls.lockNow.button')}</Button>
        </Row>
      </Card>
    </>
  );
}
