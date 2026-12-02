import { useEffect } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AudioState, SoundState } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import { Card, Note, Row, SectionTitle, SliderRow } from '@shared/ui/Card';
import { MicIcon, SpeakerIcon, SpeakerMutedIcon } from '@shared/ui/icons';
import { Meter } from '@shared/ui/Pills';
import { Select } from '@shared/ui/Select';
import { Slider } from '@shared/ui/Slider';
import { Toggle } from '@shared/ui/Toggle';
import { AppIcon } from '@shared/ui/AppIcon';
import { setSettings, useSettings } from '../../components';
import type { SearchEntry } from '../../registry';

const lithe = window.lithe;

export const SEARCH: SearchEntry[] = [
  { page: 'sound', label: 'settings.sound', kw: 'settings.kw.sound' },
  { page: 'sound', anchor: 'output', label: 'settings.snd.output', kw: 'settings.kw.output' },
  { page: 'sound', anchor: 'boost', label: 'settings.snd.boost', desc: 'settings.snd.boost.desc' },
  { page: 'sound', anchor: 'balance', label: 'settings.snd.balance' },
  { page: 'sound', anchor: 'apps', label: 'settings.snd.apps', desc: 'settings.snd.apps.desc', kw: 'settings.kw.mixer' },
  { page: 'sound', anchor: 'input', label: 'settings.snd.input', kw: 'settings.kw.microphone' },
  { page: 'sound', anchor: 'noise', label: 'settings.snd.noise', desc: 'settings.snd.noise.desc', kw: 'settings.kw.noise' },
  { page: 'sound', anchor: 'system-sounds', label: 'settings.snd.alerts', kw: 'settings.kw.alerts' },
];

const NO_SOUND: SoundState = { available: false, sinks: [], inputs: [], streams: [], balance: 0, level: 0 };

