import { t, type TranslationKey } from '@shared/i18n';
import { DOCK_POSITIONS, type DockPosition, type Settings } from '@shared/ipc';
import { settingsDefaults } from '@shared/settingsSchema';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { Segmented } from '@shared/ui/Segmented';
import { Toggle } from '@shared/ui/Toggle';
import { ResetRow, setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

export const SEARCH: SearchEntry[] = [
  { page: 'desktop-dock', label: 'settings.page.desktopDock', kw: 'settings.kw.dock' },
  { page: 'desktop-dock', anchor: 'desktop-icons', label: 'settings.dd.showIcons', kw: 'settings.kw.desktopIcons' },
  { page: 'desktop-dock', anchor: 'desktop-arrange', label: 'settings.dd.arrange', desc: 'settings.dd.arrange.desc' },
  { page: 'desktop-dock', anchor: 'dock-size', label: 'settings.personal.dockSize' },
  { page: 'desktop-dock', anchor: 'dock-position', label: 'settings.personal.dockPosition' },
  { page: 'desktop-dock', anchor: 'dock-visibility', label: 'settings.dd.visibility', kw: 'settings.kw.autoHide' },
  { page: 'desktop-dock', anchor: 'dock-magnify', label: 'settings.personal.magnify', kw: 'settings.kw.magnify' },
  { page: 'desktop-dock', anchor: 'close-last', label: 'settings.dd.closeLast', desc: 'settings.dd.closeLast.desc' },
];

const ICON_MIN = 32;
const ICON_MAX = 72;

export function DesktopDockPage() {
  const s = useSettings();
  const d = s.desktop;
  const k = s.dock;
  const desktop = (desktop: Partial<Settings['desktop']>) => setSettings({ desktop });
  const dock = (dock: Partial<Settings['dock']>) => setSettings({ dock });
  const visibility = k.autoHide ? 'auto' : k.smartHide ? 'smart' : 'always';

  return (
    <>
      <SectionTitle>{t('settings.dd.desktop')}</SectionTitle>
      <Card>
        <Row label={t('settings.dd.showIcons')} description={t('settings.dd.showIcons.desc')} anchor="desktop-icons">
          <Toggle label={t('settings.dd.showIcons')} checked={d.showIcons} onChange={(showIcons) => desktop({ showIcons })} />
        </Row>
        <Row label={t('settings.dd.showHome')} disabled={!d.showIcons}>
          <Toggle label={t('settings.dd.showHome')} checked={d.showHome} onChange={(showHome) => desktop({ showHome })} />
        </Row>
        <Row label={t('settings.dd.showTrash')} disabled={!d.showIcons}>
          <Toggle label={t('settings.dd.showTrash')} checked={d.showTrash} onChange={(showTrash) => desktop({ showTrash })} />
        </Row>
        <Row label={t('settings.dd.showDrives')} description={t('settings.dd.showDrives.desc')} disabled={!d.showIcons}>
          <Toggle label={t('settings.dd.showDrives')} checked={d.showDrives} onChange={(showDrives) => desktop({ showDrives })} />
        </Row>
        <Row label={t('settings.dd.iconSize')} disabled={!d.showIcons}>
          <Segmented
            label={t('settings.dd.iconSize')}
            value={d.iconSize}
            onChange={(iconSize) => desktop({ iconSize })}
            options={(['small', 'medium', 'large'] as const).map((x) => ({ value: x, label: t(`settings.dd.size.${x}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.dd.arrange')} description={t('settings.dd.arrange.desc')} anchor="desktop-arrange" disabled={!d.showIcons}>
          <Segmented
            label={t('settings.dd.arrange')}
            value={d.arrange}
            onChange={(arrange) => desktop({ arrange })}
            options={[
              { value: 'grid', label: t('inst.shell.desktopIcons.grid') },
              { value: 'free', label: t('inst.shell.desktopIcons.free') },
            ]}
          />
        </Row>
      </Card>

      <SectionTitle>{t('settings.personal.dock')}</SectionTitle>
      <Card>
        <SliderRow
          anchor="dock-size"
          label={t('settings.personal.dockSize')}
          value={(k.iconSize - ICON_MIN) / (ICON_MAX - ICON_MIN)}
          onChange={(v) => dock({ iconSize: Math.round(ICON_MIN + v * (ICON_MAX - ICON_MIN)) })}
          text={`${k.iconSize} px`}
        />
        <Row label={t('settings.personal.dockPosition')} anchor="dock-position">
          <Segmented
            label={t('settings.personal.dockPosition')}
            value={k.position}
            onChange={(position: DockPosition) => dock({ position })}
            options={DOCK_POSITIONS.map((p) => ({ value: p, label: t(`settings.personal.dock.${p}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.dd.visibility')} description={t(`settings.dd.visibility.${visibility}.desc` as TranslationKey)} anchor="dock-visibility">
          <Segmented
            label={t('settings.dd.visibility')}
            value={visibility}
            onChange={(v) => dock({ autoHide: v === 'auto', smartHide: v === 'smart' })}
            options={(['always', 'auto', 'smart'] as const).map((v) => ({ value: v, label: t(`settings.dd.visibility.${v}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.personal.magnify')} anchor="dock-magnify">
          <Toggle label={t('settings.personal.magnify')} checked={k.magnify} onChange={(magnify) => dock({ magnify })} />
        </Row>
        <Row label={t('settings.dd.magnifyStrength')} disabled={!k.magnify}>
          <Segmented
            label={t('settings.dd.magnifyStrength')}
            value={k.magnifyStrength}
            onChange={(magnifyStrength) => dock({ magnifyStrength })}
            options={(['low', 'medium', 'high'] as const).map((x) => ({ value: x, label: t(`settings.dd.strength.${x}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.dd.indicators')} description={t('settings.dd.indicators.desc')}>
          <Toggle label={t('settings.dd.indicators')} checked={k.showIndicators} onChange={(showIndicators) => dock({ showIndicators })} />
        </Row>
        <Row label={t('settings.dd.previews')} description={t('settings.dd.previews.desc')}>
          <Toggle label={t('settings.dd.previews')} checked={k.previews} onChange={(previews) => dock({ previews })} />
        </Row>
        <Row label={t('settings.dd.bounce')}>
          <Toggle label={t('settings.dd.bounce')} checked={k.bounce} onChange={(bounce) => dock({ bounce })} />
        </Row>
        <Row label={t('settings.dd.closeLast')} description={t('settings.dd.closeLast.desc')} anchor="close-last">
          <Segmented
            label={t('settings.dd.closeLast')}
            value={s.windows.closeLast}
            onChange={(closeLast) => setSettings({ windows: { closeLast } })}
            options={[
              { value: 'quit', label: t('inst.shell.close.quit') },
              { value: 'background', label: t('inst.shell.close.background') },
            ]}
          />
        </Row>
      </Card>
      <Note>{t('settings.dd.note')}</Note>

      <SectionTitle>{t('settings.reset')}</SectionTitle>
      <Card>
        <ResetRow
          onReset={() => {
            const def = settingsDefaults();
            setSettings({ desktop: def.desktop, dock: { ...def.dock, pinned: k.pinned }, windows: { closeLast: def.windows.closeLast } });
          }}
        />
      </Card>
    </>
  );
}
