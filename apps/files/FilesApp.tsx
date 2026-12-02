import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { fileKind } from '@shared/app/fileKind';
import { useTopic } from '@shared/app/hooks';
import { formatDateTime } from '@shared/app/formats';
import { useSettings } from '@shared/app/mount';
import { getLanguage, t, tn, type TranslationKey } from '@shared/i18n';
import { TRASH_PATH, type FileEntry, type FilesResult, type MenuEntry, type Places } from '@shared/ipc';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DocumentIcon,
  DownloadIcon,
  DriveIcon,
  EjectIcon,
  FileIcon,
  FolderIcon,
  GridIcon,
  HomeIcon,
  ListViewIcon,
  MonitorIcon,
  MusicIcon,
  PictureIcon,
  SearchIcon,
  TrashIcon,
  VideoIcon,
} from '@shared/ui/icons';
import { Button } from '@shared/ui/Button';
import { Segmented } from '@shared/ui/Segmented';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';

const lithe = window.lithe;
const DRAG_TYPE = 'application/x-lithe-paths';

type View = 'grid' | 'list';
type SortKey = 'name' | 'modified' | 'size' | 'kind';

const baseName = (p: string) => (p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1));
const parentOf = (p: string) => (p === '/' ? '/' : p.slice(0, p.lastIndexOf('/')) || '/');
const joinPath = (dir: string, name: string) => (dir === '/' ? `/${name}` : `${dir}/${name}`);

function formatSize(bytes: number): string {
  if (bytes < 0) return '—';
  if (bytes < 1000) return tn('info.bytes', bytes);
  const units = ['kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;
  let i = 0;
  let v = bytes / 1000;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i += 1;
  }
  return new Intl.NumberFormat(getLanguage(), { style: 'unit', unit: units[i], maximumFractionDigits: 1 }).format(v);
}

const kindOf = (e: FileEntry) =>
  e.kind === 'folder' ? t('info.kind.folder') : e.kind === 'app' ? t('info.kind.app') : fileKind(e.mime, e.name);

/**
 * Files: browse folders, open files with their default app, copy/move/rename, the Trash, search
 * in the current folder, Get Info. One window per location; more windows from the dock.
 */
