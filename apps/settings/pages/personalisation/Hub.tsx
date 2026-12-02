import { t } from '@shared/i18n';
import { AccentPicker } from '@shared/ui/AccentPicker';
import { Card, Row } from '@shared/ui/Card';
import { BrushIcon, DockIcon, LockIcon, PictureIcon, TopBarIcon } from '@shared/ui/icons';
import { PageLink, setSettings, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';
import { ThemeMode } from './Theme';

export const SEARCH: SearchEntry[] = [{ page: 'personalisation', label: 'settings.personalisation', kw: 'settings.kw.personalisation' }];

/** Personalisation: the two most used choices at once, then a page for each part of the look. */
export function PersonalisationHub({ navigate }: { navigate: Navigate }) {
  const s = useSettings();
  const wallpaperName = s.wallpaper.startsWith('builtin:') ? t(`wallpaper.${s.wallpaper.slice(8)}` as never) : s.wallpaper.slice(s.wallpaper.lastIndexOf('/') + 1);
  return (
    <>
      <Card>
        <Row label={t('settings.theme.mode')} description={t('settings.theme.mode.desc')}>
          <ThemeMode />
        </Row>
        <Row label={t('settings.personal.accent')}>
          <AccentPicker value={s.accent} onChange={(accent) => setSettings({ accent, appearance: { matchAccent: false } })} />
        </Row>
      </Card>
      <div className="h-4" />
      <Card>
        <PageLink
          icon={<BrushIcon size={20} />}
          label={t('settings.page.theme')}
          description={[s.appearance.glass === 0 ? t('settings.theme.glass.solid') : `${t('settings.theme.glass')} ${s.appearance.glass}%`, t(`inst.look.corners.${s.appearance.corners}` as never)].join(' · ')}
          onClick={() => navigate('theme')}
        />
        <PageLink icon={<PictureIcon size={20} />} label={t('settings.personal.wallpaper')} description={wallpaperName} onClick={() => navigate('wallpaper')} />
        <PageLink icon={<DockIcon size={20} />} label={t('settings.page.desktopDock')} description={t('settings.hub.desktopDock')} onClick={() => navigate('desktop-dock')} />
        <PageLink icon={<TopBarIcon size={20} />} label={t('settings.page.topbarLauncher')} description={t('settings.hub.topbarLauncher')} onClick={() => navigate('topbar-launcher')} />
        <PageLink icon={<LockIcon size={20} />} label={t('settings.page.lockscreen')} description={t('settings.hub.lockscreen')} onClick={() => navigate('lockscreen')} />
      </Card>
    </>
  );
}
