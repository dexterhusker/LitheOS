import { useCallback, useEffect, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import type { IrisChatState, IrisState } from '@shared/iris';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import { Segmented } from '@shared/ui/Segmented';
import { ChatView } from './ChatView';
import { ModelPicker } from './ModelPicker';
import { ModelsView } from './ModelsView';
import { PermissionsView } from './PermissionsView';

export type View = 'chat' | 'models' | 'permissions';
const VIEWS: View[] = ['chat', 'models', 'permissions'];

const NO_CHAT: IrisChatState = { list: [], current: null, busy: false, pending: [], tokensPerSecond: null };

/** IrisAI: the chat, the models on this computer, and what Iris may do and has done. */
export function IrisApp() {
  const state = useTopic<IrisState | null>(window.lithe?.iris, null);
  const chat = useTopic<IrisChatState>(window.lithe?.iris.chat, NO_CHAT);
  const [view, setView] = useState<View>('chat');
  useOpenPaths(
    useCallback((args: string[]) => {
      const wanted = VIEWS.find((v) => args.includes(v));
      if (wanted) setView(wanted);
    }, [])
  );
  // something said to Iris shows where it is answered
  const spoken = chat.current?.messages.filter((m) => m.voice).at(-1)?.id;
  const seen = useRef(spoken);
  useEffect(() => {
    if (spoken && spoken !== seen.current) setView('chat');
    seen.current = spoken;
  }, [spoken]);

  return (
    <AppFrame
      title="IrisAI"
      left={state && <ModelPicker state={state} onManage={() => setView('models')} />}
      right={
        <Segmented<View>
          label={t('iris.app.views')}
          value={view}
          onChange={setView}
          options={VIEWS.map((v) => ({ value: v, label: t(`iris.app.view.${v}` as TranslationKey) }))}
        />
      }
    >
      {state && !state.policy.enabled && (
        <p className="border-b border-line bg-[var(--lithe-warning-soft)] px-4 py-2 text-[12px] text-warning">{t('iris.deny.disabled', { level: state.policy.level })}</p>
      )}
      {!state ? null : view === 'chat' ? (
        <ChatView state={state} chat={chat} onView={setView} />
      ) : view === 'models' ? (
        <ModelsView state={state} tokensPerSecond={chat.tokensPerSecond} />
      ) : (
        <PermissionsView state={state} />
      )}
    </AppFrame>
  );
}
