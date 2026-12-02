import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useEscapeToClose, useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import { wantsTools } from '@shared/irisWork';
import { irisTierInfo, type IrisQuickState, type IrisRouteResult, type IrisState, type SpotlightRequest } from '@shared/iris';
import type { AppInfo } from '@shared/ipc';
import { matchScore } from '@shared/search';
import { AppIcon } from '@shared/ui/AppIcon';
import { Button } from '@shared/ui/Button';
import { MicIcon, PulseIcon, SearchIcon, SparkleIcon } from '@shared/ui/icons';
import { Conversation } from '@shared/ui/iris/Conversation';
import { CodeBlock } from '@shared/ui/iris/Markdown';
import { useVoice, voiceStatusText } from '@shared/ui/iris/Voice';
import { Panel } from '@shared/ui/Panel';

/**
 * LITHE+Space. Iris Pulse reads the field as it is typed (a dry run: nothing happens until
 * Enter) and installed apps are listed beside it. What neither knows is asked of the smallest
 * model downloaded, and "Continue in IrisAI" takes the conversation there.
 */

const lithe = window.lithe;
const k = (s: string) => s as TranslationKey;
const NO_QUICK: IrisQuickState = { conversation: null, busy: false };

type Result = { kind: 'pulse'; route: IrisRouteResult } | { kind: 'app'; app: AppInfo } | { kind: 'ask' };

