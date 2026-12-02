import { useEffect, useState } from 'react';
import { t } from '@shared/i18n';
import type { IrisChatState, IrisState } from '@shared/iris';
import { Button, IconButton } from '@shared/ui/Button';
import { PlusIcon, SparkleIcon, TrashIcon } from '@shared/ui/icons';
import { artifactsOf, Conversation } from '@shared/ui/iris/Conversation';
import { useVoice } from '@shared/ui/iris/Voice';
import { Composer } from './Composer';
import { Drawer } from './Drawer';
import type { View } from './IrisApp';

const lithe = window.lithe;

export function ChatView({ state, chat, onView }: { state: IrisState; chat: IrisChatState; onView: (v: View) => void }) {
  const voice = useVoice();
  const [shownId, setShownId] = useState<string | null>(null);
  const artifacts = artifactsOf(chat.current);
  const shown = artifacts.find((a) => a.id === shownId) ?? null;
  useEffect(() => setShownId(null), [chat.current?.id]);

  return (
    <div className="flex h-full min-h-0">
      <nav aria-label={t('iris.chat.history')} className="flex w-[200px] shrink-0 flex-col border-r border-line bg-surface">
        <div className="p-2">
          <Button className="w-full" onClick={() => void lithe.iris.chat.new()}>
            <PlusIcon size={13} />
            {t('iris.chat.new')}
          </Button>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {chat.list.map((c) => (
            <li key={c.id} className={`group flex items-center rounded-[7px] ${c.id === chat.current?.id ? 'bg-selection' : 'hover:bg-hover'}`}>
              <button type="button" className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-[12px]" onClick={() => void lithe.iris.chat.open(c.id)}>
                {c.title}
              </button>
              <IconButton aria-label={t('iris.chat.delete')} data-tip={t('iris.chat.delete')} className="!h-6 !w-6 opacity-0 focus:opacity-100 group-hover:opacity-100" onClick={() => void lithe.iris.chat.remove(c.id)}>
                <TrashIcon size={12} />
              </IconButton>
            </li>
          ))}
        </ul>
      </nav>
      <section className="flex min-w-0 flex-1 flex-col">
        {chat.current ? (
          <Conversation conversation={chat.current} state={state} onOpen={setShownId} className="min-h-0 flex-1" />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-y-auto px-6 text-center">
            <SparkleIcon size={34} className="text-accent" />
            <h1 className="m-0 text-[18px] font-semibold">{t('iris.chat.welcome')}</h1>
            <p className="m-0 max-w-[440px] text-[13px] leading-relaxed text-muted">{t(state.selected ? 'iris.chat.welcome.model' : 'iris.chat.welcome.pulse')}</p>
          </div>
        )}
        <Composer state={state} chat={chat} voice={voice} onWakeSettings={() => onView('permissions')} />
      </section>
      {shown && <Drawer artifacts={artifacts} shown={shown} onShow={setShownId} onClose={() => setShownId(null)} />}
    </div>
  );
}