export function FilesApp() {
  const places = useTopic<Places | null>(lithe?.files.places, null);
  const time = useSettings().time;
  const [cwd, setCwd] = useState<string | null>(null);
  const [history, setHistory] = useState<{ back: string[]; forward: string[] }>({ back: [], forward: [] });
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [error, setError] = useState<'missing' | 'denied' | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => (localStorage.getItem('files.view') as View) || 'grid');
  const [sort, setSort] = useState<{ key: SortKey; asc: boolean }>({ key: 'name', asc: true });
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FileEntry[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // a message in the footer is about the last action: it goes away after a while
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const inTrash = cwd === TRASH_PATH;

  // ---------------------------------------------------------------- navigation

  const go = useCallback(
    (path: string, record = true) => {
      if (record && cwd && cwd !== path) setHistory((h) => ({ back: [...h.back, cwd], forward: [] }));
      setCwd(path);
      setSelected(new Set());
      setQuery('');
      setResults(null);
      setRenaming(null);
      setNotice(null);
    },
    [cwd]
  );

  useOpenPaths((paths) => {
    const p = paths.find((x) => x.startsWith('/') || x === TRASH_PATH);
    if (p) go(p);
  });
  useEffect(() => {
    if (!cwd && places) setCwd(places.home);
  }, [places, cwd]);

  const back = () => {
    const prev = history.back[history.back.length - 1];
    if (!prev || !cwd) return;
    setHistory({ back: history.back.slice(0, -1), forward: [cwd, ...history.forward] });
    go(prev, false);
  };
  const forward = () => {
    const next = history.forward[0];
    if (!next || !cwd) return;
    setHistory({ back: [...history.back, cwd], forward: history.forward.slice(1) });
    go(next, false);
  };

  const load = useCallback(async () => {
    if (!cwd || !lithe) return;
    setLoading(true);
    const res = await lithe.files.list(cwd, showHidden);
    setLoading(false);
    if ('error' in res) {
      setError(res.error);
      setEntries([]);
    } else {
      setError(null);
      setEntries(res.entries);
    }
  }, [cwd, showHidden]);

  useEffect(() => {
    void load();
    if (!cwd || !lithe) return;
    return lithe.files.watch(cwd, () => void load());
  }, [cwd, load]);

  // search in the current folder (and below), after a short pause in typing
  useEffect(() => {
    if (!query.trim() || !cwd || inTrash || !lithe) {
      setResults(null);
      return;
    }
    const timer = setTimeout(() => void lithe.files.search(cwd, query).then(setResults), 250);
    return () => clearTimeout(timer);
  }, [query, cwd, inTrash]);

  const collator = useMemo(() => new Intl.Collator(getLanguage(), { numeric: true, sensitivity: 'base' }), []);
  const shown = useMemo(() => {
    const list = [...(results ?? entries)];
    const dir = sort.asc ? 1 : -1;
    list.sort((a, b) => {
      if ((a.kind === 'folder') !== (b.kind === 'folder')) return a.kind === 'folder' ? -1 : 1;
      let c = 0;
      if (sort.key === 'modified') c = a.modified - b.modified;
      else if (sort.key === 'size') c = a.size - b.size;
      else if (sort.key === 'kind') c = collator.compare(kindOf(a), kindOf(b));
      return (c || collator.compare(a.name, b.name)) * dir;
    });
    return list;
  }, [entries, results, sort, collator]);

  // ---------------------------------------------------------------- actions

  const report = (res: FilesResult) => {
    if (res.ok) return true;
    setNotice(
      res.error === 'denied'
        ? t('files.denied')
        : res.error === 'exists'
          ? t('files.exists')
          : res.error === 'protected'
            ? t('files.protected')
            : res.message || t('files.failed')
    );
    return false;
  };

  const open = async (e: FileEntry) => {
    if (e.kind === 'folder' && !inTrash) go(e.path);
    else if (!inTrash && lithe && !(await lithe.files.open(e.path))) setNotice(t('files.openFailed'));
  };

  const selectedPaths = () => shown.filter((e) => selected.has(e.path)).map((e) => e.path);

  const paste = async () => {
    if (!lithe || !cwd || inTrash) return;
    const clip = await lithe.clipboard.readFiles();
    if (!clip.paths.length) return;
    setBusy(true);
    const res = clip.cut ? await lithe.files.move(clip.paths, cwd) : await lithe.files.copy(clip.paths, cwd);
    setBusy(false);
    if (report(res) && clip.cut) lithe.clipboard.writeFiles([], false);
  };

  const trash = async (paths: string[]) => {
    if (!lithe || !paths.length) return;
    if (inTrash) {
      const ok = await lithe.shell.dialog({
        kind: 'confirm',
        title: tn('files.deleteForever.title', paths.length),
        message: t('files.deleteForever.message'),
        confirmLabel: t('files.deleteForever'),
        danger: true,
      });
      if (ok) report(await lithe.files.deleteForever(paths));
    } else report(await lithe.files.trash(paths));
  };

  const newFolder = async () => {
    if (!lithe || !cwd || inTrash) return;
    const res = await lithe.files.newFolder(cwd);
    if (report(res) && res.ok && res.names?.[0]) {
      const p = joinPath(cwd, res.names[0]);
      setSelected(new Set([p]));
      setRenaming(p);
    }
  };

  const showInfo = async (p: string) => {
    if (!lithe) return;
    const info = await lithe.files.info(p);
    if (!info) return;
    const lang = getLanguage();
    void lithe.shell.dialog({
      kind: 'info',
      title: info.name,
      icon: info.icon,
      rows: [
        [t('info.kind'), info.kind === 'folder' ? t('info.kind.folder') : `${fileKind(info.mime, info.name)} (${info.mime})`],
        [t('info.size'), info.kind === 'folder' ? tn('info.items', info.size) : formatSize(info.size)],
        [t('info.where'), parentOf(info.path)],
        [t('info.modified'), formatDateTime(new Date(info.modified), time, lang)],
      ],
    });
  };

  const emptyTrash = async () => {
    if (!lithe) return;
    const ok = await lithe.shell.dialog({
      kind: 'confirm',
      title: t('files.emptyTrash.title'),
      message: t('files.deleteForever.message'),
      confirmLabel: t('files.emptyTrash'),
      danger: true,
    });
    if (ok) report(await lithe.files.emptyTrash());
  };

  // ---------------------------------------------------------------- menus

  const itemMenu = async (ev: MouseEvent, e: FileEntry) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (!lithe) return;
    let sel = selected;
    if (!selected.has(e.path)) {
      sel = new Set([e.path]);
      setSelected(sel);
    }
    const paths = shown.filter((x) => sel.has(x.path)).map((x) => x.path);
    const single = paths.length === 1;
    // the sidebar's folders stay where they are (the system refuses it too)
    const fixed = places ? new Set([places.home, places.desktop, places.documents, places.downloads, places.pictures, places.music, places.videos]) : new Set<string>();
    const locked = paths.some((p) => fixed.has(p));
    const items: MenuEntry[] = [];
    if (inTrash) {
      items.push({ id: 'restore', label: t('files.restore') }, null, { id: 'delete', label: t('files.deleteForever'), danger: true });
    } else {
      items.push({ id: 'open', label: t('desktop.open') });
      const withApps = single && e.kind !== 'folder' ? (await lithe.files.appsFor(e.path)).slice(0, 5) : [];
      for (const a of withApps) items.push({ id: `with:${a.id}`, label: t('files.openWith', { app: a.name }) });
      items.push(
        null,
        { id: 'copy', label: t('files.copy') },
        { id: 'cut', label: t('files.cut'), disabled: locked },
        { id: 'rename', label: t('desktop.rename'), disabled: !single || locked },
        null,
        { id: 'info', label: t('desktop.info'), disabled: !single },
        null,
        { id: 'trash', label: t('desktop.trash'), danger: true, disabled: locked }
      );
    }
    const choice = await lithe.shell.menu({ items, anchor: { x: ev.clientX, y: ev.clientY, width: 0, height: 0 }, placement: 'pointer' });
    if (!choice) return;
    if (choice === 'open') for (const x of shown.filter((x) => sel.has(x.path))) void open(x);
    else if (choice.startsWith('with:')) void lithe.files.openWith(e.path, choice.slice(5));
    else if (choice === 'copy' || choice === 'cut') lithe.clipboard.writeFiles(paths, choice === 'cut');
    else if (choice === 'rename') setRenaming(e.path);
    else if (choice === 'info') void showInfo(e.path);
    else if (choice === 'trash' || choice === 'delete') void trash(paths);
    else if (choice === 'restore') report(await lithe.files.restore(paths));
  };

  const backgroundMenu = async (ev: MouseEvent) => {
    ev.preventDefault();
    if (!lithe) return;
    setSelected(new Set());
    const clip = await lithe.clipboard.readFiles();
    const items: MenuEntry[] = inTrash
      ? [{ id: 'empty', label: t('files.emptyTrash'), disabled: entries.length === 0, danger: true }]
      : [
          { id: 'folder', label: t('desktop.newFolder') },
          { id: 'paste', label: t('files.paste'), disabled: clip.paths.length === 0 },
          null,
          { id: 'hidden', label: t('files.showHidden'), checked: showHidden },
        ];
    const choice = await lithe.shell.menu({ items, anchor: { x: ev.clientX, y: ev.clientY, width: 0, height: 0 }, placement: 'pointer' });
    if (choice === 'folder') void newFolder();
    else if (choice === 'paste') void paste();
    else if (choice === 'hidden') setShowHidden((v) => !v);
    else if (choice === 'empty') void emptyTrash();
  };

  // ---------------------------------------------------------------- selection & keys

  const clickItem = (ev: MouseEvent, e: FileEntry) => {
    rootRef.current?.focus();
    if (ev.shiftKey && anchor) {
      const a = shown.findIndex((x) => x.path === anchor);
      const b = shown.findIndex((x) => x.path === e.path);
      const [from, to] = a < b ? [a, b] : [b, a];
      setSelected(new Set(shown.slice(from, to + 1).map((x) => x.path)));
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      const next = new Set(selected);
      if (next.has(e.path)) next.delete(e.path);
      else next.add(e.path);
      setSelected(next);
    } else setSelected(new Set([e.path]));
    setAnchor(e.path);
  };

  const onKey = (ev: KeyboardEvent) => {
    const tag = (ev.target as HTMLElement).tagName;
    if (renaming || tag === 'INPUT' || tag === 'TEXTAREA' || ev.defaultPrevented) return;
    if (tag === 'BUTTON' && (ev.key === 'Enter' || ev.key === ' ')) return; // the button's own action
    const ctrl = ev.ctrlKey || ev.metaKey;
    const paths = selectedPaths();
    if (ev.key === 'Enter' && paths.length) for (const e of shown.filter((x) => selected.has(x.path))) void open(e);
    else if (ev.key === 'Backspace' || (ev.altKey && ev.key === 'ArrowLeft')) back();
    else if (ev.altKey && ev.key === 'ArrowRight') forward();
    else if (ev.altKey && ev.key === 'ArrowUp' && cwd && !inTrash) go(parentOf(cwd));
    // the space bar looks at the selected file in Preview (and closes it again from there)
    else if (ev.key === ' ' && !ctrl && paths.length === 1 && shown.find((x) => x.path === paths[0])?.kind === 'file') void lithe?.apps.launch('lithe:preview', [paths[0]!]);
    else if (ev.key === 'Delete') void trash(paths);
    else if (ev.key === 'F2' && paths.length === 1) setRenaming(paths[0]!);
    else if (ctrl && ev.key.toLowerCase() === 'a') setSelected(new Set(shown.map((x) => x.path)));
    else if (ctrl && ev.key.toLowerCase() === 'c' && paths.length) lithe?.clipboard.writeFiles(paths, false);
    else if (ctrl && ev.key.toLowerCase() === 'x' && paths.length && !inTrash) lithe?.clipboard.writeFiles(paths, true);
    else if (ctrl && ev.key.toLowerCase() === 'v') void paste();
    else if (ctrl && ev.shiftKey && ev.key.toLowerCase() === 'n') void newFolder();
    else if (ctrl && ev.key.toLowerCase() === 'f') searchRef.current?.focus();
    else if (ctrl && ev.key.toLowerCase() === 'h') setShowHidden((v) => !v);
    else if (ev.key === 'Escape') setSelected(new Set());
    else return;
    ev.preventDefault();
  };
  // On the window, not the file area: focus may be on a sidebar button, or nowhere after a
  // rename field closes, and the shortcuts must still work.
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const h = (ev: KeyboardEvent) => onKeyRef.current(ev);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // ---------------------------------------------------------------- drag & drop

  const onDragStart = (ev: DragEvent, e: FileEntry) => {
    const paths = selected.has(e.path) ? selectedPaths() : [e.path];
    if (!selected.has(e.path)) setSelected(new Set([e.path]));
    ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify(paths));
    ev.dataTransfer.effectAllowed = 'copyMove';
  };
  const dropOn = async (ev: DragEvent, dir: string) => {
    ev.preventDefault();
    const raw = ev.dataTransfer.getData(DRAG_TYPE);
    if (!raw || !lithe) return;
    const paths = (JSON.parse(raw) as string[]).filter((p) => p !== dir);
    if (!paths.length) return;
    setBusy(true);
    report(ev.ctrlKey ? await lithe.files.copy(paths, dir) : await lithe.files.move(paths, dir));
    setBusy(false);
  };
  const allowDrop = (ev: DragEvent) => {
    if (ev.dataTransfer.types.includes(DRAG_TYPE)) {
      ev.preventDefault();
      ev.dataTransfer.dropEffect = ev.ctrlKey ? 'copy' : 'move';
    }
  };

  // ---------------------------------------------------------------- render

  const title = !cwd ? t('app.files') : inTrash ? t('files.trash') : placeName(cwd, places) ?? baseName(cwd);
  const count = shown.length;

  return (
    <AppFrame
      title={title}
      left={
        <>
          <NavButton label={t('files.back')} disabled={!history.back.length} onClick={back}>
            <ChevronLeftIcon size={16} />
          </NavButton>
          <NavButton label={t('files.forward')} disabled={!history.forward.length} onClick={forward}>
            <ChevronRightIcon size={16} />
          </NavButton>
        </>
      }
      right={
        <>
          <Segmented
            label={t('files.view')}
            value={view}
            onChange={(v) => {
              setView(v);
              try {
                localStorage.setItem('files.view', v);
              } catch {
                // fine
              }
            }}
            options={[
              { value: 'grid', label: <GridIcon size={14} />, title: t('files.view.grid') },
              { value: 'list', label: <ListViewIcon size={14} />, title: t('files.view.list') },
            ]}
          />
          {inTrash && (
            <Button onClick={() => void emptyTrash()} disabled={entries.length === 0}>
              {t('files.emptyTrash')}
            </Button>
          )}
          {!inTrash && (
            <TextField
              ref={searchRef}
              className="w-[180px]"
              leading={<SearchIcon size={14} />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
              placeholder={t('launcher.search')}
              aria-label={t('files.search')}
            />
          )}
        </>
      }
    >
      <div className="flex h-full">
        <Sidebar places={places} cwd={cwd} go={go} onDrop={dropOn} allowDrop={allowDrop} report={report} />
        <div
          ref={rootRef}
          tabIndex={-1}
          className="flex min-w-0 flex-1 flex-col outline-none"
        >
          <Breadcrumbs cwd={cwd} places={places} go={go} searching={!!results} />
          <div
            className="min-h-0 flex-1 overflow-y-auto"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setSelected(new Set());
                rootRef.current?.focus();
              }
            }}
            onContextMenu={backgroundMenu}
            onDragOver={(e) => cwd && !inTrash && allowDrop(e)}
            onDrop={(e) => cwd && !inTrash && void dropOn(e, cwd)}
          >
            {error ? (
              <Empty>{error === 'denied' ? t('files.denied') : t('files.missing')}</Empty>
            ) : loading && !entries.length ? (
              <Empty>
                <Spinner />
              </Empty>
            ) : count === 0 ? (
              <Empty>{results ? t('launcher.noResults') : inTrash ? t('files.trashEmpty') : t('files.empty')}</Empty>
            ) : view === 'grid' ? (
              <div className="grid content-start gap-1 p-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))' }}>
                {shown.map((e) => (
                  <GridItem
                    key={e.path}
                    entry={e}
                    selected={selected.has(e.path)}
                    renaming={renaming === e.path}
                    onRename={(name) => void rename(e, name)}
                    onCancelRename={() => setRenaming(null)}
                    onMouseDown={(ev) => ev.button === 0 && clickItem(ev, e)}
                    onDoubleClick={() => void open(e)}
                    onContextMenu={(ev) => void itemMenu(ev, e)}
                    onDragStart={(ev) => onDragStart(ev, e)}
                    onDragOver={e.kind === 'folder' && !inTrash ? allowDrop : undefined}
                    onDrop={e.kind === 'folder' && !inTrash ? (ev) => void dropOn(ev, e.path) : undefined}
                  />
                ))}
              </div>
            ) : (
              <ListView
                entries={shown}
                selected={selected}
                sort={sort}
                setSort={setSort}
                inTrash={inTrash}
                searching={!!results}
                renaming={renaming}
                onRename={(e, name) => void rename(e, name)}
                onCancelRename={() => setRenaming(null)}
                onMouseDown={(ev, e) => ev.button === 0 && clickItem(ev, e)}
                onOpen={(e) => void open(e)}
                onMenu={(ev, e) => void itemMenu(ev, e)}
                onDragStart={onDragStart}
                allowDrop={allowDrop}
                dropOn={dropOn}
              />
            )}
          </div>
          <footer className="flex h-7 shrink-0 items-center gap-2 border-t border-line bg-surface-solid px-3 text-[11px] text-muted">
            {busy && <Spinner size={11} />}
            {notice ? (
              <span className="truncate text-danger">{notice}</span>
            ) : (
              <span>
                {selected.size ? t('files.selectedOf', { count: selected.size, total: count }) : tn('files.items', count)}
              </span>
            )}
          </footer>
        </div>
      </div>
    </AppFrame>
  );

  async function rename(e: FileEntry, name: string) {
    if (!lithe) return;
    if (!name || name === e.name) {
      setRenaming(null);
      return;
    }
    const res = await lithe.files.rename(e.path, name);
    if (report(res)) {
      setRenaming(null);
      setSelected(new Set([joinPath(parentOf(e.path), name)]));
    }
  }
}

