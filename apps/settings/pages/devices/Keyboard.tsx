import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { InputState, Settings } from '@shared/ipc';
import { settingsDefaults } from '@shared/settingsSchema';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { ComingLaterPill } from '@shared/ui/Pills';
import { Select } from '@shared/ui/Select';
import { TextField } from '@shared/ui/TextField';
import { Toggle } from '@shared/ui/Toggle';
import { FeatureGate, ResetRow, setSettings, useSettings } from '../../components';
import type { Navigate, SearchEntry } from '../../registry';
import { Button } from '@shared/ui/Button';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'keyboard-hw', label: 'settings.page.keyboard', kw: 'settings.kw.keyboardHw' },
  { page: 'keyboard-hw', anchor: 'repeat', label: 'settings.kb.repeat', kw: 'settings.kw.repeat' },
  { page: 'keyboard-hw', anchor: 'caps', label: 'settings.kb.caps', kw: 'settings.kw.caps' },
  { page: 'keyboard-hw', anchor: 'swap', label: 'settings.kb.swap', desc: 'settings.kb.swap.desc' },
  { page: 'keyboard-hw', anchor: 'numlock', label: 'settings.kb.numlock' },
  { page: 'keyboard-hw', anchor: 'kbd-light', label: 'settings.kb.light', kw: 'settings.kw.kbdLight' },
];

export function KeyboardPage({ navigate }: { navigate: Navigate }) {
  const s = useSettings();
  const k = s.input.keyboard;
  const input = useTopic<InputState | null>(lithe?.input, null);
  const set = (p: Partial<Settings['input']['keyboard']>) => setSettings({ input: { keyboard: p } });
  const bl = input?.kbdBacklight;

  return (
    <>
      <Card>
        <Row label={t('settings.kb.layouts')} description={t('settings.kb.layouts.desc')}>
          <Button onClick={() => navigate('time', 'keyboard')}>{t('settings.kb.layouts.open')}</Button>
        </Row>
      </Card>

      <SectionTitle anchor="repeat">{t('settings.kb.repeat')}</SectionTitle>
      <Card>
        <SliderRow label={t('settings.kb.delay')} value={(k.repeatDelay - 150) / 850} onChange={(v) => set({ repeatDelay: Math.round(150 + v * 850) })} text={`${k.repeatDelay} ms`} />
        <SliderRow label={t('settings.kb.rate')} value={(k.repeatRate - 5) / 55} onChange={(v) => set({ repeatRate: Math.round(5 + v * 55) })} text={t('settings.kb.rate.value', { n: k.repeatRate })} />
        <div className="lithe-row px-4 py-3">
          <TextField placeholder={t('settings.kb.test')} aria-label={t('settings.kb.test')} />
        </div>
      </Card>

      <SectionTitle>{t('settings.kb.keys')}</SectionTitle>
      <Card>
        <Row label={t('settings.kb.caps')} description={t('settings.kb.caps.desc')} anchor="caps">
          <Select
            label={t('settings.kb.caps')}
            value={k.caps}
            onChange={(caps) => set({ caps })}
            options={(['caps', 'esc', 'ctrl', 'off'] as const).map((c) => ({ value: c, label: t(`settings.kb.caps.${c}` as TranslationKey) }))}
          />
        </Row>
        <Row label={t('settings.kb.swap')} description={t('settings.kb.swap.desc')} anchor="swap">
          <Toggle label={t('settings.kb.swap')} checked={k.swapCtrlSuper} onChange={(swapCtrlSuper) => set({ swapCtrlSuper })} />
        </Row>
      </Card>

      <SectionTitle anchor="numlock">{t('settings.kb.numlock')}</SectionTitle>
      <FeatureGate feature="numlock" title={t('settings.kb.numlock')} description={t('settings.kb.numlock.install')}>
        <Card>
          <Row label={t('settings.kb.numlock')} description={t('settings.kb.numlock.desc')}>
            <Toggle label={t('settings.kb.numlock')} checked={k.numlock} onChange={(numlock) => set({ numlock })} />
          </Row>
        </Card>
      </FeatureGate>

      {bl && (
        <>
          <SectionTitle anchor="kbd-light">{t('settings.kb.light')}</SectionTitle>
          <Card>
            <SliderRow label={t('settings.kb.light')} value={bl.value / bl.max} onChange={(v) => void lithe?.input.setKbdBacklight(v)} text={`${Math.round((bl.value / bl.max) * 100)}%`} />
          </Card>
        </>
      )}
      <div className="h-4" />
      <Card>
        <Row label={t('settings.kb.rgb')} description={t('settings.kb.rgb.desc')} disabled badge={<ComingLaterPill />} />
      </Card>
      <Note>{t('settings.kb.note')}</Note>

      <SectionTitle>{t('settings.reset')}</SectionTitle>
      <Card>
        <ResetRow onReset={() => set(settingsDefaults().input.keyboard)} />
      </Card>
    </>
  );
}
