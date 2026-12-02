import { createContext, useContext, useEffect, useRef } from 'react';
import { t, type TranslationKey } from '../../i18n';
import { irisTierInfo, isIrisTier, type IrisCard, type IrisCardDecision, type IrisConversation, type IrisEngine, type IrisMessage, type IrisState } from '../../iris';
import { bytes } from '../bytes';
import { Button } from '../Button';
import { DocumentIcon, FolderIcon, MicIcon, ShieldIcon, SparkleIcon, TerminalIcon } from '../icons';
import { Badge } from '../Pills';
import { Spinner } from '../Spinner';
import { canDownload, DownloadProgress, downloadRunning } from './DownloadRow';
import { CodeBlock, Markdown, segments, type Artifact } from './Markdown';

/** A conversation as IrisAI and the quick search show it. */

const k = (s: string) => s as TranslationKey;

export const engineName = (e: IrisEngine): string => (isIrisTier(e) ? irisTierInfo(e).name : 'Iris Pulse');

/** The code blocks of the answers and what tools printed: what the drawer can show. */
export function artifactsOf(c: IrisConversation | null): Artifact[] {
  const out: Artifact[] = [];
  for (const m of c?.messages ?? []) {
    if (m.role !== 'assistant') continue;
    for (const card of m.cards ?? []) {
      if (card.output) out.push({ id: `${card.id}:out`, language: '', content: card.output, title: card.title });
      if (card.content) out.push({ id: `${card.id}:content`, language: card.detail.split('.').pop() ?? '', content: card.content, title: card.detail.split('/').pop() ?? card.title });
    }
    let n = 0;
    for (const s of segments(m.text)) {
      if (s.kind !== 'code') continue;
      out.push({ id: `${m.id}:${n}`, language: s.language, content: s.code, title: `${s.language || t('iris.code.output')} ${n + 1}` });
      n += 1;
    }
  }
  return out;
}

export const attachmentName = (a: { kind: string; label: string; detail: string }): string =>
  a.kind === 'terminal' ? t(a.detail === 'journal' ? 'iris.attach.journal' : 'iris.attach.terminalOutput') : a.label;

export const AttachmentIcon = ({ kind }: { kind: string }) => (kind === 'folder' ? <FolderIcon size={13} /> : kind === 'terminal' ? <TerminalIcon size={13} /> : <DocumentIcon size={13} />);

/** The quick search shows the same cards smaller: status in one line, the exact thing being approved, the buttons. */
const CompactContext = createContext(false);

function CardView({ card, onOpen }: { card: IrisCard; onOpen?: (id: string) => void }) {
  const compact = useContext(CompactContext);
  const answer = (decision: IrisCardDecision) => void window.lithe?.iris.answerCard(card.id, decision);
  const pending = card.state === 'pending';
  return (
    <div className={`rounded-md border bg-surface-solid ${compact ? 'my-1 p-2' : 'my-2 p-3'} ${pending ? 'border-accent' : 'border-line'}`}>
      <div className="flex items-start gap-2">
        <ShieldIcon size={15} className={`mt-[2px] shrink-0 ${pending ? 'text-accent' : 'text-muted'}`} />
        <p className="min-w-0 flex-1 text-[13px] font-medium text-text">{card.title}</p>
        {card.state === 'running' && <Spinner size={12} />}
        {!pending && card.state !== 'running' && (
          <Badge tone={card.state === 'done' ? 'success' : card.state === 'cancelled' || card.state === 'queued' ? 'neutral' : 'warning'}>{t(k(`iris.card.${card.state}`))}</Badge>
        )}
      </div>
      {/* the exact command or path being approved, whole */}
      {card.detail && <pre className={`mb-0 mt-2 ${compact ? 'max-h-24' : 'max-h-40'} overflow-auto whitespace-pre-wrap break-all rounded-sm bg-bg px-2.5 py-1.5 font-mono text-[12px] text-text [user-select:text]`}>{card.detail}</pre>}
      {card.diff && (
        <pre className="mb-0 mt-2 max-h-52 overflow-auto rounded-sm bg-bg px-2.5 py-1.5 font-mono text-[12px] leading-relaxed [user-select:text]">
          {card.diff.map((l, i) => (
            <div key={i} className={`whitespace-pre-wrap break-all ${l.sign === '+' ? 'bg-[var(--lithe-success-soft)] text-success' : l.sign === '-' ? 'bg-[var(--lithe-danger-soft)] text-danger' : 'text-muted'}`}>
              {l.sign} {l.text}
            </div>
          ))}
        </pre>
      )}
      {card.content !== undefined && !card.diff && <CodeBlock language="" code={card.content} maxHeight={200} onOpen={onOpen ? () => onOpen(`${card.id}:content`) : undefined} />}
      {pending && (
        <div className="mt-2.5 flex flex-wrap justify-end gap-2">
          <Button onClick={() => answer('deny')}>{t('iris.ask.deny')}</Button>
          <Button onClick={() => answer('session')}>{t('iris.ask.session')}</Button>
          <Button variant="primary" onClick={() => answer('once')}>
            {t('iris.ask.once')}
          </Button>
        </div>
      )}
      {card.reply && !pending && <p className="mt-1.5 text-[12px] text-muted [user-select:text]">{card.reply}</p>}
      {card.output && <CodeBlock language="" code={card.output} maxHeight={compact ? 90 : 140} onOpen={onOpen ? () => onOpen(`${card.id}:out`) : undefined} />}
    </div>
  );
}

