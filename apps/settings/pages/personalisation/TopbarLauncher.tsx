import { t, type TranslationKey } from '@shared/i18n';
import type { Settings } from '@shared/ipc';
import { Card, Note, Row, SectionTitle } from '@shared/ui/Card';
import { ComingLaterPill } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Toggle } from '@shared/ui/Toggle';
import { setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'topbar-launcher', label: 'settings.page.topbarLauncher', kw: 'settings.kw.topbar' },
  { page: 'topbar-launcher', anchor: 'clock', label: 'settings.tl.clock', kw: 'settings.kw.clock' },
  { page: 'topbar-launcher', anchor: 'battery-percent', label: 'settings.tl.batteryPercent' },
  { page: 'topbar-launcher', anchor: 'net-speed', label: 'settings.tl.netSpeed', kw: 'settings.kw.netSpeed' },
  { page: 'topbar-launcher', anchor: 'monitor', label: 'settings.tl.monitor', kw: 'settings.kw.monitor' },
  { page: 'topbar-launcher', anchor: 'topbar-style', label: 'settings.tl.style', kw: 'settings.kw.island' },
  { page: 'topbar-launcher', anchor: 'launcher-layout', label: 'settings.tl.launcherLayout', kw: 'settings.kw.launcher' },
  { page: 'topbar-launcher', anchor: 'launcher-groups', label: 'settings.tl.grouping' },
  { page: 'topbar-launcher', anchor: 'super-key', label: 'settings.tl.superKey', desc: 'settings.tl.superKey.desc' },
  { page: 'topbar-launcher', anchor: 'placement', label: 'settings.tl.placement', kw: 'settings.kw.placement' },
];

export function TopbarLauncherPage() {
  const s = useSettings();
  const b = s.topbar;
  const L = s.launcher;
  const bar = (topbar: Partial<Settings['topbar']>) => setSettings({ topbar });
  const launcher = (l: Partial<Settings['launcher']>) => setSettings({ launcher: l });
  const toggle = (key: keyof Settings['topbar'], label: TranslationKey, desc?: TranslationKey, anchor?: string) => (
    <Row label={t(label)} description={desc ? t(desc) : undefined} anchor={anchor}>
      <Toggle label={t(label)} checked={b[key] as boolean} onChange={(v) => bar({ [key]: v })} />
    </Row>
  );

  return (
    <>
      <SectionTitle anchor="clock">{t('settings.tl.clock')}</SectionTitle>
      <Card>
        <Row label={t('settings.tl.clock24')}>
          <Toggle label={t('settings.tl.clock24')} checked={s.time.clock24} onChange={(clock24) => setSettings({ time: { clock24 } })} />
        </Row>
        {toggle('seconds', 'settings.tl.seconds')}
        {toggle('weekday', 'settings.tl.weekday')}
        {toggle('date', 'settings.tl.date')}
      </Card>

      <SectionTitle>{t('settings.tl.status')}</SectionTitle>
      <Card>
        {toggle('batteryPercent', 'settings.tl.batteryPercent', 'settings.tl.batteryPercent.desc', 'battery-percent')}
        {toggle('volume', 'settings.tl.volume')}
        {toggle('bluetooth', 'settings.tl.bluetooth', 'settings.tl.bluetooth.desc')}
        {toggle('keyboard', 'settings.tl.keyboard', 'settings.tl.keyboard.desc')}
        {toggle('netSpeed', 'settings.tl.netSpeed', 'settings.tl.netSpeed.desc', 'net-speed')}
        {toggle('monitor', 'settings.tl.monitor', 'settings.tl.monitor.desc', 'monitor')}
        <Row label={t('settings.tl.style')} description={lithe?.compositing ? t('settings.tl.style.desc') : t('settings.tl.style.noCompositor')} anchor="topbar-style">
          <Segmented
            label={t('settings.tl.style')}
            value={b.style}
            onChange={(style) => bar({ style })}
            options={[
              { value: 'full', label: t('settings.tl.style.full') },
              { value: 'island', label: t('settings.tl.style.island') },
            ]}
          />
        </Row>
      </Card>

      <SectionTitle>{t('settings.tl.launcher')}</SectionTitle>
      <Card>
        <Row label={t('settings.tl.launcherLayout')} anchor="launcher-layout">
          <Segmented
            label={t('settings.tl.launcherLayout')}
            value={L.layout}
            onChange={(layout) => launcher({ layout })}
            options={[
              { value: 'grid', label: t('inst.shell.launcher.grid') },
              { value: 'list', label: t('inst.shell.launcher.list') },
            ]}
          />
        </Row>
        <Row label={t('settings.tl.grouping')} description={t('settings.tl.grouping.desc')} anchor="launcher-groups">
          <Segmented
            label={t('settings.tl.grouping')}
            value={L.grouping}
            onChange={(grouping) => launcher({ grouping })}
            options={[
              { value: 'flat', label: t('settings.tl.grouping.flat') },
              { value: 'categories', label: t('settings.tl.grouping.categories') },
            ]}
          />
        </Row>
        <Row label={t('settings.tl.columns')} disabled={L.layout === 'list'}>
          <Segmented
            label={t('settings.tl.columns')}
            value={String(L.columns)}
            onChange={(v) => launcher({ columns: Number(v) as Settings['launcher']['columns'] })}
            options={[5, 6, 7].map((n) => ({ value: String(n), label: String(n) }))}
          />
        </Row>
        <Row label={t('settings.tl.superKey')} description={t('settings.tl.superKey.desc')} anchor="super-key">
          <Toggle label={t('settings.tl.superKey')} checked={L.superKey} onChange={(superKey) => launcher({ superKey })} />
        </Row>
        <Row label={t('settings.tl.spotlight')} description={t('settings.tl.spotlight.desc')} disabled badge={<ComingLaterPill />} />
      </Card>
      <Note>{t('settings.tl.launcher.note')}</Note>

      <SectionTitle>{t('settings.tl.windows')}</SectionTitle>
      <Card>
        <Row label={t('settings.tl.placement')} description={t(`settings.tl.placement.${s.windows.placement}.desc` as TranslationKey)} anchor="placement">
          <Segmented
            label={t('settings.tl.placement')}
            value={s.windows.placement}
            onChange={(placement) => setSettings({ windows: { placement } })}
            options={(['center', 'cascade', 'smart'] as const).map((p) => ({ value: p, label: t(`inst.shell.placement.${p}` as TranslationKey) }))}
          />
        </Row>
      </Card>
    </>
  );
}
