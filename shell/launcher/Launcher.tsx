import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useSettings } from '@shared/app/mount';
import { useOnShown, useTopic } from '@shared/app/hooks';
import { t, type TranslationKey } from '@shared/i18n';
import { APP_GROUPS, type AppGroup, type AppInfo } from '@shared/ipc';
import { wallpaperLook } from '@shared/app/wallpaper';
import { matchScore } from '@shared/search';
import { AppIcon } from '@shared/ui/AppIcon';
import { SearchIcon } from '@shared/ui/icons';

const lithe = window.lithe;
const CELL_W = 132;

/**
 * Launchpad-style launcher: every app in a grid over a blurred wallpaper, with a search field
 * that has focus when it opens. Type to filter (accents, case and spaces don't matter), Enter
 * starts the first result, arrows move, Esc or a click outside the apps closes it.
 */
export function Launcher() {
  const settings = useSettings();
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const wallpaper = useTopic<string | null>(lithe?.wallpaper, null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [shownAt, setShownAt] = useState(0);
  const [cols, setCols] = useState(6);
  const [group, setGroup] = useState<AppGroup | 'all'>('all');
  const L = settings.launcher;
  const list = L.layout === 'list';
  const grouped = L.grouping === 'categories';
  /** The groups that have apps (tabs). */
  const groups = useMemo(() => APP_GROUPS.filter((g) => apps.some((a) => a.group === g)), [apps]);
  const inputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    if (!query.trim()) return grouped && group !== 'all' ? apps.filter((a) => a.group === group) : apps;
    return apps
      .map((a) => ({ a, s: matchScore(query, a.name, [a.genericName, ...a.keywords]) }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s)
      .map((x) => x.a);
  }, [apps, query, grouped, group]);

  useOnShown(
    useCallback(() => {
      setQuery('');
      setSelected(0);
      setShownAt(Date.now());
    }, [])
  );

  // after each opening (the content is re-created to replay its animation)
  useEffect(() => {
    inputRef.current?.focus();
    gridRef.current?.scrollTo({ top: 0 });
  }, [shownAt]);

  // columns of the grid (for arrow up/down)
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCols(list ? 1 : Math.max(1, Math.floor(el.clientWidth / CELL_W))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [list]);

  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    gridRef.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const look = wallpaperLook(settings.wallpaper, wallpaper, { fit: settings.appearance.wallpaperFit, matte: settings.appearance.matte });
  const close = () => lithe?.shell.close();
  const launch = (app: AppInfo | undefined) => {
    if (!app || !lithe) return;
    void lithe.apps.launch(app.id);
    close();
  };

  const onKey = (e: KeyboardEvent) => {
    const n = results.length;
    let next = selected;
    if (e.key === 'Escape') close();
    else if (e.key === 'Enter') launch(results[selected]);
    else if (e.key === 'ArrowRight' && !list) next = Math.min(n - 1, selected + 1);
    else if (e.key === 'ArrowLeft' && !list) next = Math.max(0, selected - 1);
    else if (e.key === 'ArrowDown') next = Math.min(n - 1, selected + cols);
    else if (e.key === 'ArrowUp') next = Math.max(0, selected - cols);
    else return;
    e.preventDefault();
    setSelected(next);
  };

  const openMenu = async (e: MouseEvent, app: AppInfo) => {
    e.preventDefault();
    if (!lithe) return;
    const pinned = settings.dock.pinned.includes(app.id);
    const choice = await lithe.shell.menu({
      items: [
        { id: 'pin', label: pinned ? t('launcher.unpin') : t('launcher.pin') },
        { id: 'shortcut', label: t('launcher.shortcut') },
      ],
      anchor: { x: e.clientX, y: e.clientY, width: 0, height: 0 },
      placement: 'pointer',
    });
    if (choice === 'pin') {
      if (pinned) lithe.dock.unpin(app.id);
      else lithe.dock.pin(app.id);
    } else if (choice === 'shortcut') void lithe.desktop.createShortcut(app.id);
    inputRef.current?.focus();
  };

  return (
    <div className="relative h-full w-full overflow-hidden" onKeyDown={onKey}>
      {/* the wallpaper, blurred, under a tint: Launchpad's look without needing a compositor */}
      <div
        className={`absolute inset-[-40px] ${look.className}`}
        style={{
          ...look.style,
          filter: 'blur(28px) saturate(1.15)',
        }}
      />
      <div className="absolute inset-0 bg-scrim" />

      <div
        key={shownAt}
        className="relative flex h-full flex-col items-center"
        style={{ animation: 'lithe-pop-in 160ms ease-out' }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <label className="mt-[5vh] flex h-9 w-[300px] shrink-0 items-center gap-2 rounded-[10px] border border-line bg-tile px-3 text-text shadow-panel">
          <SearchIcon size={16} className="text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('launcher.search')}
            aria-label={t('launcher.search')}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted"
          />
        </label>

        {grouped && !query && groups.length > 1 && (
          <div role="tablist" className="mt-4 flex shrink-0 gap-1 rounded-[10px] border border-line bg-tile p-1 shadow-panel">
            {(['all', ...groups] as const).map((g) => (
              <button
                key={g}
                type="button"
                role="tab"
                aria-selected={group === g}
                onClick={() => setGroup(g)}
                className={`h-7 rounded-[7px] px-3 text-[12.5px] font-medium ${group === g ? 'bg-accent text-on-accent' : 'text-text hover:bg-hover'}`}
              >
                {t(`launcher.group.${g}` as TranslationKey)}
              </button>
            ))}
          </div>
        )}

        <div
          ref={gridRef}
          className="mt-[3vh] w-full flex-1 overflow-y-auto px-10 pb-10"
          style={{ maxWidth: list ? 640 : L.columns * CELL_W + 80 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          {results.length === 0 ? (
            <p className="mt-20 text-center text-[15px] text-muted">{t('launcher.noResults')}</p>
          ) : (
            <div
              className={list ? 'flex flex-col gap-0.5' : 'grid justify-center'}
              style={list ? undefined : { gridTemplateColumns: `repeat(auto-fill, ${CELL_W}px)` }}
              onClick={(e) => {
                if (e.target === e.currentTarget) close();
              }}
            >
              {results.map((app, i) => (
                <button
                  key={app.id}
                  type="button"
                  data-index={i}
                  data-tip={app.comment || app.name}
                  onClick={() => launch(app)}
                  onContextMenu={(e) => void openMenu(e, app)}
                  onMouseMove={() => i !== selected && setSelected(i)}
                  className={`${
                    list ? 'flex w-full items-center gap-3 rounded-[10px] px-3 py-1.5 text-left' : 'mx-auto my-2 flex w-[116px] flex-col items-center gap-2 rounded-[14px] p-2'
                  } outline-none transition-colors ${i === selected && query ? 'bg-selection' : 'hover:bg-hover'}`}
                >
                  <span className="transition-transform duration-100 active:scale-95">
                    <AppIcon src={app.icon} name={app.name} size={list ? 36 : 72} />
                  </span>
                  {list ? (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] text-text [text-shadow:var(--lithe-label-shadow)]">{app.name}</span>
                      {app.comment && <span className="block truncate text-[12px] text-muted">{app.comment}</span>}
                    </span>
                  ) : (
                    <span className="line-clamp-2 w-full text-center text-[13px] leading-tight text-text [text-shadow:var(--lithe-label-shadow)]">
                      {app.name}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