// ------------------------------------------------------------------ parts

function placeName(p: string, places: Places | null): string | null {
  if (!places) return null;
  const map: [string, TranslationKey][] = [
    [places.home, 'files.home'],
    [places.desktop, 'files.desktop'],
    [places.documents, 'files.documents'],
    [places.downloads, 'files.downloads'],
    [places.pictures, 'files.pictures'],
    [places.music, 'files.music'],
    [places.videos, 'files.videos'],
  ];
  const hit = map.find(([path]) => path === p);
  return hit ? t(hit[1]) : null;
}

function NavButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-tip={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-7 w-7 items-center justify-center rounded-[6px] text-text hover:bg-hover disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="flex h-full min-h-[200px] items-center justify-center text-[13px] text-muted">{children}</div>;
}

function Sidebar({
  places,
  cwd,
  go,
  onDrop,
  allowDrop,
  report,
}: {
  places: Places | null;
  cwd: string | null;
  go: (p: string) => void;
  onDrop: (ev: DragEvent, dir: string) => void;
  allowDrop: (ev: DragEvent) => void;
  report: (r: FilesResult) => boolean;
}) {
  if (!places) return <nav className="w-[190px] shrink-0 border-r border-line bg-surface-solid" />;
  const items: { path: string; label: TranslationKey; icon: ReactNode }[] = [
    { path: places.home, label: 'files.home', icon: <HomeIcon size={16} /> },
    { path: places.desktop, label: 'files.desktop', icon: <MonitorIcon size={16} /> },
    { path: places.documents, label: 'files.documents', icon: <DocumentIcon size={16} /> },
    { path: places.downloads, label: 'files.downloads', icon: <DownloadIcon size={16} /> },
    { path: places.pictures, label: 'files.pictures', icon: <PictureIcon size={16} /> },
    { path: places.music, label: 'files.music', icon: <MusicIcon size={16} /> },
    { path: places.videos, label: 'files.videos', icon: <VideoIcon size={16} /> },
  ];
  const row = (active: boolean) =>
    `flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] ${active ? 'bg-selection font-medium' : 'hover:bg-hover'}`;
  return (
    <nav className="flex w-[190px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface-solid p-2">
      <div className="px-2.5 pb-1 pt-1 text-[11px] font-semibold text-muted">{t('files.places')}</div>
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          className={row(cwd === it.path)}
          onClick={() => go(it.path)}
          onDragOver={allowDrop}
          onDrop={(e) => onDrop(e, it.path)}
        >
          <span className="text-accent">{it.icon}</span>
          {t(it.label)}
        </button>
      ))}
      <button type="button" className={row(cwd === TRASH_PATH)} onClick={() => go(TRASH_PATH)}>
        <span className="text-accent">
          <TrashIcon size={16} />
        </span>
        {t('files.trash')}
      </button>
      {places.drives.length > 0 && <div className="px-2.5 pb-1 pt-3 text-[11px] font-semibold text-muted">{t('files.drives')}</div>}
      {places.drives.map((d) => (
        <div key={d.id} className={`${row(!!d.mountPoint && cwd === d.mountPoint)} group`}>
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
            onClick={async () => {
              if (d.mountPoint) go(d.mountPoint);
              else if (lithe) {
                const res = await lithe.files.mount(d.id);
                report(res);
              }
            }}
          >
            <span className="text-accent">
              <DriveIcon size={16} />
            </span>
            <span className="truncate">{d.label}</span>
          </button>
          {d.mountPoint && d.removable && (
            <button
              type="button"
              className="text-muted hover:text-text"
              aria-label={t('files.eject')}
              data-tip={t('files.eject')}
              onClick={async () => {
                if (!lithe) return;
                if (cwd?.startsWith(d.mountPoint!)) go(places.home);
                report(await lithe.files.unmount(d.id));
              }}
            >
              <EjectIcon size={14} />
            </button>
          )}
        </div>
      ))}
    </nav>
  );
}

