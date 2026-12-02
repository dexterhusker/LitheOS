import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useTopic } from '@shared/app/hooks';
import { formatDateTime } from '@shared/app/formats';
import { useSettings } from '@shared/app/mount';
import { getLanguage, t } from '@shared/i18n';
import type { FileEntry, PickRequest, Places } from '@shared/ipc';
import { Button } from '@shared/ui/Button';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DocumentIcon,
  DownloadIcon,
  DriveIcon,
  FileIcon,
  FolderIcon,
  GridIcon,
  HomeIcon,
  ListViewIcon,
  MonitorIcon,
  MusicIcon,
  PictureIcon,
  PlusIcon,
  SearchIcon,
  VideoIcon,
} from '@shared/ui/icons';
import { TextField } from '@shared/ui/TextField';

const lithe = window.lithe;

const sep = (p: string) => (p.endsWith('/') ? p : `${p}/`);
const join = (dir: string, name: string) => `${sep(dir)}${name}`;
const parentOf = (p: string) => (p === '/' ? '/' : p.replace(/\/[^/]+\/?$/, '') || '/');
const extOf = (name: string) => (/\.([^./]+)$/.exec(name)?.[1] ?? '').toLowerCase();

/**
 * LitheOS's open/save dialog (system/surfaces/filePicker.ts): places on the left, the folder
 * with breadcrumbs, pictures as thumbnails, a name field when saving. Double-click or Enter
 * chooses, Esc cancels.
 */
