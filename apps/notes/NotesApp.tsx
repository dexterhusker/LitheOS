import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, tn } from '@shared/i18n';
import type { GraphHit, NoteMeta } from '@shared/graph';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import { Button, IconButton } from '@shared/ui/Button';
import { CheckIcon, PlusIcon, SearchIcon, TrashIcon } from '@shared/ui/icons';
import { Markdown } from '@shared/ui/iris/Markdown';
import { Segmented } from '@shared/ui/Segmented';
import { TextField } from '@shared/ui/TextField';

const lithe = window.lithe;
const NO_NOTES: NoteMeta[] = [];
const SAVE_DELAY = 600;

type Mode = 'edit' | 'preview';

const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/**
 * Notes: a fast Markdown scratchpad. Notes are plain .md files in one folder; saving also
 * writes them to the Personal Graph (system side), which is how Iris finds them. The window
 * reports the open note and the selected text, so "summarize this" works without copy-paste.
 */
export function NotesApp() {
  const notes = useTopic(lithe?.notes, NO_NOTES);
  const [current, setCurrent] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const [mode, setMode] = useState<Mode>('edit');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<GraphHit[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const live = useRef({ current, text, saved });
  live.current = { current, text, saved };
  const dirty = current !== null && text !== saved;
  useEffect(() => lithe?.frame.setEdited(dirty), [dirty]);

  // ------------------------------------------------------------ saving

  const flush = useCallback(async (): Promise<boolean> => {
    const { current: path, text: body, saved: was } = live.current;
    if (!path || body === was) return true;
    const ok = (await lithe?.notes.write(path, body)) ?? false;
    if (ok && live.current.current === path) setSaved(body);
    if (!ok) setMessage(t('notes.saveFailed'));
    return ok;
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const timer = setTimeout(() => void flush(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [text, dirty, flush]);

  // ------------------------------------------------------------ opening

  const open = useCallback(
    async (path: string) => {
      if (path === live.current.current) return;
      if (!(await flush())) return;
      const body = await lithe?.notes.read(path);
      if (body === null || body === undefined) return setMessage(t('notes.openFailed'));
      setCurrent(path);
      setText(body);
      setSaved(body);
      setMessage(null);
      lithe?.graph.report({ item: path, selection: null });
    },
    [flush]
  );

  useOpenPaths((paths) => {
    const md = paths.find((p) => p.toLowerCase().endsWith('.md'));
    if (md) void open(md);
  });

  // the newest note opens first, unless one was asked for
  const first = useRef(false);
  useEffect(() => {
    if (first.current || !notes.length) return;
    first.current = true;
    setTimeout(() => {
      if (!live.current.current) void open(notes[0]!.path);
    }, 150);
  }, [notes, open]);

  const create = useCallback(async () => {
    if (!(await flush())) return;
    const path = await lithe?.notes.create(t('notes.untitled'), '');
    if (!path) return setMessage(t('notes.createFailed'));
    setQuery('');
    setCurrent(path);
    setText('');
    setSaved('');
    setMode('edit');
    lithe?.graph.report({ item: path, selection: null });
    setTimeout(() => field.current?.focus(), 50);
  }, [flush]);

  const remove = async () => {
    const path = live.current.current;
    if (!path || !lithe) return;
    const name = notes.find((n) => n.path === path)?.name ?? '';
    const choice = await lithe.shell.choose({
      kind: 'choice',
      title: t('notes.delete.title', { name }),
      message: t('notes.delete.message'),
      buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('notes.delete'), danger: true }],
    });
    if (choice !== 'delete') return;
    if (await lithe.notes.remove(path)) {
      setCurrent(null);
      setText('');
      setSaved('');
      lithe.graph.report({ item: null, selection: null });
    }
  };

  const toTasks = async () => {
    if (!current || !lithe || !(await flush())) return;
    const n = await lithe.notes.toTasks(current);
    setMessage(n < 0 ? t('notes.toTasks.failed') : n === 0 ? t('notes.toTasks.none') : tn('notes.toTasks.done', n, { count: n }));
  };

  // ------------------------------------------------------------ searching

  useEffect(() => {
    const q = query.trim();
    if (!q) return setHits(null);
    let current = true;
    void lithe?.graph.search(q, 30).then((h) => current && setHits(h));
    return () => {
      current = false;
    };
  }, [query, notes]);

  const shown = useMemo(() => {
    if (hits === null) return notes.map((n) => ({ meta: n, snippet: n.preview }));
    return hits.map((h) => ({ meta: notes.find((n) => n.path === h.entity.path) ?? { path: h.entity.path ?? h.entity.id, name: h.entity.title, preview: '', updated: h.entity.updated }, snippet: h.snippet }));
  }, [hits, notes]);

  // ------------------------------------------------------------ keys

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key === 'n') (e.preventDefault(), void create());
      else if (e.key === 'f') (e.preventDefault(), search.current?.focus());
      else if (e.key === 's') (e.preventDefault(), void flush());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [create, flush]);

  const words = useMemo(() => (text.trim() ? text.trim().split(/\s+/).length : 0), [text]);
  const reportSelection = () => {
    const el = field.current;
    if (!el) return;
    const sel = el.selectionEnd > el.selectionStart ? el.value.slice(el.selectionStart, el.selectionEnd) : null;
    lithe?.graph.report({ selection: sel });
  };

  return (
    <AppFrame
      title={t('app.notes')}
      onClose={() => void flush().then((ok) => ok && lithe?.frame.close())}
      right={
        <>
          <Segmented<Mode>
            label={t('notes.mode')}
            value={mode}
            onChange={setMode}
            options={[{ value: 'edit', label: t('notes.edit') }, { value: 'preview', label: t('notes.preview') }]}
          />
          <IconButton aria-label={t('notes.new')} data-tip={t('notes.new')} onClick={() => void create()}>
            <PlusIcon size={16} />
          </IconButton>
        </>
      }
    >
      <div className="flex h-full min-h-0">
        <aside className="flex w-[260px] shrink-0 flex-col border-r border-line bg-surface-solid">
          <div className="p-2">
            <TextField ref={search} value={query} placeholder={t('notes.search')} aria-label={t('notes.search')} leading={<SearchIcon size={15} />} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1.5" aria-label={t('app.notes')}>
            {shown.length === 0 && <li className="px-3 py-6 text-center text-[12px] text-muted">{query ? t('notes.noResults') : t('notes.empty')}</li>}
            {shown.map(({ meta, snippet }) => (
              <li key={meta.path}>
                <button
                  type="button"
                  onClick={() => void open(meta.path)}
                  className={`flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left ${meta.path === current ? 'bg-selection' : 'hover:bg-hover'}`}
                >
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{meta.name}</span>
                    <span className="shrink-0 text-[11px] text-muted">{when(meta.updated)}</span>
                  </span>
                  <span className="truncate text-[12px] text-muted">{snippet.replace(/[«»]/g, '') || t('notes.noText')}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col">
          {current === null ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted">
              <p className="m-0 text-[13px]">{t('notes.pick')}</p>
              <Button variant="primary" onClick={() => void create()}>
                <PlusIcon size={14} />
                {t('notes.new')}
              </Button>
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {mode === 'edit' ? (
                  <textarea
                    ref={field}
                    value={text}
                    spellCheck
                    aria-label={t('notes.editor')}
                    placeholder={t('notes.placeholder')}
                    className="block h-full min-h-full w-full resize-none bg-transparent px-6 py-5 font-mono text-[13.5px] leading-relaxed text-text outline-none placeholder:text-muted"
                    onChange={(e) => setText(e.target.value)}
                    onSelect={reportSelection}
                    onBlur={() => void flush()}
                  />
                ) : (
                  <div className="mx-auto max-w-[760px] px-6 py-5 text-[14px]">{text.trim() ? <Markdown text={text} /> : <p className="text-muted">{t('notes.noText')}</p>}</div>
                )}
              </div>
              <footer className="flex shrink-0 items-center gap-2 border-t border-line px-4 py-2 text-[12px] text-muted">
                <span aria-live="polite">{message ?? (dirty ? t('notes.saving') : t('notes.saved'))}</span>
                {!dirty && !message && <CheckIcon size={13} className="text-success" />}
                <span className="flex-1" />
                <span>{tn('notes.words', words, { count: words })}</span>
                <Button variant="plain" onClick={() => void toTasks()} data-tip={t('notes.toTasks.hint')}>
                  {t('notes.toTasks')}
                </Button>
                <IconButton aria-label={t('notes.delete')} data-tip={t('notes.delete')} onClick={() => void remove()}>
                  <TrashIcon size={15} />
                </IconButton>
              </footer>
            </>
          )}
        </section>
      </div>
    </AppFrame>
  );
}
