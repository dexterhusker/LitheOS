import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t, tn, type TranslationKey } from '@shared/i18n';
import { EDITIONS, type Edition } from '@shared/editions';
import type { StoreAppEntry, StoreProgressEvent, StoreState, PackageSource } from '@shared/ipc';
import { AppFrame, useOpenPaths } from '@shared/ui/AppFrame';
import { AppIcon } from '@shared/ui/AppIcon';
import { Button } from '@shared/ui/Button';
import { bytes as formatBytes } from '@shared/ui/bytes';
import { CheckIcon, CloseIcon, DownloadIcon, GridIcon, PackageIcon, RefreshIcon, SearchIcon, ShieldIcon, SparkleIcon } from '@shared/ui/icons';
import { Badge } from '@shared/ui/Pills';
import { Select } from '@shared/ui/Select';
import { Spinner } from '@shared/ui/Spinner';
import { TextField } from '@shared/ui/TextField';

const lithe = window.lithe;
const NO_STATE: StoreState = { jobs: [], updates: 0, loaded: 0 };

type Page = 'discover' | 'lithe' | 'bundles' | 'catalog' | 'updates' | 'installed';
const PAGES: { id: Page; label: TranslationKey; icon: typeof GridIcon }[] = [
  { id: 'discover', label: 'store.discover', icon: SparkleIcon },
  { id: 'lithe', label: 'store.lithe', icon: PackageIcon },
  { id: 'bundles', label: 'store.bundles', icon: GridIcon },
  { id: 'catalog', label: 'store.catalog', icon: SearchIcon },
  { id: 'updates', label: 'store.updates', icon: RefreshIcon },
  { id: 'installed', label: 'store.installed.title', icon: CheckIcon },
];
const isPage = (v: string): v is Page => PAGES.some((p) => p.id === v);

/** The live progress of the job working on a package (or the last one that did). */
const jobOf = (jobs: StoreProgressEvent[], pkg: string) => jobs.find((j) => j.packageName === pkg);
const working = (j?: StoreProgressEvent) => !!j && j.stage !== 'done' && j.stage !== 'error';