export function FilePicker() {
  const [req, setReq] = useState<PickRequest | null>(null);
  const time = useSettings().time;
  const places = useTopic<Places | null>(lithe?.files.places, null);
  const [cwd, setCwd] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('list');
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void lithe?.picker.request().then((r) => {
      if (!r) return;
      setReq(r);
      setCwd(r.defaultPath);
      setName(r.suggestedName ?? '');
      if (r.pictures) setView('grid');
    });
  }, []);

  // list the folder, and again when it changes
  useEffect(() => {
    if (!cwd || !lithe) return;
    let live = true;
    const load = () =>
      void lithe.files.list(cwd, false).then((res) => {
        if (!live) return;
        if ('error' in res) {
          setEntries([]);
          setError(res.error === 'missing' ? t('picker.missing') : t('picker.denied'));
        } else {
          setEntries(res.entries);
          setError(null);
        }
      });
    load();
    const off = lithe.files.watch(cwd, load);
    return () => {
      live = false;
      off();
    };
  }, [cwd]);

  const visible = useMemo(() => {
    if (!req) return [];
    const q = query.trim().toLowerCase();
    return entries
      .filter((e) => e.kind === 'folder' || !req.extensions?.length || req.extensions.includes(extOf(e.name)))
      .filter((e) => !q || e.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name));
  }, [entries, req, query]);

  const go = (dir: string) => {
    if (cwd) setHistory((h) => [...h, cwd]);
    setCwd(dir);
    setSelected([]);
    setQuery('');
  };
  const back = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setCwd(prev);
    setSelected([]);
  };

  const cancel = () => lithe?.picker.answer(null);

  const choose = async (paths?: string[]) => {
    if (!req || !cwd || !lithe) return;
    if (req.mode === 'folder') {
      const folder = (paths ?? selected).find((p) => entries.find((e) => e.path === p)?.kind === 'folder');
      lithe.picker.answer([folder ?? cwd]);
      return;
    }
    if (req.mode === 'open') {
      const list = (paths ?? selected).filter((p) => entries.find((e) => e.path === p)?.kind !== 'folder');
      if (list.length) lithe.picker.answer(list);
      return;
    }
    const file = name.trim();
    if (!file || file.includes('/')) {
      nameRef.current?.focus();
      return;
    }
    if (entries.some((e) => e.name === file && e.kind === 'folder')) {
      go(join(cwd, file));
      setName(req.suggestedName ?? '');
      return;
    }
    if (entries.some((e) => e.name === file)) {
      const ok = await lithe.shell.dialog({
        kind: 'confirm',
        title: t('picker.replace.title', { name: file }),
        message: t('picker.replace.message'),
        confirmLabel: t('picker.replace'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (!ok) return;
    }
    lithe.picker.answer([join(cwd, file)]);
  };

  const activate = (e: FileEntry) => {
    if (e.kind === 'folder') go(e.path);
    else if (req?.mode === 'open') void choose([e.path]);
    else {
      setName(e.name);
      void choose();
    }
  };

  const click = (e: FileEntry, additive: boolean) => {
    if (e.kind !== 'folder' && req?.mode === 'save') setName(e.name);
    setSelected((s) => (additive && req?.multiple ? (s.includes(e.path) ? s.filter((p) => p !== e.path) : [...s, e.path]) : [e.path]));
  };

  // keyboard: Enter chooses, Esc cancels, Backspace goes up (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName === 'INPUT';
      if (e.key === 'Escape') cancel();
      else if (e.key === 'Enter') {
        const one = selected.length === 1 ? entries.find((x) => x.path === selected[0]) : undefined;
        if (one?.kind === 'folder' && !typing) go(one.path);
        else void choose();
      } else if (e.key === 'Backspace' && !typing && cwd) go(parentOf(cwd));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const newFolder = async () => {
    if (!cwd || !lithe) return;
    const r = await lithe.files.newFolder(cwd);
    if (r.ok && r.names?.[0]) setSelected([join(cwd, r.names[0])]);
  };

  // the header moves the dialog
  const startDrag = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,input')) return;
    lithe?.picker.drag('start');
    const move = () => lithe?.picker.drag('move');
    const up = () => {
      lithe?.picker.drag('end');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  if (!req) return <div className="h-full bg-surface-solid" />;

  const placeList: { path: string; label: string; icon: ReactNode }[] = places
    ? [
        { path: places.home, label: t('files.home'), icon: <HomeIcon size={16} /> },
        { path: places.desktop, label: t('files.desktop'), icon: <MonitorIcon size={16} /> },
        { path: places.documents, label: t('files.documents'), icon: <DocumentIcon size={16} /> },
        { path: places.downloads, label: t('files.downloads'), icon: <DownloadIcon size={16} /> },
        { path: places.pictures, label: t('files.pictures'), icon: <PictureIcon size={16} /> },
        { path: places.music, label: t('files.music'), icon: <MusicIcon size={16} /> },
        { path: places.videos, label: t('files.videos'), icon: <VideoIcon size={16} /> },
        ...places.drives
          .filter((d) => d.mountPoint)
          .map((d) => ({ path: d.mountPoint!, label: d.label, icon: <DriveIcon size={16} /> })),
      ]
    : [];

  // breadcrumbs from home (or from / outside it)
  const home = places?.home ?? '/';
  const crumbs: { path: string; label: string }[] = [];
  if (cwd) {
    const inHome = cwd === home || cwd.startsWith(sep(home));
    const base = inHome ? home : '/';
    crumbs.push({ path: base, label: inHome ? t('files.home') : '/' });
    const rest = cwd.slice(base.length).split('/').filter(Boolean);
    let acc = base;
    for (const part of rest) {
      acc = join(acc, part);
      crumbs.push({ path: acc, label: part });
    }
  }

  const canChoose = req.mode === 'folder' ? true : req.mode === 'save' ? !!name.trim() : selected.some((p) => entries.find((e) => e.path === p)?.kind !== 'folder');

  return (
    <div className="flex h-full flex-col overflow-hidden border border-line bg-surface-solid text-text">
      <header className="flex h-12 shrink-0 cursor-default items-center gap-2 border-b border-line px-3" onPointerDown={startDrag}>
        <ToolButton label={t('picker.back')} disabled={!history.length} onClick={back}>
          <ChevronLeftIcon size={16} />
        </ToolButton>
        <nav className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden text-[13px]">
          {crumbs.map((c, i) => (
            <span key={c.path} className="flex min-w-0 items-center gap-0.5">
              {i > 0 && <ChevronRightIcon size={12} className="shrink-0 text-muted" />}
              <button
                type="button"
                onClick={() => go(c.path)}
                className={`truncate rounded-[6px] px-1.5 py-0.5 hover:bg-hover ${i === crumbs.length - 1 ? 'font-semibold' : 'text-muted'}`}
              >
                {c.label}
              </button>
            </span>
          ))}
        </nav>
        <span className="text-[13px] font-semibold">{req.title}</span>
        <div className="ml-2 w-[180px]">
          <TextField
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('picker.filter')}
            aria-label={t('picker.filter')}
            leading={<SearchIcon size={14} />}
          />
        </div>
        <ToolButton label={view === 'grid' ? t('files.view.list') : t('files.view.grid')} onClick={() => setView(view === 'grid' ? 'list' : 'grid')}>
          {view === 'grid' ? <ListViewIcon size={16} /> : <GridIcon size={16} />}
        </ToolButton>
        {req.mode === 'save' && (
          <ToolButton label={t('desktop.newFolder')} onClick={() => void newFolder()}>
            <PlusIcon size={16} />
          </ToolButton>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="w-[180px] shrink-0 overflow-y-auto border-r border-line p-2">
          {placeList.map((p) => (
            <button
              key={p.path}
              type="button"
              onClick={() => go(p.path)}
              className={`flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[13px] ${
                cwd === p.path ? 'bg-selection font-medium' : 'hover:bg-hover'
              }`}
            >
              <span className={cwd === p.path ? 'text-accent' : 'text-muted'}>{p.icon}</span>
              <span className="truncate">{p.label}</span>
            </button>
          ))}
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto p-2" onClick={(e) => e.target === e.currentTarget && setSelected([])}>
          {error ? (
            <p className="p-6 text-center text-[13px] text-muted">{error}</p>
          ) : visible.length === 0 ? (
            <p className="p-6 text-center text-[13px] text-muted">{t('picker.empty')}</p>
          ) : view === 'grid' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1">
              {visible.map((e) => (
                <button
                  key={e.path}
                  type="button"
                  onClick={(ev) => click(e, ev.ctrlKey || ev.shiftKey)}
                  onDoubleClick={() => activate(e)}
                  className={`flex flex-col items-center gap-1 rounded-[8px] p-2 text-[12px] ${
                    selected.includes(e.path) ? 'bg-selection' : 'hover:bg-hover'
                  }`}
                >
                  <EntryIcon entry={e} size={72} />
                  <span className="w-full truncate text-center">{e.name}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col">
              {visible.map((e) => (
                <button
                  key={e.path}
                  type="button"
                  onClick={(ev) => click(e, ev.ctrlKey || ev.shiftKey)}
                  onDoubleClick={() => activate(e)}
                  className={`flex h-8 items-center gap-2 rounded-[6px] px-2 text-left text-[13px] ${
                    selected.includes(e.path) ? 'bg-selection' : 'hover:bg-hover'
                  }`}
                >
                  <EntryIcon entry={e} size={18} />
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  <span className="w-[150px] shrink-0 text-right text-[12px] text-muted">
                    {formatDateTime(new Date(e.modified), time, getLanguage())}
                  </span>
                </button>
              ))}
            </div>
          )}
        </main>
      </div>

      <footer className="flex shrink-0 items-center gap-3 border-t border-line px-3 py-2.5">
        {req.mode === 'save' ? (
          <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
            <span className="shrink-0 text-muted">{t('picker.name')}</span>
            <TextField
              ref={nameRef}
              autoFocus
              className="flex-1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label={t('picker.name')}
              onFocus={(e) => {
                // select the name without its extension, like macOS
                const v = e.currentTarget.value;
                const dot = v.lastIndexOf('.');
                e.currentTarget.setSelectionRange(0, dot > 0 ? dot : v.length);
              }}
            />
          </label>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted">
            {req.extensions?.length ? t('picker.types', { types: req.extensions.map((x) => x.toUpperCase()).join(', ') }) : ''}
          </span>
        )}
        <Button onClick={cancel}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={!canChoose} onClick={() => void choose()}>
          {req.mode === 'save' ? t('picker.save') : req.mode === 'folder' ? t('picker.chooseFolder') : t('picker.open')}
        </Button>
      </footer>
    </div>
  );
}

function EntryIcon({ entry, size }: { entry: FileEntry; size: number }) {
  const [broken, setBroken] = useState(false);
  if (entry.icon && !broken) {
    return (
      <img
        src={entry.icon}
        alt=""
        draggable={false}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[4px] object-contain"
        onError={() => setBroken(true)}
      />
    );
  }
  return entry.kind === 'folder' ? (
    <FolderIcon size={size} className="shrink-0 text-accent" />
  ) : (
    <FileIcon size={size} className="shrink-0 text-muted" />
  );
}

function ToolButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-text hover:bg-hover disabled:opacity-30"
    >
      {children}
    </button>
  );
}