function Breadcrumbs({ cwd, places, go, searching }: { cwd: string | null; places: Places | null; go: (p: string) => void; searching: boolean }) {
  if (!cwd) return null;
  let crumbs: { label: string; path: string }[];
  if (cwd === TRASH_PATH) crumbs = [{ label: t('files.trash'), path: TRASH_PATH }];
  else {
    // inside home: start at Home; elsewhere at the root
    const home = places?.home ?? '';
    const start = home && (cwd === home || cwd.startsWith(`${home}/`)) ? home : '/';
    crumbs = [{ label: start === '/' ? '/' : t('files.home'), path: start }];
    const rest = cwd.slice(start.length).split('/').filter(Boolean);
    let acc = start === '/' ? '' : start;
    for (const part of rest) {
      acc = `${acc}/${part}`;
      crumbs.push({ label: part, path: acc });
    }
  }
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line px-3 text-[12px]">
      {crumbs.map((c, i) => (
        <span key={c.path} className="flex shrink-0 items-center gap-0.5">
          {i > 0 && <ChevronRightIcon size={12} className="text-muted" />}
          <button
            type="button"
            onClick={() => go(c.path)}
            className={`rounded-[5px] px-1.5 py-0.5 hover:bg-hover ${i === crumbs.length - 1 ? 'font-semibold' : 'text-muted'}`}
          >
            {c.label}
          </button>
        </span>
      ))}
      {searching && <span className="ml-2 text-muted">· {t('files.searchResults')}</span>}
    </div>
  );
}

