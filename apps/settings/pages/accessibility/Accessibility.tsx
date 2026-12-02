import { t, type TranslationKey } from '@shared/i18n';
import type { Settings } from '@shared/ipc';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { EarIcon, EyeIcon, HandIcon } from '@shared/ui/icons';
import { ComingLaterPill } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Toggle } from '@shared/ui/Toggle';
import { FeatureGate, PageLink, setSettings, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';

export const SEARCH: SearchEntry[] = [
  { page: 'accessibility', label: 'settings.accessibility', kw: 'settings.kw.accessibility' },
  { page: 'vision', anchor: 'contrast', label: 'settings.a11y.contrast', kw: 'settings.kw.contrast' },
  { page: 'vision', anchor: 'transparency', label: 'settings.a11y.transparency' },
  { page: 'vision', anchor: 'motion', label: 'settings.a11y.motion', kw: 'settings.kw.motion' },
  { page: 'vision', anchor: 'large-text', label: 'settings.a11y.largeText' },
  { page: 'vision', anchor: 'large-cursor', label: 'settings.a11y.cursor' },
  { page: 'vision', anchor: 'magnifier', label: 'settings.a11y.magnifier', kw: 'settings.kw.zoom' },
  { page: 'hearing', anchor: 'mono', label: 'settings.a11y.mono', kw: 'settings.kw.mono' },
  { page: 'hearing', anchor: 'flash', label: 'settings.a11y.flash' },
  { page: 'interaction', anchor: 'sticky', label: 'settings.a11y.sticky', kw: 'settings.kw.sticky' },
  { page: 'interaction', anchor: 'slow', label: 'settings.a11y.slow' },
  { page: 'interaction', anchor: 'bounce', label: 'settings.a11y.bounce' },
];

type A = Settings['accessibility'];
const set = (accessibility: Partial<A>) => setSettings({ accessibility });

function Switch({ k, anchor, desc }: { k: keyof A; anchor?: string; desc?: boolean }) {
  const a = useSettings().accessibility;
  const label = t(`settings.a11y.${k === 'highContrast' ? 'contrast' : k === 'reduceTransparency' ? 'transparency' : k === 'reduceMotion' ? 'motion' : k === 'monoAudio' ? 'mono' : k === 'visualAlerts' ? 'flash' : k === 'stickyKeys' ? 'sticky' : k === 'slowKeys' ? 'slow' : k === 'bounceKeys' ? 'bounce' : k}` as TranslationKey);
  const description = desc ? t(`settings.a11y.${k}.desc` as TranslationKey) : undefined;
  return (
    <Row label={label} description={description} anchor={anchor}>
      <Toggle label={label} checked={a[k] as boolean} onChange={(v) => set({ [k]: v })} />
    </Row>
  );
}

export function AccessibilityHub({ navigate }: { navigate: Navigate }) {
  return (
    <Card>
      <PageLink icon={<EyeIcon size={20} />} label={t('settings.page.vision')} description={t('settings.hub.vision')} onClick={() => navigate('vision')} />
      <PageLink icon={<EarIcon size={20} />} label={t('settings.page.hearing')} description={t('settings.hub.hearing')} onClick={() => navigate('hearing')} />
      <PageLink icon={<HandIcon size={20} />} label={t('settings.page.interaction')} description={t('settings.hub.interaction')} onClick={() => navigate('interaction')} />
    </Card>
  );
}

export function VisionPage() {
  const s = useSettings();
  const large = s.appearance.cursorSize >= 48;
  return (
    <>
      <Card>
        <Switch k="highContrast" anchor="contrast" desc />
        <Switch k="reduceTransparency" anchor="transparency" desc />
        <Switch k="reduceMotion" anchor="motion" desc />
        <Row label={t('settings.a11y.largeText')} description={t('settings.a11y.largeText.desc')} anchor="large-text">
          <Toggle label={t('settings.a11y.largeText')} checked={s.accessibility.largeText} onChange={(largeText) => set({ largeText })} />
        </Row>
        <Row label={t('settings.a11y.cursor')} description={t('settings.a11y.cursor.desc')} anchor="large-cursor">
          <Toggle label={t('settings.a11y.cursor')} checked={large} onChange={(on) => setSettings({ appearance: { cursorSize: on ? 48 : 24 } })} />
        </Row>
        <Row label={t('settings.a11y.magnifier')} description={t('settings.a11y.magnifier.desc')} anchor="magnifier" disabled badge={<ComingLaterPill />}>
          <Toggle label={t('settings.a11y.magnifier')} checked={false} onChange={() => undefined} disabled />
        </Row>
      </Card>
      <Note>{t('settings.a11y.vision.note')}</Note>
    </>
  );
}

export function HearingPage() {
  return (
    <>
      <Card>
        <Switch k="monoAudio" anchor="mono" desc />
        <Switch k="visualAlerts" anchor="flash" desc />
      </Card>
      <Note>{t('settings.a11y.hearing.note')}</Note>
    </>
  );
}

export function InteractionPage() {
  const a = useSettings().accessibility;
  const delay = (k: 'slowKeysDelay' | 'bounceKeysDelay', on: boolean) => (
    <SliderRow label={t('settings.a11y.delay')} value={(a[k] - 100) / 900} onChange={(v) => set({ [k]: Math.round(100 + v * 900) })} text={`${a[k]} ms`} disabled={!on} />
  );
  return (
    <>
      <FeatureGate feature="accessKeys" title={t('settings.a11y.keys')} description={t('settings.a11y.keys.install')}>
        <Card>
          <Switch k="stickyKeys" anchor="sticky" desc />
          <Switch k="slowKeys" anchor="slow" desc />
          {delay('slowKeysDelay', a.slowKeys)}
          <Switch k="bounceKeys" anchor="bounce" desc />
          {delay('bounceKeysDelay', a.bounceKeys)}
        </Card>
      </FeatureGate>
      <SectionTitle>{t('settings.a11y.pointer')}</SectionTitle>
      <Card>
        <Row label={t('settings.ms.doubleClick')} description={t('settings.a11y.pointer.desc')}>
          <Segmented
            label={t('settings.ms.doubleClick')}
            value={String(useSettings().input.mouse.doubleClick >= 600 ? 'slow' : 'normal')}
            onChange={(v) => setSettings({ input: { mouse: { doubleClick: v === 'slow' ? 700 : 400 } } })}
            options={[
              { value: 'normal', label: t('settings.a11y.dc.normal') },
              { value: 'slow', label: t('settings.a11y.dc.slow') },
            ]}
          />
        </Row>
      </Card>
    </>
  );
}
