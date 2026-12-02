import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { t } from '@shared/i18n';
import type { OpenedFile } from '@shared/ipc';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import { CloseIcon, DocumentIcon, PlusIcon } from '@shared/ui/icons';

const lithe = window.lithe;

interface Doc {
  key: number;
  path: string | null;
  name: string;
  text: string;
  saved: string;
}

let nextKey = 1;
const untitled = (): Doc => ({ key: nextKey++, path: null, name: t('editor.untitled'), text: '', saved: '' });
const isDirty = (d: Doc) => d.text !== d.saved;

/**
 * Text Editor: plain text in tabs, with line numbers; open and save through the system's
 * dialogs. It asks before closing a document with unsaved changes.
 */
export function EditorApp() {
  const [docs, setDocs] = useState<Doc[]>(() => [untitled()]);
  const [active, setActive] = useState(docs[0]!.key);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [error, setError] = useState<string | null>(null);
  const closing = useRef(false);
  const docsRef = useRef(docs);
  docsRef.current = docs;
  // tell the system about unsaved changes (a restart of LitheOS waits for them)
  const edited = docs.some(isDirty);
  useEffect(() => lithe?.frame.setEdited(edited), [edited]);

  const doc = docs.find((d) => d.key === active) ?? docs[0]!;
  const update = (key: number, patch: Partial<Doc>) => setDocs((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  /** Adds opened files as tabs (an empty untitled tab is replaced; an open file is focused). */
  const addFiles = useCallback((files: OpenedFile[]) => {
    if (!files.length) return;
    setDocs((ds) => {
      // an empty untitled tab gives way to the opened files
      let next = [...ds];
      if (next.length === 1 && next[0]!.path === null && next[0]!.text === '') next = [];
      for (const f of files) {
        if (next.some((d) => d.path === f.path)) continue;
        next.push({ key: nextKey++, path: f.path, name: f.name, text: f.text, saved: f.text });
      }
      const last = files[files.length - 1]!;
      const target = next.find((d) => d.path === last.path);
      if (target) setActive(target.key);
      return next.length ? next : [untitled()];
    });
  }, []);

  useOpenPaths(async (paths) => {
    if (!lithe) return;
    const opened: OpenedFile[] = [];
    for (const p of paths) {
      const r = await lithe.editor.read(p);
      if ('text' in r) opened.push(r);
      else setError(r.error === 'binary' ? t('editor.binary', { name: p }) : r.error === 'too-big' ? t('editor.tooBig') : t('editor.openFailed'));
    }
    addFiles(opened);
  });

  // ---------------------------------------------------------------- saving

  const save = async (d: Doc, as = false): Promise<boolean> => {
    if (!lithe) return false;
    setError(null);
    if (d.path && !as) {
      const ok = await lithe.editor.save(d.path, d.text);
      if (ok) update(d.key, { saved: d.text });
      else setError(t('editor.saveFailed'));
      return ok;
    }
    const res = await lithe.editor.saveAs(d.text, d.path ? d.name : `${d.name}.txt`);
    if (!res) return false;
    update(d.key, { path: res.path, name: res.name, saved: d.text });
    return true;
  };

  /** Asks about unsaved changes; true when it may close. */
  const confirmClose = async (d: Doc): Promise<boolean> => {
    if (!isDirty(d) || !lithe) return true;
    setActive(d.key);
    const choice = await lithe.shell.choose({
      kind: 'choice',
      title: t('editor.unsaved.title', { name: d.name }),
      message: t('editor.unsaved.message'),
      buttons: [
        { id: 'discard', label: t('editor.dontSave'), danger: true },
        { id: 'cancel', label: t('common.cancel') },
        { id: 'save', label: t('editor.save') },
      ],
    });
    if (choice === 'discard') return true;
    if (choice === 'save') return save(d);
    return false;
  };

  const closeTab = async (key: number) => {
    const d = docsRef.current.find((x) => x.key === key);
    if (!d || !(await confirmClose(d))) return;
    setDocs((ds) => {
      const i = ds.findIndex((x) => x.key === key);
      const left = ds.filter((x) => x.key !== key);
      if (!left.length) {
        const fresh = untitled();
        setActive(fresh.key);
        return [fresh];
      }
      if (key === active) setActive(left[Math.max(0, i - 1)]!.key);
      return left;
    });
  };

  const closeWindow = async () => {
    for (const d of docsRef.current) if (!(await confirmClose(d))) return;
    closing.current = true;
    lithe?.frame.close();
  };

  // closing from outside (dock "Quit", Alt+F4): stop it, ask, then close
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (closing.current || !docsRef.current.some(isDirty)) return;
      e.preventDefault();
      e.returnValue = '';
      setTimeout(() => void closeWindow(), 0);
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  });

  const openDialog = async () => {
    if (lithe) addFiles(await lithe.editor.openDialog());
  };
  const newDoc = () => {
    const d = untitled();
    setDocs((ds) => [...ds, d]);
    setActive(d.key);
  };

  const onKey = (e: KeyboardEvent) => {
    if (!e.ctrlKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') void save(doc, e.shiftKey);
    else if (k === 'o') void openDialog();
    else if (k === 'n' || k === 't') newDoc();
    else if (k === 'w') void closeTab(doc.key);
    else if (e.key === 'PageDown' || e.key === 'PageUp') {
      const i = docs.findIndex((d) => d.key === active);
      const j = (i + (e.key === 'PageDown' ? 1 : -1) + docs.length) % docs.length;
      setActive(docs[j]!.key);
    } else return;
    e.preventDefault();
  };

  const title = `${isDirty(doc) ? '• ' : ''}${doc.name}`;

  return (
    <AppFrame
      title={title}
      onClose={() => void closeWindow()}
      left={
        <div className="flex items-center gap-1">
          <ToolButton label={t('editor.new')} onClick={newDoc}>
            <PlusIcon size={15} />
          </ToolButton>
          <ToolButton label={t('editor.open')} onClick={() => void openDialog()}>
            <DocumentIcon size={15} />
          </ToolButton>
          <button
            type="button"
            onClick={() => void save(doc)}
            disabled={!isDirty(doc) && !!doc.path}
            className="h-7 rounded-[6px] px-2.5 text-[12px] font-medium text-text hover:bg-hover disabled:opacity-40"
            data-tip="Ctrl+S"
          >
            {t('editor.save')}
          </button>
        </div>
      }
    >
      <div className="flex h-full flex-col" onKeyDown={onKey}>
        {docs.length > 1 && (
          <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-surface-solid px-2 py-1" role="tablist">
            {docs.map((d) => (
              <div
                key={d.key}
                role="tab"
                aria-selected={d.key === active}
                onClick={() => setActive(d.key)}
                data-tip={d.path ?? d.name}
                className={`group flex h-7 min-w-0 max-w-[200px] shrink-0 cursor-default items-center gap-1 rounded-[6px] pl-2.5 pr-1 text-[12px] ${
                  d.key === active ? 'bg-selection font-medium' : 'text-muted hover:bg-hover'
                }`}
              >
                <span className="truncate">{d.name}</span>
                <button
                  type="button"
                  aria-label={t('editor.closeTab')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(d.key);
                  }}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-pressed"
                >
                  {isDirty(d) ? <span className="h-2 w-2 rounded-full bg-text opacity-60 group-hover:hidden" /> : null}
                  <CloseIcon size={11} className={isDirty(d) ? 'hidden group-hover:block' : 'opacity-60'} />
                </button>
              </div>
            ))}
          </div>
        )}
        <TextArea
          key={doc.key}
          text={doc.text}
          onChange={(text) => update(doc.key, { text })}
          onCursor={setCursor}
        />
        <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line bg-surface-solid px-3 text-[11px] text-muted">
          {error ? <span className="truncate text-danger">{error}</span> : <span className="truncate">{doc.path ?? t('editor.notSaved')}</span>}
          <span className="ml-auto tabular-nums">{t('editor.position', { line: cursor.line, col: cursor.col })}</span>
          <span>UTF-8</span>
        </footer>
      </div>
    </AppFrame>
  );
}

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-[6px] text-text hover:bg-hover"
    >
      {children}
    </button>
  );
}

