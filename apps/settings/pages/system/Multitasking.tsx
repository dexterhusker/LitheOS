import { t, type TranslationKey } from '@shared/i18n';
import { HOT_CORNER_ACTIONS, type Settings } from '@shared/ipc';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { Segmented } from '@shared/ui/Segmented';
import { Select } from '@shared/ui/Select';
import { Toggle } from '@shared/ui/Toggle';
import { setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

export const SEARCH: SearchEntry[] = [
  { page: 'multitasking', label: 'settings.multitasking', kw: 'settings.kw.multitasking' },
  { page: 'multitasking', anchor: 'fill', label: 'settings.mt.fill', desc: 'settings.mt.fill.desc', kw: 'settings.kw.maximise' },
  { page: 'multitasking', anchor: 'tiling', label: 'settings.mt.tiling', desc: 'settings.mt.tiling.desc', kw: 'settings.kw.snap' },
  { page: 'multitasking', anchor: 'hot-corners', label: 'settings.mt.corners', kw: 'settings.kw.hotCorners' },
  { page: 'multitasking', anchor: 'switcher', label: 'settings.mt.switcher', kw: 'settings.kw.altTab' },
];

const CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;

export function MultitaskingPage() {
  const s = useSettings();
  const m = s.multitasking;
  const set = (multitasking: Partial<Settings['multitasking']>) => setSettings({ multitasking });

  return (
    <>
      <SectionTitle>{t('settings.mt.windows')}</SectionTitle>
      <Card>
        <Row label={t('settings.mt.fill')} description={t('settings.mt.fill.desc')} anchor="fill">
          <Toggle label={t('settings.mt.fill')} checked={m.fillOnTop} onChange={(fillOnTop) => set({ fillOnTop })} />
        </Row>
        <Row label={t('settings.mt.tiling')} description={t('settings.mt.tiling.desc')} anchor="tiling">
          <Toggle label={t('settings.mt.tiling')} checked={m.edgeTiling} onChange={(edgeTiling) => set({ edgeTiling })} />
        </Row>
        <Row label={t('settings.mt.preview')} description={t('settings.mt.preview.desc')} disabled={!m.edgeTiling && !m.fillOnTop}>
          <Toggle label={t('settings.mt.preview')} checked={m.snapPreview} onChange={(snapPreview) => set({ snapPreview })} />
        </Row>
      </Card>

      <SectionTitle anchor="hot-corners">{t('settings.mt.corners')}</SectionTitle>
      <Card>
        {CORNERS.map((c) => (
          <Row key={c} label={t(`settings.mt.corner.${c}` as TranslationKey)}>
            <Select
              label={t(`settings.mt.corner.${c}` as TranslationKey)}
              value={m.corners[c]}
              onChange={(a) => set({ corners: { ...m.corners, [c]: a } })}
              options={HOT_CORNER_ACTIONS.map((a) => ({ value: a, label: t(`settings.mt.action.${a}` as TranslationKey) }))}
            />
          </Row>
        ))}
      </Card>
      <Note>{t('settings.mt.corners.note')}</Note>

      <SectionTitle anchor="switcher">{t('settings.mt.switcher')}</SectionTitle>
      <Card>
        <Row label={t('settings.mt.switcher.style')} description={t('settings.mt.switcher.desc')}>
          <Segmented
            label={t('settings.mt.switcher.style')}
            value={m.switcher}
            onChange={(switcher) => set({ switcher })}
            options={[
              { value: 'thumbnails', label: t('settings.mt.switcher.thumbnails') },
              { value: 'icons', label: t('settings.mt.switcher.icons') },
            ]}
          />
        </Row>
        <Row label={t('settings.mt.switcher.scope')}>
          <Segmented
            label={t('settings.mt.switcher.scope')}
            value={m.switcherScope}
            onChange={(switcherScope) => set({ switcherScope })}
            options={[
              { value: 'all', label: t('settings.mt.switcher.all') },
              { value: 'current', label: t('settings.mt.switcher.current') },
            ]}
          />
        </Row>
      </Card>
    </>
  );
}