function AppCard({
  entry,
  job,
  onInstall,
  onRemove,
  onOpen,
  onUpdate,
}: {
  entry: StoreAppEntry;
  job?: StoreProgressEvent;
  onInstall: (e: StoreAppEntry) => void;
  onRemove: (e: StoreAppEntry) => void;
  onOpen: (e: StoreAppEntry) => void;
  onUpdate: () => void;
}) {
  const busy = working(job);
  const planned = !!entry.planned;
  return (
    <li className="flex items-center gap-3 rounded-[10px] border border-line bg-surface-solid p-3">
      <AppIcon src={entry.iconPath ?? null} name={entry.name} size={44} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="m-0 truncate text-[14px] font-semibold">{entry.name}</h3>
          {entry.coreProtected && (
            <Badge tone="accent">
              <ShieldIcon size={11} /> {t('store.core')}
            </Badge>
          )}
          <Badge>{t(`store.source.${entry.source}` as TranslationKey)}</Badge>
        </div>
        <p className="m-0 truncate text-[12.5px] text-muted">{entry.summary}</p>
        <p className="m-0 truncate text-[11.5px] text-muted">
          {[entry.installedVersion ?? entry.version, entry.downloadSizeBytes ? formatBytes(entry.downloadSizeBytes) : '', entry.packageName].filter(Boolean).join(' · ')}
        </p>
        {busy && (
          <div className="mt-1.5 flex items-center gap-2 text-[11.5px] text-muted" role="status">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-control">
              <div className="h-full bg-accent transition-[width]" style={{ width: `${job!.percent}%` }} />
            </div>
            <span>{job!.message}</span>
          </div>
        )}
        {job?.stage === 'error' && <p className="m-0 mt-1 text-[11.5px] text-danger">{job.message}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {busy ? (
          <Spinner />
        ) : planned ? (
          <Badge>{t('store.comingSoon')}</Badge>
        ) : entry.installed ? (
          <>
            {entry.updateAvailable && <Button variant="primary" onClick={onUpdate}>{t('store.update')}</Button>}
            {entry.source === 'lithe' && <Button onClick={() => onOpen(entry)}>{t('store.open')}</Button>}
            <Button variant="plain" disabled={entry.coreProtected} data-tip={entry.coreProtected ? t('store.protected') : undefined} onClick={() => onRemove(entry)}>
              {t('store.remove')}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={() => onInstall(entry)}>
            <DownloadIcon size={14} />
            {t('store.get')}
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * The App Store: LitheOS's own apps, the editions' bundles, Debian and Flatpak in one place.
 * Nothing runs in the background: it reads the catalogue when opened and asks the system to
 * install and remove through its narrow root helper. Core desktop apps can't be removed.
 */
export function StoreApp() {
  const state = useTopic(lithe?.store, NO_STATE);
  const [page, setPage] = useState<Page>('discover');
  const [entries, setEntries] = useState<StoreAppEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<StoreAppEntry[] | null>(null);
  const [source, setSource] = useState<PackageSource | 'all'>('all');
  const [notice, setNotice] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const load = useCallback(async (refresh = false) => setEntries((await lithe?.store.list(refresh)) ?? []), []);
  useEffect(() => void load(), [load]);
  // an install or removal finished: the list is read again
  const finished = state.jobs.filter((j) => j.stage === 'done' || j.stage === 'error').map((j) => j.jobId).join(',');
  useEffect(() => {
    if (finished) void load();
  }, [finished, load]);

  useOpenPaths((args) => {
    const name = args.find((a) => isPage(a));
    if (name && isPage(name)) setPage(name);
  });

  // Ctrl+F focuses the search; a search opens the catalogue
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        field.current?.focus();
        field.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) return setFound(null);
    let current = true;
    const timer = setTimeout(() => void lithe?.store.search(q, source === 'all' ? {} : { source }).then((r) => current && setFound(r)), 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, source]);

  const install = async (e: StoreAppEntry) => {
    setNotice(null);
    const r = await lithe?.store.install(e.packageName, e.source);
    if (r && !r.ok) setNotice(r.message ?? t('store.failed', { name: e.name }));
  };
  const remove = async (e: StoreAppEntry) => {
    if (!lithe) return;
    setNotice(null);
    const native = e.source === 'lithe';
    const choice = await lithe.shell.choose({
      kind: 'choice',
      title: t('store.remove.title', { name: e.name }),
      message: t(native ? 'store.remove.message.data' : 'store.remove.message', { name: e.name }),
      buttons: [
        { id: 'cancel', label: t('common.cancel') },
        { id: 'remove', label: t('store.remove') },
        ...(e.source === 'apt' || native ? [{ id: 'purge', label: t('store.removePurge'), danger: true }] : []),
      ],
    });
    if (choice !== 'remove' && choice !== 'purge') return;
    const r = await lithe.store.remove(e.packageName, e.source, choice === 'purge');
    if (!r.ok) setNotice(r.message ?? t('store.failed', { name: e.name }));
  };
  const open = (e: StoreAppEntry) => void lithe?.apps.launch(e.id);
  const updateAll = async () => {
    const r = await lithe?.store.updateAll();
    if (r && !r.ok) setNotice(r.message ?? t('store.updateFailed'));
  };

  const all = entries ?? [];
  const list = useMemo<StoreAppEntry[]>(() => {
    const base = found ?? all;
    const filter = (f: (e: StoreAppEntry) => boolean) => base.filter(f);
    if (query.trim() && found) return found;
    switch (page) {
      case 'lithe':
        return filter((e) => e.source === 'lithe' && !e.coreProtected);
      case 'catalog':
        return filter((e) => (e.source === 'apt' || e.source === 'flatpak') && (source === 'all' || e.source === source)).slice(0, 200);
      case 'updates':
        return filter((e) => e.updateAvailable);
      case 'installed':
        return filter((e) => e.installed);
      default:
        return base;
    }
  }, [all, found, page, query, source]);

  const card = (e: StoreAppEntry) => (
    <AppCard key={e.id} entry={e} job={jobOf(state.jobs, e.packageName)} onInstall={install} onRemove={remove} onOpen={open} onUpdate={() => void updateAll()} />
  );

  const searching = query.trim().length > 0;
  const discover = useMemo(() => all.filter((e) => e.source === 'lithe' && !e.installed && !e.planned).slice(0, 6), [all]);

  return (
    <AppFrame
      title={t('app.store')}
      right={
        <>
          {page === 'catalog' && (
            <Select<PackageSource | 'all'>
              label={t('store.source')}
              value={source}
              onChange={setSource}
              options={[{ value: 'all', label: t('store.source.all') }, { value: 'apt', label: t('store.source.apt') }, { value: 'flatpak', label: t('store.source.flatpak') }]}
            />
          )}
          <TextField ref={field} className="w-[220px]" value={query} placeholder={t('store.search')} aria-label={t('store.search')} leading={<SearchIcon size={15} />} onChange={(e) => setQuery(e.target.value)} />
        </>
      }
    >
      <div className="flex h-full min-h-0">
        <nav aria-label={t('app.store')} className="flex w-[210px] shrink-0 flex-col gap-0.5 border-r border-line bg-surface-solid p-2">
          {PAGES.map((p) => {
            const Icon = p.icon;
            return (
              <button
                key={p.id}
                type="button"
                aria-current={page === p.id}
                onClick={() => {
                  setPage(p.id);
                  setQuery('');
                }}
                className={`flex items-center gap-2.5 rounded-md px-3 py-1.5 text-left text-[13px] ${page === p.id && !searching ? 'bg-selection font-medium' : 'hover:bg-hover'}`}
              >
                <Icon size={16} className="shrink-0 text-accent" />
                <span className="flex-1">{t(p.label)}</span>
                {p.id === 'updates' && state.updates > 0 && <span className="rounded-full bg-accent px-1.5 text-[11px] font-medium text-on-accent">{state.updates}</span>}
              </button>
            );
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          {notice && (
            <p role="alert" className="m-0 flex items-center gap-2 border-b border-line bg-[var(--lithe-warning-soft)] px-4 py-2 text-[12.5px] text-warning">
              <span className="flex-1">{notice}</span>
              <button type="button" aria-label={t('common.close')} onClick={() => setNotice(null)}><CloseIcon size={13} /></button>
            </p>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {entries === null && <div className="flex justify-center p-10"><Spinner /></div>}

            {entries !== null && searching && (
              <>
                <h2 className="mb-3 mt-0 text-[15px] font-semibold">{tn('store.results', list.length, { count: list.length, query: query.trim() })}</h2>
                <ul className="m-0 flex list-none flex-col gap-2 p-0">{list.map(card)}</ul>
              </>
            )}

            {entries !== null && !searching && page === 'discover' && (
              <div className="flex flex-col gap-6">
                {discover.length > 0 && (
                  <section>
                    <h2 className="mb-2 mt-0 text-[15px] font-semibold">{t('store.discover.lithe')}</h2>
                    <ul className="m-0 flex list-none flex-col gap-2 p-0">{discover.map(card)}</ul>
                  </section>
                )}
                {state.updates > 0 && (
                  <section className="flex items-center gap-3 rounded-[10px] border border-line bg-surface-solid p-3">
                    <RefreshIcon size={20} className="text-accent" />
                    <p className="m-0 flex-1 text-[13px]">{tn('store.updatesWaiting', state.updates, { count: state.updates })}</p>
                    <Button variant="primary" onClick={() => void updateAll()}>{t('store.updateAll')}</Button>
                  </section>
                )}
                <section>
                  <h2 className="mb-2 mt-0 text-[15px] font-semibold">{t('store.discover.popular')}</h2>
                  <ul className="m-0 flex list-none flex-col gap-2 p-0">{all.filter((e) => e.source === 'apt' || e.source === 'flatpak').slice(0, 8).map(card)}</ul>
                </section>
              </div>
            )}

            {entries !== null && !searching && page === 'bundles' && (
              <div className="flex flex-col gap-6">
                {EDITIONS.filter((e) => e.recommendedApps.apt.length + e.recommendedApps.flatpak.length > 0).map((e) => {
                  const members = all.filter((x) => x.source === 'edition' && x.bundles?.includes(e.id));
                  const missing = members.filter((x) => !x.installed);
                  return (
                    <section key={e.id}>
                      <div className="mb-2 flex items-center gap-3">
                        <h2 className="m-0 flex-1 text-[15px] font-semibold">{t(`inst.edition.${e.id}` as TranslationKey)}</h2>
                        <span className="text-[12px] text-muted">{tn('store.bundle.count', members.length - missing.length, { done: members.length - missing.length, total: members.length })}</span>
                        <Button variant="primary" disabled={missing.length === 0} onClick={() => void lithe?.store.installBundle(e.id as Edition).then((r) => !r.ok && r.message && setNotice(r.message))}>
                          {t('store.installAll')}
                        </Button>
                      </div>
                      <ul className="m-0 flex list-none flex-col gap-2 p-0">{members.map(card)}</ul>
                    </section>
                  );
                })}
              </div>
            )}

            {entries !== null && !searching && (page === 'lithe' || page === 'catalog' || page === 'installed' || page === 'updates') && (
              <>
                {page === 'updates' && (
                  <div className="mb-3 flex items-center gap-3">
                    <p className="m-0 flex-1 text-[13px] text-muted">{list.length ? tn('store.updatesWaiting', list.length, { count: list.length }) : t('store.upToDate')}</p>
                    <Button variant="primary" disabled={list.length === 0} onClick={() => void updateAll()}>{t('store.updateAll')}</Button>
                  </div>
                )}
                {page === 'catalog' && all.every((e) => e.source !== 'apt' && e.source !== 'flatpak') && <p className="text-[13px] text-muted">{t('store.catalog.empty')}</p>}
                <ul className="m-0 flex list-none flex-col gap-2 p-0">{list.map(card)}</ul>
                {page === 'installed' && list.length === 0 && <p className="text-[13px] text-muted">{t('store.installed.empty')}</p>}
              </>
            )}
          </div>

          {state.jobs.length > 0 && (
            <aside aria-label={t('store.activity')} className="max-h-[140px] shrink-0 overflow-y-auto border-t border-line bg-surface-solid px-4 py-2">
              {state.jobs.slice(0, 6).map((j) => (
                <div key={j.jobId} className="flex items-center gap-3 py-0.5 text-[12px]">
                  <span className="w-[140px] shrink-0 truncate font-medium">{j.packageName}</span>
                  <div className="h-1.5 w-[160px] shrink-0 overflow-hidden rounded-full bg-control">
                    <div className={`h-full ${j.stage === 'error' ? 'bg-danger' : 'bg-accent'}`} style={{ width: `${j.stage === 'error' ? 100 : j.percent}%` }} />
                  </div>
                  <span className={`min-w-0 flex-1 truncate ${j.stage === 'error' ? 'text-danger' : 'text-muted'}`}>{j.message}</span>
                  {(j.stage === 'done' || j.stage === 'error') && (
                    <button type="button" aria-label={t('common.close')} className="text-muted hover:text-text" onClick={() => void lithe?.store.dismiss(j.jobId)}>
                      <CloseIcon size={12} />
                    </button>
                  )}
                </div>
              ))}
            </aside>
          )}
        </div>
      </div>
    </AppFrame>
  );
}