/** The text with a line-number gutter that scrolls with it (no wrapping, so lines match). */
function TextArea({
  text,
  onChange,
  onCursor,
}: {
  text: string;
  onChange: (text: string) => void;
  onCursor: (c: { line: number; col: number }) => void;
}) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.split('\n').length, [text]);
  const numbers = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join('\n'), [lines]);

  useEffect(() => areaRef.current?.focus(), []);

  const reportCursor = () => {
    const el = areaRef.current;
    if (!el) return;
    const before = el.value.slice(0, el.selectionStart);
    const line = before.split('\n').length;
    onCursor({ line, col: el.selectionStart - before.lastIndexOf('\n') });
  };

  const font = "'Noto Sans Mono', 'DejaVu Sans Mono', 'Liberation Mono', monospace";
  return (
    <div className="flex min-h-0 flex-1 bg-surface-solid">
      <div
        ref={gutterRef}
        aria-hidden
        className="shrink-0 select-none overflow-hidden whitespace-pre border-r border-line px-3 py-3 text-right text-[13px] leading-[20px] text-muted"
        style={{ fontFamily: font, minWidth: `${String(lines).length + 3}ch` }}
      >
        {numbers}
      </div>
      <textarea
        ref={areaRef}
        value={text}
        spellCheck={false}
        wrap="off"
        aria-label={t('app.editor')}
        onChange={(e) => {
          onChange(e.target.value);
          reportCursor();
        }}
        onSelect={reportCursor}
        onKeyUp={reportCursor}
        onScroll={(e) => {
          if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
        }}
        onKeyDown={(e) => {
          // Tab types a tab instead of leaving the text
          if (e.key !== 'Tab' || e.ctrlKey || e.altKey) return;
          e.preventDefault();
          const el = e.currentTarget;
          const { selectionStart: s, selectionEnd: end } = el;
          el.setRangeText('\t', s, end, 'end');
          onChange(el.value);
        }}
        className="min-w-0 flex-1 resize-none bg-transparent px-3 py-3 text-[13px] leading-[20px] text-text outline-none [tab-size:4] [user-select:text]"
        style={{ fontFamily: font, whiteSpace: 'pre' }}
      />
    </div>
  );
}