function EntryIcon({ entry, size }: { entry: FileEntry; size: number }) {
  const [broken, setBroken] = useState(false);
  if (entry.icon && !broken) {
    return (
      <img src={entry.icon} alt="" draggable={false} style={{ width: size, height: size }} className="object-contain" onError={() => setBroken(true)} />
    );
  }
  return entry.kind === 'folder' ? <FolderIcon size={size} className="text-accent" /> : <FileIcon size={size} className="text-muted" />;
}

function RenameInput({ initial, onDone, onCancel, className }: { initial: string; onDone: (name: string) => void; onCancel: () => void; className: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  return (
    <input
      ref={ref}
      defaultValue={initial}
      aria-label={t('desktop.rename')}
      spellCheck={false}
      className={`rounded-[4px] border border-accent bg-field px-1 text-[12px] text-text outline-none ${className}`}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') onDone(e.currentTarget.value.trim());
        else if (e.key === 'Escape') onCancel();
      }}
      onBlur={(e) => onDone(e.currentTarget.value.trim())}
    />
  );
}

interface ItemProps {
  entry: FileEntry;
  selected: boolean;
  renaming: boolean;
  onRename: (name: string) => void;
  onCancelRename: () => void;
  onMouseDown: (ev: MouseEvent) => void;
  onDoubleClick: () => void;
  onContextMenu: (ev: MouseEvent) => void;
  onDragStart: (ev: DragEvent) => void;
  onDragOver?: (ev: DragEvent) => void;
  onDrop?: (ev: DragEvent) => void;
}

