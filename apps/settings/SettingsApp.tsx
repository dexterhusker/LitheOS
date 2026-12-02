import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AccountInfo } from '@shared/ipc';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import { Avatar } from '@shared/ui/Avatar';
import {
  AccessibilityIcon,
  AppsIcon,
  BluetoothIcon,
  BrushIcon,
  ChevronRightIcon,
  CloseIcon,
  GamepadIcon,
  GlobeIcon,
  MonitorIcon,
  RestoreIcon,
  SearchIcon,
  ShieldIcon,
  SparkleIcon,
  UserIcon,
  WifiIcon,
} from '@shared/ui/icons';
import { CATEGORY_IDS, PAGE_LABEL, categoryOf, isPage, parentOf, type CategoryId, type Navigate, type PageId } from './registry';
import { PAGES, SEARCH_ENTRIES } from './pages';
import { search, type SearchResult } from './search';

const lithe = window.lithe;

const ICONS: Record<CategoryId, ReactNode> = {
  system: <MonitorIcon size={18} />,
  personalisation: <BrushIcon size={18} />,
  network: <WifiIcon size={18} />,
  bluetooth: <BluetoothIcon size={18} />,
  apps: <AppsIcon size={18} />,
  iris: <SparkleIcon size={18} />,
  gaming: <GamepadIcon size={18} />,
  security: <ShieldIcon size={18} />,
  account: <UserIcon size={18} />,
  time: <GlobeIcon size={18} />,
  accessibility: <AccessibilityIcon size={18} />,
  maintenance: <RestoreIcon size={18} />,
};

/** Space above these categories in the sidebar (scannable groups). */
const GROUP_START = new Set<CategoryId>(['network', 'iris', 'security', 'maintenance']);

/**
 * Settings, modelled on Windows 11's: categories in a sidebar, each page made of cards, and a
 * search field that finds any setting. Opened with a page name ('about', 'display#refresh-rate')
 * it goes straight there.
 */
