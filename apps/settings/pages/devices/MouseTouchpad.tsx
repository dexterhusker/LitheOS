import { useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { InputState, Settings } from '@shared/ipc';
import { settingsDefaults } from '@shared/settingsSchema';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { ComingLaterPill } from '@shared/ui/Pills';
import { Segmented } from '@shared/ui/Segmented';
import { Toggle } from '@shared/ui/Toggle';
import { ResetRow, setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'mouse-touchpad', label: 'settings.page.mouse', kw: 'settings.kw.mouse' },
  { page: 'mouse-touchpad', anchor: 'pointer-speed', label: 'settings.ms.speed', kw: 'settings.kw.pointerSpeed' },
  { page: 'mouse-touchpad', anchor: 'acceleration', label: 'settings.ms.accel', kw: 'settings.kw.accel' },
  { page: 'mouse-touchpad', anchor: 'natural', label: 'settings.ms.natural', kw: 'settings.kw.natural' },
  { page: 'mouse-touchpad', anchor: 'left-handed', label: 'settings.ms.primary' },
  { page: 'mouse-touchpad', anchor: 'double-click', label: 'settings.ms.doubleClick' },
  { page: 'mouse-touchpad', anchor: 'tap', label: 'settings.tp.tap', kw: 'settings.kw.tap' },
];

/** Double-click here: it lights up when the two clicks were fast enough. */
function DoubleClickTest({ ms }: { ms: number }) {
  const last = useRef(0);
  const [hit, setHit] = useState<boolean | null>(null);
  return (
    <button
      type="button"
      onClick={() => {
        const now = Date.now();
        if (now - last.current <= ms) {
          setHit(true);
          setTimeout(() => setHit(null), 900);
        } else setHit(false);
        last.current = now;
      }}
      className={`h-8 rounded-[8px] border px-3 text-[12px] transition-colors ${hit ? 'border-accent bg-selection text-accent' : 'border-line-strong text-muted hover:bg-hover'}`}
    >
      {hit ? t('settings.ms.doubleClick.ok') : t('settings.ms.doubleClick.test')}
    </button>
  );
}

const speedText = (v: number) => (v === 0 ? t('settings.ms.speed.default') : `${v > 0 ? '+' : ''}${Math.round(v * 100)}`);

export function MouseTouchpadPage() {
  const s = useSettings();
  const input = useTopic<InputState | null>(lithe?.input, null);
  const m = s.input.mouse;
  const tp = s.input.touchpad;
  const mouse = (p: Partial<Settings['input']['mouse']>) => setSettings({ input: { mouse: p } });
  const pad = (p: Partial<Settings['input']['touchpad']>) => setSettings({ input: { touchpad: p } });

  return (
    <>
      <SectionTitle>{t('settings.ms.mouse')}</SectionTitle>
      <Card>
        <SliderRow anchor="pointer-speed" label={t('settings.ms.speed')} value={(m.speed + 1) / 2} onChange={(v) => mouse({ speed: Math.round((v * 2 - 1) * 20) / 20 })} text={speedText(m.speed)} />
        <Row label={t('settings.ms.accel')} description={t(m.flat ? 'settings.ms.accel.flat.desc' : 'settings.ms.accel.adaptive.desc')} anchor="acceleration">
          <Segmented
            label={t('settings.ms.accel')}
            value={m.flat ? 'flat' : 'adaptive'}
            onChange={(v) => mouse({ flat: v === 'flat' })}
            options={[
              { value: 'adaptive', label: t('settings.ms.accel.adaptive') },
              { value: 'flat', label: t('settings.ms.accel.flat') },
            ]}
          />
        </Row>
        <Row label={t('settings.ms.natural')} description={t('settings.ms.natural.desc')} anchor="natural">
          <Toggle label={t('settings.ms.natural')} checked={m.natural} onChange={(natural) => mouse({ natural })} />
        </Row>
        <Row label={t('settings.ms.primary')} anchor="left-handed">
          <Segmented
            label={t('settings.ms.primary')}
            value={m.leftHanded ? 'right' : 'left'}
            onChange={(v) => mouse({ leftHanded: v === 'right' })}
            options={[
              { value: 'left', label: t('settings.personal.dock.left') },
              { value: 'right', label: t('settings.personal.dock.right') },
            ]}
          />
        </Row>
        <SliderRow
          anchor="double-click"
          label={t('settings.ms.doubleClick')}
          description={t('settings.ms.doubleClick.desc')}
          value={1 - (m.doubleClick - 200) / 700}
          onChange={(v) => mouse({ doubleClick: Math.round(200 + (1 - v) * 700) })}
          text={`${m.doubleClick} ms`}
        />
        <Row label={t('settings.ms.doubleClick.try')}>
          <DoubleClickTest ms={m.doubleClick} />
        </Row>
        <Row label={t('settings.ms.scroll')} description={t('settings.ms.scroll.desc')} disabled badge={<ComingLaterPill />} />
      </Card>

      {input?.touchpad && (
        <>
          <SectionTitle anchor="tap">{t('settings.tp.touchpad')}</SectionTitle>
          <Card>
            <SliderRow label={t('settings.ms.speed')} value={(tp.speed + 1) / 2} onChange={(v) => pad({ speed: Math.round((v * 2 - 1) * 20) / 20 })} text={speedText(tp.speed)} />
            <Row label={t('settings.tp.tap')} description={t('settings.tp.tap.desc')}>
              <Toggle label={t('settings.tp.tap')} checked={tp.tap} onChange={(tap) => pad({ tap })} />
            </Row>
            <Row label={t('settings.tp.rightClick')} description={t(tp.twoFingerClick ? 'settings.tp.rightClick.fingers.desc' : 'settings.tp.rightClick.corner.desc')}>
              <Segmented
                label={t('settings.tp.rightClick')}
                value={tp.twoFingerClick ? 'fingers' : 'corner'}
                onChange={(v) => pad({ twoFingerClick: v === 'fingers' })}
                options={[
                  { value: 'fingers', label: t('settings.tp.rightClick.fingers') },
                  { value: 'corner', label: t('settings.tp.rightClick.corner') },
                ]}
              />
            </Row>
            <Row label={t('settings.ms.natural')} description={t('settings.ms.natural.desc')}>
              <Toggle label={t('settings.ms.natural')} checked={tp.natural} onChange={(natural) => pad({ natural })} />
            </Row>
            <Row label={t('settings.tp.typing')} description={t('settings.tp.typing.desc')}>
              <Toggle label={t('settings.tp.typing')} checked={tp.disableWhileTyping} onChange={(disableWhileTyping) => pad({ disableWhileTyping })} />
            </Row>
            <Row label={t('settings.tp.gestures')} description={t('settings.tp.gestures.desc')} disabled badge={<ComingLaterPill />} />
          </Card>
          <Note>{t('settings.tp.note')}</Note>
        </>
      )}

      <SectionTitle>{t('settings.reset')}</SectionTitle>
      <Card>
        <ResetRow onReset={() => setSettings({ input: { mouse: settingsDefaults().input.mouse, touchpad: settingsDefaults().input.touchpad } })} />
      </Card>
    </>
  );
}