/** No model can answer: one click puts that right. */
function InstallPrompt({ state, error }: { state: IrisState; error: 'no-model' | 'off' }) {
  const lithe = window.lithe;
  const installed = state.models.filter((m) => m.installed);
  const smallest = state.models[0]!;
  const info = irisTierInfo(smallest.id);
  // an older message, put right since: no button left to press
  if (state.llm.enabled && installed.length) return <p className="mt-1.5 text-[12px] text-success">{t('iris.install.ready')}</p>;
  if (error === 'off' || installed.length) {
    return (
      <Button
        variant="primary"
        className="mt-2"
        disabled={!state.llm.allowed}
        onClick={() => lithe.settings.set({ iris: { llm: true, ...(state.selected ? {} : installed[0] ? { model: installed[0].id } : {}) } })}
      >
        {t('iris.install.turnOn')}
      </Button>
    );
  }
  const downloading = state.download?.tier === smallest.id;
  return (
    <div className="mt-2">
      {!downloading && (
        <Button
          variant="primary"
          disabled={!canDownload(state) || downloadRunning(state)}
          onClick={() => {
            lithe.settings.set({ iris: { llm: true } });
            void lithe.iris.downloadTier(smallest.id, 'start');
          }}
        >
          {t('iris.install.button', { model: info.name, size: bytes(info.size) })}
        </Button>
      )}
      {!state.policy.network && <p className="mt-1.5 text-[12px] text-warning">{t('settings.iris.error.blocked')}</p>}
      {downloading && (
        <div className="-mx-4">
          <DownloadProgress state={state} id={smallest.id} label={info.name} />
        </div>
      )}
    </div>
  );
}

function MessageView({ m, state, onOpen }: { m: IrisMessage; state: IrisState; onOpen?: (artifact: string) => void }) {
  if (m.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1">
        {m.attachments && (
          <div className="flex flex-wrap justify-end gap-1">
            {m.attachments.map((a) => (
              <span key={a.id} data-tip={a.detail} className="flex items-center gap-1 rounded-full bg-control px-2 py-0.5 text-[11px] text-muted">
                <AttachmentIcon kind={a.kind} />
                {attachmentName(a)}
              </span>
            ))}
          </div>
        )}
        <div className="flex max-w-[85%] items-start gap-1.5 rounded-lg bg-selection px-3 py-2">
          {m.voice && <MicIcon size={14} className="mt-[3px] shrink-0 text-accent" aria-label={t('iris.log.source.voice')} />}
          <p className="m-0 whitespace-pre-wrap break-words [user-select:text]">{m.text}</p>
        </div>
      </div>
    );
  }
  const streaming = m.status === 'streaming';
  const waiting = m.cards?.some((c) => c.state === 'pending');
  const failedWithPrompt = m.error === 'no-model' || m.error === 'off';
  return (
    <div className="min-w-0">
      {m.engine && (
        <p className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-muted">
          <SparkleIcon size={12} />
          {m.auto && isIrisTier(m.engine) ? `Iris Auto · ${irisTierInfo(m.engine).name.replace(/^Iris /, '')}` : engineName(m.engine)}
        </p>
      )}
      {m.cards?.map((card) => <CardView key={card.id} card={card} onOpen={onOpen} />)}
      {m.text && (m.engine !== 'iris-pulse' || !m.cards?.some((c) => c.reply === m.text)) && (
        <div className={m.status === 'error' ? 'text-muted' : 'text-text'}>
          <Markdown text={m.text} onOpen={onOpen ? (n) => onOpen(`${m.id}:${n}`) : undefined} />
        </div>
      )}
      {failedWithPrompt && <InstallPrompt state={state} error={m.error as 'no-model' | 'off'} />}
      {streaming && !m.text && !waiting && <Spinner size={13} />}
      {m.status === 'stopped' && <p className="mt-1 text-[11px] text-muted">{t('iris.chat.stopped')}</p>}
    </div>
  );
}

export function Conversation({
  conversation,
  state,
  onOpen,
  className = '',
  compact = false,
}: {
  conversation: IrisConversation;
  state: IrisState;
  onOpen?: (artifact: string) => void;
  className?: string;
  /** Smaller cards (the quick search). */
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  // follow the answer as it is written, unless the reader scrolled up
  const stick = useRef(true);
  useEffect(() => {
    stick.current = true;
  }, [conversation.id, conversation.messages.length]);
  useEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  return (
    <div
      ref={box}
      className={`overflow-y-auto ${className}`}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      <CompactContext.Provider value={compact}>
        <div className={`mx-auto flex max-w-[760px] flex-col px-4 ${compact ? 'gap-2 py-2' : 'gap-4 py-4'}`}>
          {conversation.messages.map((m) => (
            <MessageView key={m.id} m={m} state={state} onOpen={onOpen} />
          ))}
        </div>
      </CompactContext.Provider>
    </div>
  );
}
