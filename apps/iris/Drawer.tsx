import { useState } from 'react';
import { t, type TranslationKey } from '@shared/i18n';
import { Button, IconButton } from '@shared/ui/Button';
import { CloseIcon, CopyIcon } from '@shared/ui/icons';
import { highlight } from '@shared/ui/iris/highlight';
import { copyText, type Artifact } from '@shared/ui/iris/Markdown';

const k = (s: string) => s as TranslationKey;

/** The split pane for code, scripts and reports: one tab each, copy, and Send to VS Code. */
export function Drawer({ artifacts, shown, onShow, onClose }: { artifacts: Artifact[]; shown: Artifact; onShow: (id: string) => void; onClose: () => void }) {
  const [note, setNote] = useState<{ for: string; text: string; failed: boolean } | null>(null);
  const send = async () => {
    const r = await window.lithe.iris.sendToVsCode(shown.language, shown.content);
    setNote({
      for: shown.id,
      failed: !r.ok,
      text: r.ok ? t('iris.code.sent', { editor: r.editor, path: r.path }) : t(k(`iris.code.error.${r.error}`)),
    });
  };
  return (
    <aside className="flex w-[44%] min-w-[300px] shrink-0 flex-col border-l border-line bg-surface">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
        <div role="tablist" className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {artifacts.map((a) => (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={a.id === shown.id}
              onClick={() => onShow(a.id)}
              className={`max-w-[170px] shrink-0 truncate rounded-[6px] px-2 py-1 text-[12px] ${a.id === shown.id ? 'bg-selection font-medium text-text' : 'text-muted hover:bg-hover'}`}
            >
              {a.title}
            </button>
          ))}
        </div>
        <IconButton aria-label={t('common.close')} onClick={onClose}>
          <CloseIcon size={14} />
        </IconButton>
      </div>
      <pre className="m-0 min-h-0 flex-1 overflow-auto bg-bg px-3 py-2.5 font-mono text-[12px] leading-relaxed text-text [user-select:text]">{highlight(shown.content, shown.language)}</pre>
      <div className="flex flex-col gap-1.5 border-t border-line px-3 py-2">
        {note?.for === shown.id && <p className={`break-all text-[12px] [user-select:text] ${note.failed ? 'text-danger' : 'text-muted'}`}>{note.text}</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={() => copyText(shown.content)}>
            <CopyIcon size={13} />
            {t('iris.code.copy')}
          </Button>
          <Button variant="primary" onClick={() => void send()}>
            {t('iris.code.send')}
          </Button>
        </div>
      </div>
    </aside>
  );
}
