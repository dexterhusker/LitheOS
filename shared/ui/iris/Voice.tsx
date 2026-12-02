import { useEffect, useState, type ReactNode } from 'react';
import { useTopic } from '../../app/hooks';
import { getLanguage, t, type TranslationKey } from '../../i18n';
import { irisVoiceModelInfo, validWakePhrase, WAKE_PHRASE_MAX, WAKE_PHRASES, type IrisState, type IrisVoiceState } from '../../iris';
import type { Settings } from '../../settingsSchema';
import { Card, Note, Row } from '../Card';
import { MicIcon } from '../icons';
import { Badge } from '../Pills';
import { Select } from '../Select';
import { TextField } from '../TextField';
import { Toggle } from '../Toggle';

/**
 * Voice Wake Call, in IrisAI and in Settings → Iris AI. Both read and write the same settings,
 * so they always agree.
 */

const k = (s: string) => s as TranslationKey;
const set = (voice: Partial<Settings['iris']['voice']>) => window.lithe?.settings.set({ iris: { voice } });

export const useVoice = () => useTopic<IrisVoiceState | null>(window.lithe?.iris.voice, null);

export function voiceStatusText(v: IrisVoiceState, level: number): string {
  return t(k(`iris.voice.status.${v.status}`), { phrase: v.phrase, level });
}

/** The wake phrase; '' (the language's own) shows as its placeholder. */
function PhraseField({ stored, disabled }: { stored: string; disabled: boolean }) {
  const standard = WAKE_PHRASES[getLanguage()];
  const [text, setText] = useState(stored || standard);
  useEffect(() => setText(stored || standard), [stored, standard]);
  const empty = !text.trim();
  const valid = empty || validWakePhrase(text);
  const save = () => {
    if (!valid) return;
    const wanted = empty || text.trim() === standard ? '' : text.trim();
    if (wanted !== stored) set({ phrase: wanted });
    if (empty) setText(standard);
  };
  return (
    <TextField
      className="w-[200px]"
      value={text}
      placeholder={standard}
      maxLength={WAKE_PHRASE_MAX}
      disabled={disabled}
      invalid={!valid}
      aria-label={t('iris.voice.phrase')}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') save();
      }}
    />
  );
}

/** `full`: IrisAI's, with spoken replies and the speech model. `footer`: more rows. */
export function VoiceCard({ s, voice, full = false, footer }: { s: IrisState; voice: Settings['iris']['voice']; full?: boolean; footer?: ReactNode }) {
  const live = useVoice();
  if (!live) return null;
  const blocked = !live.wakeAllowed;
  const installed = s.voiceModels.filter((m) => m.installed);
  return (
    <>
      <Card>
        <Row
          icon={<MicIcon size={20} />}
          label={t('iris.voice.wake')}
          description={t('iris.voice.wake.desc')}
          disabled={blocked}
          badge={blocked ? <Badge tone="warning">{s.policy.followSecurityLevel ? t('settings.iris.cap.blocked', { level: s.policy.level }) : t('iris.access.block')}</Badge> : undefined}
        >
          <Toggle label={t('iris.voice.wake')} checked={!blocked && live.wake} disabled={blocked} onChange={(wake) => set({ wake })} />
        </Row>
        <Row label={t('iris.voice.phrase')} description={t('iris.voice.phrase.desc')} disabled={blocked}>
          <PhraseField stored={voice.phrase} disabled={blocked} />
        </Row>
        <Row
          label={t('iris.voice.status')}
          description={
            <span className={live.status === 'no-model' || live.status === 'no-runtime' || live.status === 'no-mic' ? 'text-warning' : ''}>
              {voiceStatusText(live, s.policy.level)}
              {live.error && live.status === 'no-mic' ? ` ${live.error}` : ''}
            </span>
          }
        >
          {live.micOpen && <Badge tone="success">{t('iris.voice.micOpen')}</Badge>}
        </Row>
        {full && (
          <>
            <Row
              label={t('iris.voice.replies')}
              description={live.tts ? t('iris.voice.replies.desc', { program: live.tts }) : t('iris.voice.replies.none')}
              disabled={!live.tts}
            >
              <Toggle label={t('iris.voice.replies')} checked={!!live.tts && voice.replies} disabled={!live.tts} onChange={(replies) => set({ replies })} />
            </Row>
            {installed.length > 1 && (
              <Row label={t('iris.voice.model')}>
                <Select
                  label={t('iris.voice.model')}
                  value={voice.model || 'auto'}
                  options={[{ value: 'auto', label: t('iris.voice.model.auto') }, ...installed.map((m) => ({ value: m.id as string, label: irisVoiceModelInfo(m.id).name }))]}
                  onChange={(v) => set({ model: v === 'auto' ? '' : (v as Settings['iris']['voice']['model']) })}
                />
              </Row>
            )}
          </>
        )}
        {footer}
      </Card>
      <Note>{t('iris.voice.privacy')}</Note>
    </>
  );
}