export function SettingsApp() {
  const [page, setPage] = useState<PageId>('system');
  const [flash, setFlash] = useState<{ anchor: string; n: number } | null>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const account = useTopic<AccountInfo | null>(lithe?.account, null);

  const navigate: Navigate = (p, anchor) => {
    setPage(p);
    setFlash(anchor ? { anchor, n: Date.now() } : null);
    if (!anchor) mainRef.current?.scrollTo({ top: 0 });
  };

  useOpenPaths((args) => {
    for (const a of args) {
      const [p, anchor] = a.split('#');
      if (p && isPage(p)) {
        setQuery('');
        navigate(p, anchor);
        return;
      }
    }
  });

  // Ctrl+K (or Ctrl+F) focuses the search field, from anywhere in the window
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'f')) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // a row reached from search or a link: scrolled into view and highlighted for a moment
  useLayoutEffect(() => {
    if (!flash) return;
    let tries = 0;
    let timer = 0;
    const find = () => {
      const el = mainRef.current?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(flash.anchor)}"]`);
      if (!el) {
        // pages that load their data first draw the row a moment later
        if (tries++ < 20) timer = window.setTimeout(find, 50);
        return;
      }
      el.scrollIntoView({ block: 'center' });
      el.classList.remove('lithe-flash');
      void el.offsetWidth; // restart the animation
      el.classList.add('lithe-flash');
    };
    find();
    return () => window.clearTimeout(timer);
  }, [flash, page]);

  const results: SearchResult[] = useMemo(() => search(SEARCH_ENTRIES, query), [query]);
  useEffect(() => setCursor(0), [query]);

  const open = (r: SearchResult) => {
    navigate(r.entry.page, r.entry.anchor);
    setQuery('');
  };

  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') setCursor((c) => Math.min(results.length - 1, c + 1));
    else if (e.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1));
    else if (e.key === 'Enter' && results[cursor]) open(results[cursor]!);
    else if (e.key === 'Escape') {
      if (query) setQuery('');
      else (e.target as HTMLInputElement).blur();
    } else return;
    e.preventDefault();
  };

  const category = categoryOf(page);
  const parent = parentOf(page);
  const Body = PAGES[page];

  return (
    <AppFrame title={t('app.settings')}>
      <div className="flex h-full">
        <nav className="flex w-[240px] shrink-0 flex-col border-r border-line bg-surface-solid">
          <div className="p-3 pb-2">
            <button
              type="button"
              onClick={() => navigate('account')}
              className="mb-2 flex w-full items-center gap-3 rounded-[10px] p-2 text-left hover:bg-hover"
            >
              <Avatar account={account} size={44} />
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-semibold">{account?.realName || account?.username}</span>
                <span className="block truncate text-[12px] text-muted">{account?.username}</span>
              </span>
            </button>
            <div className="relative">
              <SearchIcon size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
                placeholder={t('settings.search')}
                aria-label={t('settings.search')}
                spellCheck={false}
                className="h-8 w-full rounded-[8px] border border-line bg-field pl-8 pr-7 text-[13px] text-text outline-none placeholder:text-muted focus:border-accent"
              />
              {query && (
                <button
                  type="button"
                  aria-label={t('settings.search.clear')}
                  onClick={() => setQuery('')}
                  className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-hover"
                >
                  <CloseIcon size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            {query ? (
              <SearchResults results={results} cursor={cursor} onOpen={open} onHover={setCursor} />
            ) : (
              CATEGORY_IDS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => navigate(c)}
                  className={`flex w-full items-center gap-3 rounded-[8px] px-3 py-[7px] text-left text-[13px] transition-colors ${
                    GROUP_START.has(c) ? 'mt-3' : 'mt-0.5'
                  } ${category === c ? 'bg-selection font-medium text-text' : 'text-text hover:bg-hover'}`}
                >
                  <span className={category === c ? 'text-accent' : 'text-muted'}>{ICONS[c]}</span>
                  <span className="truncate">{t(PAGE_LABEL[c])}</span>
                </button>
              ))
            )}
          </div>
        </nav>

        <main ref={mainRef} className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <div className="mx-auto max-w-[760px] px-8 pb-10 pt-6">
            <h1 className="mb-5 flex min-w-0 items-center gap-2 text-[24px] font-semibold">
              {parent ? (
                <>
                  <button type="button" className="shrink-0 whitespace-nowrap text-muted hover:text-text" onClick={() => navigate(parent)}>
                    {t(PAGE_LABEL[parent])}
                  </button>
                  <ChevronRightIcon size={18} className="shrink-0 text-muted" />
                  <span className="min-w-0 truncate">{t(PAGE_LABEL[page])}</span>
                </>
              ) : (
                t(PAGE_LABEL[page])
              )}
            </h1>
            <Body navigate={navigate} />
          </div>
        </main>
      </div>
    </AppFrame>
  );
}

function SearchResults({
  results,
  cursor,
  onOpen,
  onHover,
}: {
  results: SearchResult[];
  cursor: number;
  onOpen: (r: SearchResult) => void;
  onHover: (i: number) => void;
}) {
  if (!results.length) return <p className="px-2 py-3 text-[12px] text-muted">{t('settings.search.none')}</p>;
  return (
    <ul role="listbox" aria-label={t('settings.search')} className="flex flex-col gap-0.5">
      {results.map((r, i) => (
        <li key={`${r.entry.page}#${r.entry.anchor ?? ''}`} role="option" aria-selected={i === cursor}>
          <button
            type="button"
            onClick={() => onOpen(r)}
            onMouseMove={() => onHover(i)}
            className={`flex w-full flex-col rounded-[8px] px-3 py-1.5 text-left ${i === cursor ? 'bg-selection' : ''}`}
          >
            <span className="truncate text-[13px] text-text">{r.title}</span>
            <span className="truncate text-[11px] text-muted">{r.path}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