function GridItem({ entry, selected, renaming, onRename, onCancelRename, ...handlers }: ItemProps) {
  return (
    <div
      draggable={!renaming}
      onMouseDown={handlers.onMouseDown}
      onDoubleClick={handlers.onDoubleClick}
      onContextMenu={handlers.onContextMenu}
      onDragStart={handlers.onDragStart}
      onDragOver={handlers.onDragOver}
      onDrop={handlers.onDrop}
      data-tip={entry.trash?.originalPath || entry.name}
      className={`flex flex-col items-center gap-1 rounded-[8px] p-2 ${selected ? 'bg-selection' : 'hover:bg-hover'} ${entry.hidden ? 'opacity-60' : ''}`}
    >
      <EntryIcon entry={entry} size={48} />
      {renaming ? (
        <RenameInput initial={entry.name} onDone={onRename} onCancel={onCancelRename} className="w-full text-center" />
      ) : (
        <span className={`line-clamp-2 w-full break-words rounded-[4px] px-1 text-center text-[12px] leading-tight ${selected ? 'bg-accent text-on-accent' : ''}`}>
          {entry.name}
        </span>
      )}
    </div>
  );
}

function ListView({
  entries,
  selected,
  sort,
  setSort,
  inTrash,
  searching,
  renaming,
  onRename,
  onCancelRename,
  onMouseDown,
  onOpen,
  onMenu,
  onDragStart,
  allowDrop,
  dropOn,
}: {
  entries: FileEntry[];
  selected: Set<string>;
  sort: { key: SortKey; asc: boolean };
  setSort: (s: { key: SortKey; asc: boolean }) => void;
  inTrash: boolean;
  searching: boolean;
  renaming: string | null;
  onRename: (e: FileEntry, name: string) => void;
  onCancelRename: () => void;
  onMouseDown: (ev: MouseEvent, e: FileEntry) => void;
  onOpen: (e: FileEntry) => void;
  onMenu: (ev: MouseEvent, e: FileEntry) => void;
  onDragStart: (ev: DragEvent, e: FileEntry) => void;
  allowDrop: (ev: DragEvent) => void;
  dropOn: (ev: DragEvent, dir: string) => void;
}) {
  const lang = getLanguage();
  const time = useSettings().time;
  const head = (key: SortKey, label: string, cls = '') => (
    <button
      type="button"
      className={`truncate px-2 py-1 text-left font-medium hover:text-text ${sort.key === key ? 'text-text' : ''} ${cls}`}
      onClick={() => setSort({ key, asc: sort.key === key ? !sort.asc : true })}
    >
      {label}
      {sort.key === key ? (sort.asc ? ' ▲' : ' ▼') : ''}
    </button>
  );
  // Every row is its own grid, so the widths are fixed; Kind is left out when the window is narrow.
  const cols = 'grid grid-cols-[minmax(0,1fr)_148px_76px] @lg:grid-cols-[minmax(0,1fr)_148px_76px_140px]';
  const shortDate = (ms: number) => formatDateTime(new Date(ms), time, lang);
  return (
    <div className="@container text-[12px]">
      <div className={`${cols} sticky top-0 z-10 border-b border-line bg-bg text-muted`}>
        {head('name', t('files.col.name'), 'pl-3')}
        {head('modified', inTrash ? t('files.col.deleted') : t('files.col.modified'))}
        {head('size', t('info.size'))}
        <span className="hidden @lg:grid">{head('kind', inTrash ? t('files.col.from') : t('info.kind'))}</span>
      </div>
      {entries.map((e, i) => (
        <div
          key={e.path}
          draggable={renaming !== e.path}
          onMouseDown={(ev) => onMouseDown(ev, e)}
          onDoubleClick={() => onOpen(e)}
          onContextMenu={(ev) => onMenu(ev, e)}
          onDragStart={(ev) => onDragStart(ev, e)}
          onDragOver={e.kind === 'folder' && !inTrash ? allowDrop : undefined}
          onDrop={e.kind === 'folder' && !inTrash ? (ev) => dropOn(ev, e.path) : undefined}
          className={`${cols} items-center ${selected.has(e.path) ? 'bg-accent text-on-accent' : i % 2 ? 'bg-hover' : ''} ${e.hidden ? 'opacity-60' : ''}`}
        >
          <span className="flex min-w-0 items-center gap-2 px-3 py-1">
            <EntryIcon entry={e} size={18} />
            {renaming === e.path ? (
              <RenameInput initial={e.name} onDone={(n) => onRename(e, n)} onCancel={onCancelRename} className="flex-1" />
            ) : (
              <span className="truncate">{e.name}</span>
            )}
            {searching && <span className="truncate text-[11px] opacity-60">{e.path.slice(0, e.path.lastIndexOf('/'))}</span>}
          </span>
          <span className="truncate px-2">
            {shortDate(inTrash && e.trash ? e.trash.deleted : e.modified)}
          </span>
          <span className="truncate px-2 tabular-nums">{e.kind === 'folder' ? '—' : formatSize(e.size)}</span>
          <span className="hidden truncate px-2 @lg:block">{inTrash ? e.trash?.originalPath.slice(0, e.trash.originalPath.lastIndexOf('/')) : kindOf(e)}</span>
        </div>
      ))}
    </div>
  );
}
