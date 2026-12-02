import { app } from 'electron';
import { existsSync, rmSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { EDITIONS, editionInfo, isEdition, type Edition } from '../../../shared/editions';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { matchScore } from '../../../shared/search';
import {
  isProtectedPackage,
  isPackageSource,
  nativeByPackage,
  NATIVE_APPS,
  validPackageName,
  type PackageSource,
  type StoreAppEntry,
  type StoreFilters,
  type StoreProgressEvent,
  type StoreResult,
  type StoreState,
} from '../../../shared/store';
import { APP_ICONS } from '../../apps/icons';
import { optionalApps, syncLitheApp } from '../../apps';
import { findExecutable, HOME, run, useFakes } from '../../env';
import { handle, isBool, isStr, topic } from '../../hub';
import { adminHelper } from '../admin';
import { launchApp } from '../apps';
import { fromApp, intents } from '../graph';
import { getSettings } from '../settings';
import { parseDownloadSize, parseDpkgInstalled, parseFlatpak, parseUpgradable, readAppstream, type RawApp } from './catalog';
import { APPS_DIR, isNativeInstalled, nativeVersion, simSet, simState } from './native';

/**
 * The App Store's service (docs/litheos_app_store_architecture_specification.md). Four sources
 * in one list: LitheOS's own apps (local .deb pool + remote APT), the editions' bundles, Debian
 * (apt + AppStream) and Flatpak. Nothing runs while the Store is closed: the catalogue is read
 * when asked, and the work itself happens as root through `lithe-admin store …`, which runs
 * the narrow lithe-pkg-helper (it refuses the protected core packages, whatever is asked here).
 */

const state = topic<StoreState>('store', { jobs: [], updates: 0, loaded: 0 });
const lang = () => getSettings().language;
const t = (key: string, vars?: Record<string, string | number>) => translate(lang(), key as TranslationKey, vars);

// ------------------------------------------------------------------ the catalogue

/** Debian applications and Flatpaks used in development without a package system. */
const FAKE_APT: RawApp[] = [
  { id: 'org.videolan.VLC', pkg: 'vlc', name: 'VLC', summary: 'Multimedia player', categories: ['AudioVideo'], keywords: ['video', 'media'], icon: null },
  { id: 'org.gimp.GIMP', pkg: 'gimp', name: 'GIMP', summary: 'Image editor', categories: ['Graphics'], keywords: ['photo', 'paint'], icon: null },
  { id: 'org.libreoffice.LibreOffice', pkg: 'libreoffice', name: 'LibreOffice', summary: 'Office suite', categories: ['Office'], keywords: ['writer', 'calc'], icon: null },
  { id: 'org.mozilla.firefox', pkg: 'firefox-esr', name: 'Firefox ESR', summary: 'Web browser', categories: ['Network'], keywords: ['browser', 'web'], icon: null },
  { id: 'org.inkscape.Inkscape', pkg: 'inkscape', name: 'Inkscape', summary: 'Vector graphics editor', categories: ['Graphics'], keywords: ['svg'], icon: null },
  { id: 'org.gnome.gedit', pkg: 'gedit', name: 'gedit', summary: 'Text editor', categories: ['Utility'], keywords: ['text'], icon: null },
];
const FAKE_FLATPAK = [
  { id: 'io.freetubeapp.FreeTube', name: 'FreeTube', summary: 'Private YouTube client', version: '0.23.0' },
  { id: 'org.signal.Signal', name: 'Signal', summary: 'Private messenger', version: '7.0' },
  { id: 'com.spotify.Client', name: 'Spotify', summary: 'Music streaming', version: '1.2' },
];

/** What the AppStream parse found; read once per ten minutes (it is static data on disk). */
let appstream: { at: number; apps: RawApp[] } | null = null;
const CATALOGUE_DIRS = ['/var/lib/swcatalog/xml', '/var/cache/swcatalog/xml', '/usr/share/swcatalog/xml'];

let cache: { at: number; entries: StoreAppEntry[]; haystack: string[] } | null = null;
let inFlight: Promise<StoreAppEntry[]> | null = null;

async function installedDebs(): Promise<Map<string, string>> {
  if (useFakes) return new Map(Object.entries(simState().installed).filter(([, s]) => s === 'apt').map(([p]) => [p, '1.0']));
  const out = await run('dpkg-query', ['-W', '-f', '${Package}\t${Version}\t${db:Status-Abbrev}\n'], 15000);
  return out ? parseDpkgInstalled(out) : new Map();
}

async function installedFlatpaks(): Promise<Map<string, string>> {
  if (useFakes) return new Map(Object.entries(simState().installed).filter(([, s]) => s === 'flatpak').map(([p]) => [p, '1.0']));
  if (!findExecutable('flatpak')) return new Map();
  const out = await run('flatpak', ['list', '--app', '--system', '--columns=application,name,version'], 15000);
  return new Map(parseFlatpak(out ?? '', false).map((f) => [f.id, f.version]));
}

async function flatpakCatalogue(): Promise<{ id: string; name: string; summary: string; version: string }[]> {
  if (useFakes) return FAKE_FLATPAK;
  if (!findExecutable('flatpak')) return [];
  const out = await run('flatpak', ['remote-ls', '--app', '--system', '--cached', '--columns=application,name,summary,version', 'flathub'], 30000);
  return out ? parseFlatpak(out, true) : [];
}

async function upgradable(): Promise<Map<string, { version: string; from: string }>> {
  if (useFakes) return new Map();
  const out = await run('apt', ['list', '--upgradable'], 20000);
  return out ? parseUpgradable(out) : new Map();
}

const CATEGORY_OF = (cats: string[]): string => {
  if (cats.includes('Game')) return 'games';
  if (cats.some((c) => ['Development', 'IDE'].includes(c))) return 'development';
  if (cats.some((c) => ['AudioVideo', 'Audio', 'Video', 'Music'].includes(c))) return 'media';
  if (cats.some((c) => ['Graphics', 'Photography'].includes(c))) return 'graphics';
  if (cats.includes('Office')) return 'office';
  if (cats.includes('Network')) return 'internet';
  if (cats.some((c) => ['System', 'Settings', 'Utility'].includes(c))) return 'utilities';
  return 'other';
};

/** The Store's list: LitheOS apps, edition bundles' apps, Debian applications and Flatpaks. */
async function build(): Promise<StoreAppEntry[]> {
  const [debs, flats, ups, flatCatalogue] = await Promise.all([installedDebs(), installedFlatpaks(), upgradable(), flatpakCatalogue()]);
  const entries: StoreAppEntry[] = [];
  const version = app.getVersion();

  // 1. LitheOS's own apps
  for (const n of NATIVE_APPS) {
    const installed = isNativeInstalled(n.id);
    entries.push({
      id: `lithe:${n.id}`,
      packageName: n.packageName,
      name: t(n.nameKey),
      summary: n.planned ? `${t(n.summaryKey)} — ${t('store.comingSoon')}` : t(n.summaryKey),
      category: n.category,
      source: 'lithe',
      version,
      ...(installed ? { installedVersion: nativeVersion(n.id) || version } : {}),
      installed,
      updateAvailable: !!ups.get(n.packageName),
      coreProtected: n.core,
      downloadSizeBytes: n.sizeBytes || undefined,
      iconPath: APP_ICONS[n.id],
      ...(n.graph ? { graphApp: n.graph } : {}),
      ...(n.planned ? { planned: true } : {}),
    });
  }

  // 2. what the editions offer (one entry per package, listing every bundle that has it)
  const bundled = new Map<string, { transport: 'apt' | 'flatpak'; bundles: string[] }>();
  for (const e of EDITIONS) {
    for (const [transport, list] of [['apt', e.recommendedApps.apt], ['flatpak', e.recommendedApps.flatpak]] as const) {
      for (const pkg of list) {
        const key = `${transport}:${pkg}`;
        const cur = bundled.get(key) ?? { transport, bundles: [] };
        cur.bundles.push(e.id);
        bundled.set(key, cur);
      }
    }
  }
  const named = new Map(FAKE_APT.map((a) => [a.pkg, a.name]));
  for (const [key, b] of bundled) {
    const pkg = key.slice(key.indexOf(':') + 1);
    const installedVersion = b.transport === 'apt' ? debs.get(pkg) : flats.get(pkg);
    entries.push({
      id: `edition:${key}`,
      packageName: pkg,
      name: named.get(pkg) ?? (b.transport === 'flatpak' ? (pkg.split('.').at(-1) ?? pkg) : pkg),
      summary: t('store.inBundles', { bundles: b.bundles.map((x) => t(`inst.edition.${x}` as TranslationKey)).join(', ') }),
      category: 'bundle',
      source: 'edition',
      version: '',
      ...(installedVersion ? { installedVersion } : {}),
      installed: !!installedVersion,
      updateAvailable: b.transport === 'apt' && !!ups.get(pkg),
      coreProtected: false,
      bundles: b.bundles,
    });
  }

  // 3. Debian applications (AppStream)
  if (!appstream || Date.now() - appstream.at > 10 * 60_000) appstream = { at: Date.now(), apps: useFakes ? FAKE_APT : readAppstream(CATALOGUE_DIRS) };
  const have = new Set(NATIVE_APPS.map((n) => n.packageName));
  for (const a of appstream.apps) {
    if (!a.pkg || have.has(a.pkg)) continue;
    const installedVersion = debs.get(a.pkg);
    const up = ups.get(a.pkg);
    entries.push({
      id: `apt:${a.pkg}`,
      packageName: a.pkg,
      name: a.name,
      summary: a.summary,
      category: CATEGORY_OF(a.categories),
      source: 'apt',
      version: up?.version ?? installedVersion ?? '',
      ...(installedVersion ? { installedVersion } : {}),
      installed: !!installedVersion,
      updateAvailable: !!up,
      coreProtected: isProtectedPackage(a.pkg),
    });
  }

  // 4. Flatpak (Flathub)
  for (const f of flatCatalogue) {
    const installedVersion = flats.get(f.id);
    entries.push({
      id: `flatpak:${f.id}`,
      packageName: f.id,
      name: f.name,
      summary: f.summary,
      category: 'flatpak',
      source: 'flatpak',
      version: f.version,
      ...(installedVersion ? { installedVersion } : {}),
      installed: !!installedVersion,
      updateAvailable: false,
      coreProtected: false,
    });
  }
  return entries;
}

async function catalogue(refresh = false): Promise<StoreAppEntry[]> {
  if (cache && !refresh && Date.now() - cache.at < 30_000) return cache.entries;
  inFlight ??= build()
    .then((entries) => {
      cache = { at: Date.now(), entries, haystack: entries.map((e) => `${e.name} ${e.summary} ${e.packageName}`.toLowerCase()) };
      state.set({ ...state.get(), updates: entries.filter((e) => e.updateAvailable).length, loaded: cache.at });
      return entries;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

const invalidate = () => {
  cache = null;
};

/** Name and summary first, then the package name: a few thousand entries scored in a few milliseconds. */
export async function searchStore(query: string, filters: StoreFilters = {}, limit = 60): Promise<StoreAppEntry[]> {
  const entries = await catalogue();
  const q = query.trim();
  const pool = entries.filter((e) => (!filters.source || e.source === filters.source) && (!filters.category || e.category === filters.category) && (!filters.installedOnly || e.installed));
  if (!q) return pool.slice(0, limit);
  return pool
    .map((e) => ({ e, score: matchScore(q, e.name, [e.summary, e.packageName]) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name))
    .slice(0, limit)
    .map((x) => x.e);
}

export const sourceLabel = (s: PackageSource): string => t(`store.source.${s}`);

// ------------------------------------------------------------------ jobs

interface Job {
  id: string;
  packageName: string;
  kind: 'install' | 'remove' | 'update';
  source: PackageSource;
  purge: boolean;
}

const results = new Map<string, Promise<{ ok: boolean; message: string }>>();
let queue: Promise<unknown> = Promise.resolve();

function emit(ev: StoreProgressEvent): void {
  const s = state.get();
  state.set({ ...s, jobs: [ev, ...s.jobs.filter((j) => j.jobId !== ev.jobId)].slice(0, 30) });
}

/** Which tool installs an "edition" package: Debian's apt, or Flathub, whichever lists it. */
function transportOf(pkg: string): 'apt' | 'flatpak' {
  return EDITIONS.some((e) => e.recommendedApps.flatpak.includes(pkg)) && !EDITIONS.some((e) => e.recommendedApps.apt.includes(pkg)) ? 'flatpak' : 'apt';
}

/** The helper's output ("@@STAGE name", "@@PROGRESS 40", "@@ERROR text") as progress events. */
function lineHandler(job: Job): (line: string) => void {
  let pct = 0;
  return (line) => {
    const stage = /^@@STAGE (resolving|downloading|installing|removing)$/.exec(line);
    const prog = /^@@PROGRESS (\d{1,3})(?: (.*))?$/.exec(line);
    if (stage) emit({ jobId: job.id, packageName: job.packageName, stage: stage[1] as StoreProgressEvent['stage'], percent: pct, message: t(`store.stage.${stage[1]}` as TranslationKey) });
    else if (prog) {
      pct = Math.min(99, Number(prog[1]));
      emit({ jobId: job.id, packageName: job.packageName, stage: state.get().jobs.find((j) => j.jobId === job.id)?.stage === 'removing' ? 'removing' : 'installing', percent: pct, message: prog[2] ?? '' });
    }
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The work of one job, as root. Fake mode acts it out and keeps its state in store-sim.json. */
async function work(job: Job): Promise<{ ok: boolean; message: string }> {
  const name = nativeByPackage(job.packageName)?.nameKey ? t(nativeByPackage(job.packageName)!.nameKey) : job.packageName;
  const onLine = lineHandler(job);
  if (useFakes) {
    const auth = await adminHelper(['true'], 'admin.reason.store');
    if (!auth.ok) return { ok: false, message: auth.error === 'cancelled' ? t('store.cancelled') : t('store.failed', { name }) };
    for (const [stage, pct] of [['resolving', 5], ['downloading', 35], [job.kind === 'remove' ? 'removing' : 'installing', 75]] as const) {
      emit({ jobId: job.id, packageName: job.packageName, stage, percent: pct, message: t(`store.stage.${stage}` as TranslationKey) });
      await sleep(350);
    }
    simSet((s) => {
      const native = nativeByPackage(job.packageName);
      if (job.kind === 'update') return;
      if (native) s.removed = job.kind === 'install' ? s.removed.filter((x) => x !== native.id) : [...new Set([...s.removed, native.id])];
      else if (job.kind === 'install') s.installed[job.packageName] = job.source === 'edition' ? transportOf(job.packageName) : job.source;
      else delete s.installed[job.packageName];
    });
    return { ok: true, message: t(job.kind === 'remove' ? 'store.removed' : job.kind === 'update' ? 'store.updated' : 'store.installed', { name }) };
  }
  const transport = job.source === 'edition' ? transportOf(job.packageName) : job.source;
  const argv = job.kind === 'update' ? ['store', 'update-all'] : job.kind === 'install' ? ['store', 'install', transport, job.packageName] : ['store', 'remove', transport, job.packageName, ...(job.purge ? ['--purge'] : [])];
  emit({ jobId: job.id, packageName: job.packageName, stage: 'resolving', percent: 0, message: t('store.stage.resolving') });
  const r = await adminHelper(argv, 'admin.reason.store', { onLine, timeoutMs: 30 * 60_000 });
  if (r.ok) return { ok: true, message: t(job.kind === 'remove' ? 'store.removed' : job.kind === 'update' ? 'store.updated' : 'store.installed', { name }) };
  if (r.error === 'cancelled') return { ok: false, message: t('store.cancelled') };
  return { ok: false, message: `${t('store.failed', { name })}${r.message ? ` ${r.message.split('\n').at(-1) ?? ''}` : ''}`.trim() };
}

/** Set by the suite (services/suite): what an installed or removed app starts and stops (its graph namespace, intents and Iris permission row). */
let hooks: { activate: (id: string) => void; deactivate: (id: string, purge: boolean) => void } = { activate: () => undefined, deactivate: () => undefined };
export const setNativeHooks = (h: typeof hooks): void => void (hooks = h);

/** After a LitheOS app was installed or removed: the app list, the graph and Iris's permission row follow. */
function afterNative(pkg: string, kind: Job['kind'], purge: boolean): void {
  const n = nativeByPackage(pkg);
  if (!n || n.planned) return;
  if (optionalApps().includes(n.id)) syncLitheApp(n.id);
  if (kind === 'install') hooks.activate(n.id);
  else if (kind === 'remove') {
    hooks.deactivate(n.id, purge);
    if (purge) {
      // the app's own data (never the user's documents: Notes keeps its .md files in Documents)
      const dir = path.join(HOME, n.dataDir);
      if (n.dataDir.startsWith('.local/share/lithe/') && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    }
  }
}

function enqueue(job: Job): string {
  const done = queue.then(async () => {
    emit({ jobId: job.id, packageName: job.packageName, stage: 'resolving', percent: 0, message: t('store.stage.resolving') });
    let r: { ok: boolean; message: string };
    try {
      r = await work(job);
    } catch (e) {
      console.error('[store] job failed:', (e as Error).message);
      r = { ok: false, message: t('store.failed', { name: job.packageName }) };
    }
    if (r.ok) afterNative(job.packageName, job.kind, job.purge);
    invalidate();
    emit({ jobId: job.id, packageName: job.packageName, stage: r.ok ? 'done' : 'error', percent: r.ok ? 100 : 0, message: r.message });
    void catalogue(true).catch(() => undefined);
    return r;
  });
  queue = done.catch(() => undefined);
  results.set(job.id, done);
  return job.id;
}

export interface StoreRequest {
  packageName: string;
  source: PackageSource;
}

function check(packageName: unknown, source: unknown): { ok: true; packageName: string; source: PackageSource } | { ok: false; result: StoreResult } {
  if (!isStr(packageName, 200) || !isPackageSource(source) || !validPackageName(packageName, source === 'edition' ? 'apt' : source)) return { ok: false, result: { ok: false, error: 'invalid' } };
  return { ok: true, packageName, source };
}

export function install(packageName: unknown, source: unknown): StoreResult {
  const c = check(packageName, source);
  if (!c.ok) return c.result;
  const n = nativeByPackage(c.packageName);
  if (n?.planned) return { ok: false, error: 'unavailable', message: t('store.comingSoon') };
  return { ok: true, jobId: enqueue({ id: randomUUID().slice(0, 8), packageName: c.packageName, kind: 'install', source: c.source, purge: false }) };
}

export function remove(packageName: unknown, source: unknown, purgeData: unknown): StoreResult {
  const c = check(packageName, source);
  if (!c.ok) return c.result;
  // the helper refuses these too; saying no here saves the password question
  if (isProtectedPackage(c.packageName) || nativeByPackage(c.packageName)?.core) return { ok: false, error: 'protected', message: t('store.protected') };
  return { ok: true, jobId: enqueue({ id: randomUUID().slice(0, 8), packageName: c.packageName, kind: 'remove', source: c.source, purge: purgeData === true }) };
}

export function updateAll(): StoreResult {
  return { ok: true, jobId: enqueue({ id: randomUUID().slice(0, 8), packageName: 'updates', kind: 'update', source: 'apt', purge: false }) };
}

/** Everything in an edition's bundle that is not installed yet, one job each. */
export async function installBundle(edition: unknown): Promise<StoreResult> {
  if (!isEdition(edition)) return { ok: false, error: 'invalid' };
  const wanted = editionInfo(edition as Edition).recommendedApps;
  const all = await catalogue(true);
  let last: string | null = null;
  for (const e of all) {
    if (e.source !== 'edition' || e.installed || !(wanted.apt.includes(e.packageName) || wanted.flatpak.includes(e.packageName))) continue;
    const r = install(e.packageName, 'edition');
    if (r.ok) last = r.jobId;
  }
  return last ? { ok: true, jobId: last } : { ok: false, error: 'unknown', message: t('store.bundleDone') };
}

/** Waits for a job (the Iris tools answer when it has finished). */
export const waitForJob = (id: string): Promise<{ ok: boolean; message: string }> => results.get(id) ?? Promise.resolve({ ok: false, message: t('store.failed', { name: id }) });

// ------------------------------------------------------------------ what Iris sees

export function storeInfo(packageName: string, source: PackageSource): { name: string; source: string; sizeBytes?: number; installed: boolean } | null {
  const hit = cache?.entries.find((e) => e.packageName === packageName && (e.source === source || (source === 'lithe' && e.source === 'lithe')));
  if (!hit) {
    const n = nativeByPackage(packageName);
    return n && !n.planned ? { name: t(n.nameKey), source: sourceLabel('lithe'), sizeBytes: n.sizeBytes || undefined, installed: isNativeInstalled(n.id) } : null;
  }
  return { name: hit.name, source: sourceLabel(hit.source), ...(hit.downloadSizeBytes ? { sizeBytes: hit.downloadSizeBytes } : {}), installed: hit.installed };
}

/** For the approval question: how much an apt package will download (best effort). */
export async function downloadSize(packageName: string): Promise<number | null> {
  if (useFakes || !validPackageName(packageName, 'apt')) return null;
  const out = await run('apt-get', ['-s', 'install', '--no-install-recommends', packageName], 20000);
  return out ? parseDownloadSize(out) : null;
}

export const storeBridge = {
  async search(query: string): Promise<string> {
    const hits = await searchStore(query, {}, 8);
    return hits.map((h) => `- ${h.name} [${sourceLabel(h.source)}] — ${h.summary} (package: ${h.packageName}, source: ${h.source}${h.installed ? ', installed' : ''}${h.coreProtected ? ', core' : ''})`).join('\n');
  },
  info: storeInfo,
  async install(pkg: string, source: PackageSource): Promise<{ ok: boolean; message: string }> {
    const r = install(pkg, source);
    return r.ok ? waitForJob(r.jobId) : { ok: false, message: r.message ?? t('store.failed', { name: pkg }) };
  },
  async remove(pkg: string, source: PackageSource, purge: boolean): Promise<{ ok: boolean; message: string }> {
    const r = remove(pkg, source, purge);
    return r.ok ? waitForJob(r.jobId) : { ok: false, message: r.message ?? t('store.failed', { name: pkg }) };
  },
};

// ------------------------------------------------------------------ start

let watcher: FSWatcher | null = null;

export function startStore(): void {
  const mine = (e: Parameters<typeof fromApp>[0]) => fromApp(e, 'store');
  handle('store:list', (e, refresh) => (mine(e) ? catalogue(refresh === true) : []));
  handle('store:search', (e, query, filters) => {
    if (!mine(e) || !isStr(query, 200)) return [];
    const f = (filters && typeof filters === 'object' ? filters : {}) as Record<string, unknown>;
    return searchStore(query, {
      ...(isPackageSource(f.source) ? { source: f.source } : {}),
      ...(isStr(f.category, 40) ? { category: f.category } : {}),
      ...(isBool(f.installedOnly) ? { installedOnly: f.installedOnly } : {}),
    });
  });
  handle('store:install', (e, pkg, source) => (mine(e) ? install(pkg, source) : { ok: false, error: 'denied' }));
  handle('store:remove', (e, pkg, source, purge) => (mine(e) ? remove(pkg, source, purge) : { ok: false, error: 'denied' }));
  handle('store:update-all', (e) => (mine(e) ? updateAll() : { ok: false, error: 'denied' }));
  handle('store:install-bundle', (e, edition) => (mine(e) ? installBundle(edition) : { ok: false, error: 'denied' }));
  handle('store:dismiss', (e, jobId) => {
    if (!mine(e) || !isStr(jobId, 20)) return false;
    state.set({ ...state.get(), jobs: state.get().jobs.filter((j) => j.jobId !== jobId) });
    return true;
  });

  // The packages put their markers in /usr/lib/lithe/apps: when one appears or goes (apt in a
  // Terminal, the helper), the app list follows.
  if (!useFakes && existsSync(APPS_DIR)) {
    try {
      watcher = watch(APPS_DIR, { recursive: false }, () => {
        invalidate();
        for (const id of optionalApps()) syncLitheApp(id);
      });
    } catch (err) {
      console.error('[store] cannot watch', APPS_DIR, (err as Error).message);
    }
  }
}

export function stopStore(): void {
  watcher?.close();
  watcher = null;
}

/** The Store's own intents: Iris can open it and look things up (installing goes through its own approved tools). */
export function activateStore(): void {
  intents.register('store', {
    open: async () => ((await launchApp('lithe:store', [])).ok ? { ok: true, reply: t('store.intent.opened') } : { ok: false, reply: t('store.intent.failed') }),
    search: async (req) => {
      const hits = await searchStore(req.target ?? '', {}, 8);
      return hits.length ? { ok: true, reply: t('store.intent.found', { count: hits.length }), output: await storeBridge.search(req.target ?? '') } : { ok: true, reply: t('store.intent.none') };
    },
  });
}