function ResultRow({ selected, icon, title, note, tone, onPick, onHover }: { selected: boolean; icon: ReactNode; title: string; note: string; tone?: 'warning'; onPick: () => void; onHover: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onMouseMove={onHover}
      onClick={onPick}
      className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left ${selected ? 'bg-selection' : ''}`}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center text-accent">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-[14px]">{title}</span>
      <span className={`max-w-[220px] shrink-0 truncate text-[11px] ${tone === 'warning' ? 'text-warning' : 'text-muted'}`}>{note}</span>
    </button>
  );
}

export function Spotlight() {
  const state = useTopic<IrisState | null>(lithe?.iris, null);
  const quick = useTopic<IrisQuickState>(lithe?.iris.quick, NO_QUICK);
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const request = useTopic<SpotlightRequest | null>(lithe?.iris.spotlight, null);
  const voice = useVoice();
  const [query, setQuery] = useState('');
  const [route, setRoute] = useState<{ query: string; result: IrisRouteResult } | null>(null);
  const [done, setDone] = useState<IrisRouteResult | null>(null);
  const [selected, setSelected] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const latest = useRef('');
  const running = useRef(false);

  const reset = useCallback(() => {
    latest.current = '';
    setQuery('');
    setRoute(null);
    setDone(null);
    setSelected(0);
    field.current?.focus();
  }, []);

  // each opening starts afresh; one made by voice shows what was said
  const opened = useRef(0);
  useEffect(() => {
    if (!request || request.n === opened.current) return;
    opened.current = request.n;
    reset();
    if (request.mode === 'type') void lithe.iris.quick.clear();
  }, [request, reset]);
  useEffect(() => lithe?.shell.onShown(() => field.current?.focus()), []);
  useEscapeToClose();

  const type = (value: string) => {
    latest.current = value;
    setQuery(value);
    setDone(null);
    setSelected(0);
    const q = value.trim();
    if (!q) {
      setRoute(null);
      return;
    }
    // Iris Pulse answers in well under a millisecond: no need to wait for typing to pause
    void lithe.iris.routeFast(q, true).then((result) => {
      if (latest.current === value) setRoute({ query: q, result });
    });
  };

  const q = query.trim();
  const current = route && route.query === q ? route.result : route?.result;
  const matched = q && current?.status === 'matched' ? current : null;
  const results: Result[] = [];
  if (q) {
    if (matched) results.push({ kind: 'pulse', route: matched });
    // "move ~/Success to Documents": work on files, notes or apps goes to Iris first (it carries it out), not to an app that happens to match
    const work = !matched && wantsTools(q) && !!state?.policy.enabled;
    if (work) results.push({ kind: 'ask' });
    const launched = matched?.call?.tool === 'app.launch' ? matched.call.appId : null;
    const found = apps
      .map((app) => ({ app, score: matchScore(q, app.name, [app.genericName, ...app.keywords]) }))
      .filter((x) => x.score >= 40 && x.app.id !== launched)
      .sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name))
      .slice(0, 5);
    for (const { app } of found) results.push({ kind: 'app', app });
    if (state?.policy.enabled && !work) results.push({ kind: 'ask' });
  }

  const ask = (text: string) => {
    reset();
    void lithe.iris.quick.ask(text);
  };

  const run = async (result: Result | undefined) => {
    if (!result || running.current) return;
    if (result.kind === 'app') {
      void lithe.apps.launch(result.app.id);
      lithe.shell.close();
      return;
    }
    if (result.kind === 'ask') {
      ask(q);
      return;
    }
    running.current = true;
    try {
      // Enter can beat the preview of the last keystrokes: read what is there now
      const now = route?.query === q ? route.result : await lithe.iris.routeFast(q, true);
      if (now.status !== 'matched') ask(q);
      else if (now.asks)
        ask(q); // it needs a yes: the card is in the conversation
      else if (!now.reason) setDone(await lithe.iris.routeFast(q, false, 'spotlight'));
    } finally {
      running.current = false;
    }
  };

  const enter = () => {
    // a preview still on its way: Pulse first all the same
    if (q && route?.query !== q && selected === 0) {
      void lithe.iris.routeFast(q, true).then((r) => {
        setRoute({ query: q, result: r });
        if (r.status === 'matched') void run({ kind: 'pulse', route: r });
        else void run(results.find((x) => x.kind !== 'pulse'));
      });
      return;
    }
    void run(results[Math.min(selected, results.length - 1)]);
  };

  const askTier = state?.models.find((m) => m.installed);
  const askNote = !askTier
    ? t('iris.spot.noModel')
    : t('iris.spot.askModel', { model: irisTierInfo(askTier.id).name });
  const listening = voice && (voice.status === 'awaiting' || voice.status === 'transcribing' || voice.status === 'speaking' || voice.status === 'recording');
  const conversation = quick.conversation;

  return (
    <Panel className="w-[640px]">
      <div className="flex items-center gap-3 px-4 py-3">
        <SearchIcon size={20} className="shrink-0 text-muted" />
        <input
          ref={field}
          autoFocus
          value={query}
          maxLength={2000}
          spellCheck={false}
          aria-label={t('iris.spot.placeholder')}
          placeholder={conversation ? t('iris.spot.followUp') : t('iris.spot.placeholder')}
          className="min-w-0 flex-1 bg-transparent text-[18px] text-text outline-none placeholder:text-muted"
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (results.length) setSelected((s) => (Math.min(s, results.length - 1) + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length);
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              enter();
            }
          }}
        />
        {voice?.micOpen && (
          <span data-tip={voiceStatusText(voice, state?.policy.level ?? 0)} className={`flex shrink-0 ${listening ? 'animate-pulse text-accent' : 'text-success'}`}>
            <MicIcon size={18} />
          </span>
        )}
      </div>

      {listening && (
        <p role="status" className="border-t border-line px-4 py-2 text-[12px] font-medium text-accent">
          {voiceStatusText(voice, state?.policy.level ?? 0)}
        </p>
      )}
      {state && !state.policy.enabled && <p className="border-t border-line px-4 py-2 text-[12px] text-warning">{t('iris.deny.disabled', { level: state.policy.level })}</p>}
      {state && state.policy.enabled && !state.pulse.active && <p className="border-t border-line px-4 py-2 text-[12px] text-muted">{t('iris.reply.pulseOff')}</p>}

      {results.length > 0 && !done && (
        <div role="listbox" aria-label={t('iris.spot.results')} className="max-h-[360px] overflow-y-auto border-t border-line p-1.5">
          {results.map((r, i) => {
            const common = { selected: i === Math.min(selected, results.length - 1), onHover: () => setSelected(i), onPick: () => void run(r) };
            if (r.kind === 'pulse') {
              const blocked = !!r.route.reason;
              return (
                <ResultRow
                  key="pulse"
                  {...common}
                  icon={<PulseIcon size={18} />}
                  title={r.route.reply}
                  tone={blocked || r.route.asks ? 'warning' : undefined}
                  note={t(k(blocked ? 'iris.spot.blocked' : r.route.asks ? 'iris.spot.asks' : 'iris.spot.pulse'))}
                />
              );
            }
            if (r.kind === 'app') return <ResultRow key={r.app.id} {...common} icon={<AppIcon src={r.app.icon} name={r.app.name} size={24} />} title={r.app.name} note={t('iris.spot.app')} />;
            return <ResultRow key="ask" {...common} icon={<SparkleIcon size={18} />} title={t('iris.spot.ask', { text: q })} note={askNote} />;
          })}
        </div>
      )}

      {done && (
        <div className="border-t border-line px-4 py-3">
          <p role="status" className={`flex items-center gap-2 text-[14px] [user-select:text] ${done.status === 'done' ? 'text-text' : 'text-warning'}`}>
            <PulseIcon size={16} className="shrink-0 text-accent" />
            {done.reply}
          </p>
          {done.output && <CodeBlock language="" code={done.output} maxHeight={200} />}
        </div>
      )}

      {conversation && state && !q && (
        <div className="border-t border-line">
          <Conversation conversation={conversation} state={state} className="max-h-[380px]" compact />
          <div className="flex items-center gap-2 border-t border-line px-3 py-2">
            <span className="flex-1" />
            {quick.busy && <Button onClick={() => void lithe.iris.quick.stop()}>{t('iris.chat.stop')}</Button>}
            <Button
              variant="primary"
              onClick={() => {
                void lithe.iris.quick.promote().then(() => lithe.shell.close());
              }}
            >
              <SparkleIcon size={13} />
              {t('iris.spot.continue')}
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
