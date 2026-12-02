import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t, type TranslationKey } from '@shared/i18n';
import { IRIS_ATTACHMENT_KINDS, type IrisAttachmentKind, type IrisChatState, type IrisState, type IrisTalkResult, type IrisVoiceState } from '@shared/iris';
import { Button, IconButton } from '@shared/ui/Button';
import { CloseIcon, MicIcon, PlusIcon } from '@shared/ui/icons';
import { attachmentName, AttachmentIcon } from '@shared/ui/iris/Conversation';
import { voiceStatusText } from '@shared/ui/iris/Voice';
import { Spinner } from '@shared/ui/Spinner';

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;

/** An "@" being typed at the cursor: where it starts, and what follows it. */
function mention(text: string, caret: number): { from: number; typed: string } | null {
  const m = /(?:^|\s)@(\w*)$/.exec(text.slice(0, caret));
  return m ? { from: caret - m[1]!.length - 1, typed: m[1]!.toLowerCase() } : null;
}

/** Longer than this is "held down": letting go ends the recording. A shorter press leaves it on. */
const HOLD_MS = 400;

function useTalk(onText: (text: string) => void, onError: (message: string) => void) {
  const [talking, setTalking] = useState(false);
  const [working, setWorking] = useState(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const on = useRef(false);
  const failed = (r: IrisTalkResult) => {
    if (!r.ok) onError(t(k(`iris.talk.error.${r.error}`)));
  };
  const start = () => {
    if (on.current) return;
    on.current = true;
    setTalking(true);
    chain.current = lithe.iris.voice.talk('start').then((r) => {
      if (r.ok) return;
      on.current = false;
      setTalking(false);
      failed(r);
    });
  };
  const stop = () => {
    void chain.current.then(async () => {
      if (!on.current) return;
      on.current = false;
      setTalking(false);
      setWorking(true);
      const r = await lithe.iris.voice.talk('stop');
      setWorking(false);
      if (r.ok) onText(r.text);
      else failed(r);
    });
  };
  // leaving the view mustn't leave the microphone open
  useEffect(() => () => void (on.current && lithe.iris.voice.talk('cancel')), []);
  return { talking, working, start, stop };
}

export function Composer({
  state,
  chat,
  voice,
  onWakeSettings,
}: {
  state: IrisState;
  chat: IrisChatState;
  voice: IrisVoiceState | null;
  onWakeSettings: () => void;
}) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const disabled = !state.policy.enabled;
  const talk = useTalk(
    (heard) => {
      setText((old) => (old.trim() ? `${old.trimEnd()} ${heard}` : heard));
      field.current?.focus();
    },
    (message) => setError(message)
  );

  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(160, el.scrollHeight)}px`;
  }, [text]);
  useEffect(() => field.current?.focus(), [chat.current?.id]);

  const at = mention(text, caret);
  const options = menu ? [...IRIS_ATTACHMENT_KINDS] : at ? IRIS_ATTACHMENT_KINDS.filter((kind) => kind.startsWith(at.typed)) : [];

  const attach = (kind: IrisAttachmentKind) => {
    if (at && !menu) {
      setText(text.slice(0, at.from) + text.slice(caret));
      setCaret(at.from);
    }
    setMenu(false);
    setError(null);
    void lithe.iris.chat.attach(kind).then((r) => {
      if (!r.ok && r.error !== 'cancelled') setError(t(k(`iris.attach.error.${r.error}`)));
      field.current?.focus();
    });
  };

  const send = () => {
    if (disabled || !text.trim()) return;
    setError(null);
    void lithe.iris.chat.send(text.trim());
    setText('');
    setCaret(0);
  };

  // typing the whole word attaches at once: "@terminal "
  const change = (value: string, cursor: number) => {
    setText(value);
    setCaret(cursor);
    setPick(0);
    setMenu(false);
  };

  const press = () => {
    if (talk.talking) {
      talk.stop();
      return;
    }
    const down = Date.now();
    talk.start();
    const release = () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      if (Date.now() - down >= HOLD_MS) talk.stop();
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
  };

  const listening = !!voice?.micOpen && voice.wake;
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 pb-3">
      {listening && (
        <button
          type="button"
          onClick={onWakeSettings}
          data-wake-badge
          className="mb-1.5 flex items-center gap-1.5 rounded-full bg-[var(--lithe-success-soft)] px-2.5 py-1 text-[11px] font-medium text-success"
        >
          <span className="h-2 w-2 rounded-full bg-success" />
          {voiceStatusText(voice, state.policy.level)}
        </button>
      )}
      {(error || talk.working) && (
        <p role="status" className={`mb-1.5 flex items-center gap-1.5 px-1 text-[12px] ${error ? 'text-danger' : 'text-muted'}`}>
          {talk.working && <Spinner size={11} />}
          {talk.working ? t('iris.voice.status.transcribing') : error}
        </p>
      )}
      <div className="relative rounded-lg border border-line-strong bg-field p-2 focus-within:outline focus-within:outline-2 focus-within:outline-[var(--lithe-focus-ring)]">
        {options.length > 0 && !disabled && (
          <div role="listbox" aria-label={t('iris.attach')} className="absolute bottom-full left-2 z-40 mb-1.5 w-[300px] rounded-md border border-line-strong bg-popup-solid p-1 shadow-panel">
            {options.map((kind, i) => (
              <button
                key={kind}
                type="button"
                role="option"
                aria-selected={i === pick}
                onMouseMove={() => setPick(i)}
                // before the field loses its cursor
                onMouseDown={(e) => {
                  e.preventDefault();
                  attach(kind);
                }}
                className={`flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left ${i === pick ? 'bg-selection' : ''}`}
              >
                <AttachmentIcon kind={kind} />
                <span className="font-mono text-[12px] font-semibold">@{kind}</span>
                <span className="truncate text-[12px] text-muted">{t(k(`iris.attach.${kind}`))}</span>
              </button>
            ))}
          </div>
        )}
        {chat.pending.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {chat.pending.map((a) => (
              <span key={a.id} data-tip={a.kind === 'terminal' ? undefined : a.detail} className="flex items-center gap-1.5 rounded-full bg-control py-0.5 pl-2 pr-1 text-[12px]">
                <AttachmentIcon kind={a.kind} />
                <span className="max-w-[220px] truncate">{attachmentName(a)}</span>
                {a.truncated && <span className="text-[11px] text-warning">{t('iris.attach.truncated')}</span>}
                <button type="button" aria-label={t('common.remove')} className="flex rounded-full p-0.5 text-muted hover:bg-pressed hover:text-text" onClick={() => void lithe.iris.chat.detach(a.id)}>
                  <CloseIcon size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={field}
          rows={1}
          value={text}
          disabled={disabled}
          maxLength={100_000}
          placeholder={t('iris.composer.placeholder')}
          aria-label={t('iris.composer.placeholder')}
          className="block w-full resize-none bg-transparent px-1 text-[13px] leading-relaxed text-text outline-none placeholder:text-muted"
          onChange={(e) => change(e.target.value, e.target.selectionStart)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (options.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                e.preventDefault();
                attach(options[Math.min(pick, options.length - 1)]!);
                return;
              }
              if (e.key === 'Escape') {
                setMenu(false);
                setCaret(-1);
                return;
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="mt-1 flex items-center gap-1.5">
          <IconButton aria-label={t('iris.attach')} data-tip={t('iris.attach')} disabled={disabled} active={menu} onClick={() => setMenu(!menu)}>
            <PlusIcon size={15} />
          </IconButton>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted">{t('iris.composer.hint')}</span>
          <IconButton
            aria-label={t('iris.talk')}
            aria-pressed={talk.talking}
            data-tip={voice?.canTalk ? t('iris.talk') : t('iris.talk.unavailable')}
            active={talk.talking}
            className="touch-none"
            // (a disabled button gets no pointer events, so no tooltip saying why)
            aria-disabled={!voice?.canTalk}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              if (voice?.canTalk || talk.talking) press();
              else onWakeSettings();
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && (voice?.canTalk || talk.talking)) {
                e.preventDefault();
                if (talk.talking) talk.stop();
                else talk.start();
              }
            }}
          >
            <MicIcon size={16} className={voice?.canTalk ? '' : 'opacity-40'} />
          </IconButton>
          {chat.busy ? (
            <Button onClick={() => void lithe.iris.chat.stop()}>{t('iris.chat.stop')}</Button>
          ) : (
            <Button variant="primary" disabled={disabled || !text.trim()} onClick={send}>
              {t('iris.chat.send')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