export function SoundPage() {
  const s = useSettings();
  const audio = useTopic<AudioState | null>(lithe?.audio, null);
  const sound = useTopic<SoundState>(lithe?.sound, NO_SOUND);
  const max = s.sound.boost ? 1.5 : 1;
  const input = sound.inputs.find((i) => i.active);
  // the microphone level only moves while this page is open
  useEffect(() => {
    lithe?.sound.meter(true);
    return () => lithe?.sound.meter(false);
  }, []);

  if (!audio?.available) {
    return (
      <Card>
        <Row icon={<SpeakerMutedIcon size={20} />} label={t('controlcentre.sound.unavailable')} />
      </Card>
    );
  }
  const output = audio.outputs.find((o) => o.active);

  return (
    <>
      <SectionTitle anchor="output">{t('settings.snd.output')}</SectionTitle>
      <Card>
        <Row label={t('settings.sound.output')}>
          <Select label={t('settings.sound.output')} value={output?.id ?? null} onChange={(id) => lithe?.audio.setOutput(id)} options={audio.outputs.map((o) => ({ value: o.id, label: o.name }))} />
        </Row>
        <SliderRow
          label={t('controlcentre.volume')}
          icon={audio.muted ? <SpeakerMutedIcon size={15} /> : <SpeakerIcon size={15} />}
          value={audio.volume / max}
          onChange={(v) => lithe?.audio.setVolume(v * max)}
          text={`${Math.round(audio.volume * 100)}%`}
        />
        <Row label={t('settings.sound.mute')}>
          <Toggle label={t('settings.sound.mute')} checked={audio.muted} onChange={(m) => lithe?.audio.setMuted(m)} />
        </Row>
        <Row label={t('settings.snd.boost')} description={t('settings.snd.boost.desc')} anchor="boost">
          <Toggle
            label={t('settings.snd.boost')}
            checked={s.sound.boost}
            onChange={(boost) => {
              setSettings({ sound: { boost } });
              if (!boost && audio.volume > 1) lithe?.audio.setVolume(1);
            }}
          />
        </Row>
        {sound.available && (
          <div className="lithe-row flex items-center gap-3 px-4 py-3" data-anchor="balance">
            <span className="w-[120px] text-[13px]">{t('settings.snd.balance')}</span>
            <span className="text-[12px] text-muted">{t('settings.snd.left')}</span>
            <Slider label={t('settings.snd.balance')} value={(sound.balance + 1) / 2} onChange={(v) => void lithe?.sound.setBalance(Math.abs(v - 0.5) < 0.04 ? 0 : v * 2 - 1)} />
            <span className="text-[12px] text-muted">{t('settings.snd.right')}</span>
          </div>
        )}
        <Row label={t('settings.snd.test')} description={t('settings.snd.test.desc')}>
          <Button onClick={() => void lithe?.sound.test('left')}>{t('settings.snd.left')}</Button>
          <Button onClick={() => void lithe?.sound.test('right')}>{t('settings.snd.right')}</Button>
        </Row>
      </Card>

      {sound.streams.length > 0 && (
        <>
          <SectionTitle anchor="apps">{t('settings.snd.apps')}</SectionTitle>
          <Card>
            {sound.streams.map((st) => (
              <div key={st.index} className="lithe-row flex items-center gap-3 px-4 py-2.5">
                <AppIcon src={null} name={st.app} size={28} />
                <span className="w-[130px] min-w-0">
                  <span className="block truncate text-[13px]">{st.app}</span>
                  {st.title && st.title !== st.app && <span className="block truncate text-[11px] text-muted">{st.title}</span>}
                </span>
                <Slider label={st.app} value={st.volume / max} onChange={(v) => void lithe?.sound.setStream(st.index, { volume: v * max })} />
                <button
                  type="button"
                  aria-label={st.muted ? t('settings.snd.unmuteApp') : t('settings.snd.muteApp')}
                  data-tip={st.muted ? t('settings.snd.unmuteApp') : t('settings.snd.muteApp')}
                  onClick={() => void lithe?.sound.setStream(st.index, { muted: !st.muted })}
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-hover ${st.muted ? 'text-danger' : 'text-muted'}`}
                >
                  {st.muted ? <SpeakerMutedIcon size={15} /> : <SpeakerIcon size={15} />}
                </button>
                {sound.sinks.length > 1 && (
                  <Select label={t('settings.snd.appOutput')} value={st.sink} onChange={(sink) => void lithe?.sound.setStream(st.index, { sink })} options={sound.sinks.map((k) => ({ value: k.name, label: k.label }))} />
                )}
              </div>
            ))}
          </Card>
          <Note>{t('settings.snd.apps.desc')}</Note>
        </>
      )}

      <SectionTitle anchor="input">{t('settings.snd.input')}</SectionTitle>
      <Card>
        {sound.inputs.length === 0 ? (
          <Row icon={<MicIcon size={20} />} label={t('settings.snd.noInput')} />
        ) : (
          <>
            <Row label={t('settings.snd.inputDevice')}>
              <Select label={t('settings.snd.inputDevice')} value={input?.name ?? null} onChange={(n) => void lithe?.sound.setInput(n)} options={sound.inputs.map((i) => ({ value: i.name, label: i.label }))} />
            </Row>
            <div className="lithe-row flex items-center gap-3 px-4 py-3">
              <span className="w-[120px] text-[13px]">{t('settings.snd.level')}</span>
              <Meter label={t('settings.snd.level')} parts={[{ value: sound.level, color: sound.level > 0.85 ? 'var(--lithe-warning)' : 'var(--lithe-accent)' }]} total={1} />
            </div>
            {input && (
              <>
                <SliderRow label={t('settings.snd.inputVolume')} icon={<MicIcon size={15} />} value={input.volume / 1.5} onChange={(v) => void lithe?.sound.setInputVolume(v * 1.5)} text={`${Math.round(input.volume * 100)}%`} />
                <Row label={t('settings.snd.muteInput')}>
                  <Toggle label={t('settings.snd.muteInput')} checked={input.muted} onChange={(m) => void lithe?.sound.setInputMuted(m)} />
                </Row>
              </>
            )}
            <Row label={t('settings.snd.noise')} description={t('settings.snd.noise.desc')} anchor="noise">
              <Toggle label={t('settings.snd.noise')} checked={s.sound.noiseSuppression} onChange={(noiseSuppression) => setSettings({ sound: { noiseSuppression } })} />
            </Row>
          </>
        )}
      </Card>

      <SectionTitle anchor="system-sounds">{t('settings.snd.system')}</SectionTitle>
      <Card>
        <Row label={t('settings.snd.alerts')} description={t('settings.snd.alerts.desc')}>
          <Toggle label={t('settings.snd.alerts')} checked={s.sound.alerts} onChange={(alerts) => setSettings({ sound: { alerts } })} />
        </Row>
        <Row label={t('settings.snd.feedback')} description={t('settings.snd.feedback.desc')}>
          <Toggle label={t('settings.snd.feedback')} checked={s.sound.feedback} onChange={(feedback) => setSettings({ sound: { feedback } })} />
        </Row>
      </Card>
    </>
  );
}
