import { app } from 'electron';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { translate, type TranslationKey } from '../../../shared/i18n';
import type { AdminResult, LitheCommit, LitheUpdatePhase, LitheUpdateState } from '../../../shared/ipc';
import { validRemote } from '../../../shared/settingsSchema';
import { findExecutable, HOME, useFakes } from '../../env';
import { handle, on, topic } from '../../hub';
import { adminHelper } from '../admin';
import { getSettings, onSettingsChange, updateSettings } from '../settings';
import { restartShell } from '../system';
import { exec, git, incomingSince, installRefusal, moveTo, readHistory, sameCommit, tail } from './repo';

/**
 * Settings → Maintenance → Updates → "LitheOS software": updating the desktop itself (apps/,
 * system/, shared/) from a git checkout, without an ISO.
 *
 * How a live system is laid out: LitheOS runs from /opt/litheos/app (package.json, dist/,
 * dist-system/; root-owned, copied there by the ISO build), Electron from /opt/litheos/electron.
 * An update is the same copy, done again:
 *   git pull + npm run build  →  as the user, in the checkout (nothing needs root)
 *   copy dist/ and dist-system/ to /opt/litheos/app  →  `lithe-admin update-deploy` (root)
 *   restart LitheOS  →  the session script starts it again
 * Only the build's own files are ever copied to the system, never scripts that run as root.
 */

const DEFAULT_REPO = path.join(HOME, 'LitheOS');
const MAX_LOG = 400;
const FAKE_COMMIT = 'a1b2c3d4e5f6';

const empty = (): LitheUpdateState => ({
  installed: { version: '', commit: null, date: null },
  repo: { path: DEFAULT_REPO, remote: '', exists: false, branch: null, head: null, dirty: false },
  tools: { git: false, node: false, npm: false },
  check: { busy: false, at: null, behind: 0, incoming: [], remoteHead: null, error: null },
  history: [],
  job: { busy: false, phase: 'idle', log: [], error: null, needsHelper: false, target: null },
});
const state = topic<LitheUpdateState>('litheupdate', empty());
const patch = (p: Partial<LitheUpdateState>): void => state.set({ ...state.get(), ...p });
const patchJob = (p: Partial<LitheUpdateState['job']>): void => patch({ job: { ...state.get().job, ...p } });
const patchCheck = (p: Partial<LitheUpdateState['check']>): void => patch({ check: { ...state.get().check, ...p } });

const t = (key: string, vars?: Record<string, string | number>) => translate(getSettings().language, key as TranslationKey, vars);

// ------------------------------------------------------------------ what is there

const repoPath = (): string => getSettings().litheUpdate.repo || DEFAULT_REPO;

function readInstalled(): LitheUpdateState['installed'] {
  if (useFakes) return { version: '0.5.0', commit: fakeInstalled, date: '2026-12-01T10:00:00Z' };
  const dir = app.getAppPath();
  try {
    const j = JSON.parse(readFileSync(path.join(dir, 'version.json'), 'utf8')) as { version?: string; commit?: string; date?: string };
    return { version: j.version ?? '', commit: j.commit && j.commit !== 'unknown' ? j.commit : null, date: j.date ?? null };
  } catch {
    // built into the ISO, or run from a checkout: no record of which commit
    try {
      return { version: (JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version?: string }).version ?? '', commit: null, date: null };
    } catch {
      return { version: '', commit: null, date: null };
    }
  }
}

const tools = (): LitheUpdateState['tools'] =>
  useFakes ? { git: true, node: true, npm: true } : { git: !!findExecutable('git'), node: !!findExecutable('node'), npm: !!findExecutable('npm') };

async function readRepo(): Promise<LitheUpdateState['repo']> {
  const cfg = getSettings().litheUpdate;
  const dir = repoPath();
  const base = { path: dir, remote: cfg.remote, exists: false, branch: null, head: null, dirty: false };
  if (useFakes) return { ...base, exists: true, remote: cfg.remote, branch: 'main', head: FAKE_COMMIT, dirty: false };
  if (!existsSync(path.join(dir, '.git')) || !tools().git) return base;
  const [head, branch, remote, status] = await Promise.all([
    git(dir, ['rev-parse', '--short=12', 'HEAD']),
    git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(dir, ['remote', 'get-url', 'origin']),
    git(dir, ['status', '--porcelain']),
  ]);
  return {
    path: dir,
    remote: cfg.remote || (remote.code === 0 ? remote.out.trim() : ''),
    exists: true,
    branch: branch.code === 0 ? branch.out.trim() : null,
    head: head.code === 0 ? head.out.trim() : null,
    dirty: status.code === 0 && status.out.trim() !== '',
  };
}

/** Development: a made-up history, newest first; the installed build is somewhere in it. */
const FAKE_LOG: LitheCommit[] = [
  ['f00dcafe1234', 'IrisAI: unload models when the window closes', '2026-12-02T09:10:00Z'],
  ['b16b00b5abcd', 'Settings: Updates for LitheOS itself', '2026-12-01T18:30:00Z'],
  ['0ddba11c0de1', 'Fix the dock icon bounce on slow machines', '2026-12-01T11:05:00Z'],
  [FAKE_COMMIT, 'Iris: CPU / GPU switch beside the model picker', '2026-11-30T20:00:00Z'],
  ['9a8b7c6d5e4f', 'Installer: keep the live medium out of sources.list', '2026-11-28T15:45:00Z'],
  ['5f4e3d2c1b0a', 'Security levels: USBGuard starts with an empty list', '2026-11-25T08:20:00Z'],
].map(([short, subject, date]) => ({ hash: `${short}${'0'.repeat(28)}`, short: short!.slice(0, 7), subject: subject!, date: date! }));
let fakeInstalled = FAKE_COMMIT;
const fakeIndex = (): number => FAKE_LOG.findIndex((c) => sameCommit(c.hash, fakeInstalled));

async function refresh(): Promise<void> {
  const repo = await readRepo();
  patch({ installed: readInstalled(), tools: tools(), repo, history: useFakes ? FAKE_LOG : repo.exists ? await readHistory(repo.path) : [] });
}

// ------------------------------------------------------------------ checking

async function check(): Promise<AdminResult> {
  if (state.get().check.busy || state.get().job.busy) return { ok: false, error: 'failed', message: t('settings.lu.busy') };
  patchCheck({ busy: true, error: null });
  const done = (error: string | null, extra: Partial<LitheUpdateState['check']> = {}): AdminResult => {
    patchCheck({ busy: false, at: Date.now(), error, ...extra });
    return error ? { ok: false, error: 'failed', message: error } : { ok: true };
  };
  try {
    await refresh();
    if (useFakes) {
      await new Promise((r) => setTimeout(r, 900));
      const newer = Math.max(0, fakeIndex());
      return done(null, { behind: newer, incoming: FAKE_LOG.slice(0, newer).map((c) => ({ hash: c.short, subject: c.subject })), remoteHead: FAKE_LOG[0]!.hash.slice(0, 12) });
    }
    if (!tools().git) return done(t('settings.lu.err.noGit'));
    const { repo, installed } = state.get();
    if (!repo.exists) return done(t('settings.lu.err.noRepo', { path: repo.path }));
    const fetched = await git(repo.path, ['fetch', '--prune', 'origin'], { timeoutMs: 120_000 });
    if (fetched.code !== 0) return done(tail(fetched.out) || t('settings.lu.err.fetch'));
    // newer than what RUNS (the installed build), not than what happens to be checked out
    const news = await incomingSince(repo.path, installed.commit);
    if (!news.ok) return done(t('settings.lu.err.noUpstream'));
    patch({ history: await readHistory(repo.path) });
    return done(null, { behind: news.behind, incoming: news.incoming, remoteHead: news.remoteHead });
  } catch (e) {
    return done((e as Error).message);
  }
}

// ------------------------------------------------------------------ installing

/** Vite needs Node 20.19+ (or 22.12+). */
const nodeOk = (v: string): boolean => {
  const m = /^v(\d+)\.(\d+)/.exec(v.trim());
  if (!m) return false;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19);
};

const PACKAGE_OF = { git: 'git', node: 'nodejs', npm: 'npm' } as const;

/**
 * Installs the newest version (`target` null) or one commit of the history. The newest only when
 * the remote really is ahead of what is installed; a commit only when it isn't the one running.
 * The page disables its buttons by the same rules, but this is what holds.
 */
async function install(requested?: unknown): Promise<AdminResult> {
  const refuse = (message: string): AdminResult => ({ ok: false, error: 'failed', message });
  if (state.get().job.busy || state.get().check.busy) return refuse(t('settings.lu.busy'));
  const target = typeof requested === 'string' && requested !== '' ? requested.toLowerCase() : null;
  {
    const { installed, check: c, repo } = state.get();
    const refused = installRefusal({ target, installed: installed.commit, repoExists: repo.exists, checked: c.at !== null && !c.error, behind: c.behind });
    if (refused) return refuse(t(`settings.lu.err.${refused}`));
  }
  let log: string[] = [];
  let flushTimer: NodeJS.Timeout | null = null;
  const flush = () => {
    flushTimer = null;
    patchJob({ log });
  };
  // at most ten updates a second: a build prints a lot
  const say = (line: string) => {
    log = [...log, line.slice(0, 400)].slice(-MAX_LOG);
    flushTimer ??= setTimeout(flush, 100);
  };
  const phase = (p: LitheUpdatePhase) => patchJob({ phase: p, log });
  patchJob({ busy: true, phase: 'tools', log: [], error: null, needsHelper: false, target });
  const fail = (message: string, needsHelper = false): AdminResult => {
    if (flushTimer) clearTimeout(flushTimer);
    patchJob({ busy: false, phase: 'failed', log, error: message, needsHelper });
    return { ok: false, error: 'failed', message };
  };
  const cancelled = (): AdminResult => {
    if (flushTimer) clearTimeout(flushTimer);
    patchJob({ busy: false, phase: 'idle', log, error: null });
    return { ok: false, error: 'cancelled' };
  };

  try {
    if (useFakes) return await fakeInstall(target, say, phase, fail, cancelled);

    // 1. what building needs (the only step that may ask for the password before the last one)
    const missing = (Object.keys(PACKAGE_OF) as (keyof typeof PACKAGE_OF)[]).filter((k) => !tools()[k]);
    if (missing.length) {
      say(`apt: ${missing.map((k) => PACKAGE_OF[k]).join(' ')}`);
      const r = await adminHelper(['apt-install', ...missing.map((k) => PACKAGE_OF[k])], 'admin.reason.litheupdate', { onLine: say, timeoutMs: 20 * 60_000 });
      if (!r.ok) return r.error === 'cancelled' ? cancelled() : fail(r.message || t('settings.lu.err.tools'));
      if (!tools().git || !tools().node || !tools().npm) return fail(t('settings.lu.err.tools'));
    }

    // 2. the checkout: clone it if it isn't there, point it at the chosen remote, pull
    phase('pull');
    const cfg = getSettings().litheUpdate;
    const dir = repoPath();
    if (!existsSync(path.join(dir, '.git'))) {
      if (!cfg.remote) return fail(t('settings.lu.err.noRepo', { path: dir }));
      say(`git clone ${cfg.remote}`);
      const c = await git(HOME, ['clone', '--', cfg.remote, dir], { onLine: say, timeoutMs: 20 * 60_000 });
      if (c.code !== 0) return fail(tail(c.out));
    } else if (cfg.remote) {
      const now = await git(dir, ['remote', 'get-url', 'origin']);
      if (now.code !== 0) await git(dir, ['remote', 'add', 'origin', cfg.remote]);
      else if (now.out.trim() !== cfg.remote) await git(dir, ['remote', 'set-url', 'origin', cfg.remote]);
    }
    say('git fetch');
    const moved = await moveTo(dir, target, state.get().installed.commit, say);
    if (!moved.ok) return fail(moved.message || t(`settings.lu.err.${moved.error === 'checkout' || moved.error === 'fetch' ? 'fetch' : moved.error}` as TranslationKey));
    const commit = moved.commit;

    // 3. the build, as the user
    const version = await exec('node', ['--version']);
    if (!nodeOk(version.out)) return fail(t('settings.lu.err.node', { version: version.out.trim() || '?' }));
    const buildEnv = { ELECTRON_SKIP_BINARY_DOWNLOAD: '1', npm_config_update_notifier: 'false' };
    const modules = path.join(dir, 'node_modules');
    const stamp = path.join(modules, '.package-lock.json');
    const lock = path.join(dir, 'package-lock.json');
    if (!existsSync(stamp) || (existsSync(lock) && statSync(lock).mtimeMs > statSync(stamp).mtimeMs)) {
      phase('install');
      say('npm install');
      const n = await exec('npm', ['install', '--no-audit', '--no-fund'], { cwd: dir, env: buildEnv, onLine: say, timeoutMs: 30 * 60_000 });
      if (n.code !== 0) return fail(tail(n.out));
    }
    phase('build');
    say('npm run build');
    const b = await exec('npm', ['run', 'build'], { cwd: dir, env: buildEnv, onLine: say, timeoutMs: 30 * 60_000 });
    if (b.code !== 0) return fail(tail(b.out));

    // 4. onto the system: root, through lithe-admin's one fixed verb
    phase('deploy');
    say('lithe-admin update-deploy');
    const d = await adminHelper(['update-deploy', dir, commit], 'admin.reason.litheupdate', { onLine: say, timeoutMs: 10 * 60_000 });
    if (!d.ok) {
      if (d.error === 'cancelled') return cancelled();
      // an install older than this feature has a lithe-admin that doesn't know the verb
      return /unknown action: update-deploy/.test(d.message ?? '') ? fail(t('settings.lu.err.oldHelper'), true) : fail(d.message || t('settings.lu.err.deploy'));
    }
    return finish(say);
  } catch (e) {
    return fail((e as Error).message);
  } finally {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flush();
    }
  }

  async function finish(say: (l: string) => void): Promise<AdminResult> {
    say(t('settings.lu.installed'));
    patchJob({ busy: false, phase: 'done', log, error: null });
    await refresh();
    // what is newer than the version now running (after a roll back, the commits it left behind)
    await check();
    // the new code runs after a restart; it asks first when windows are open
    setTimeout(() => void restartShell(), 1500);
    return { ok: true };
  }
}

/** Development: the same steps acted out, with the real password dialog for the last one. */
async function fakeInstall(
  target: string | null,
  say: (l: string) => void,
  phase: (p: LitheUpdatePhase) => void,
  fail: (m: string) => AdminResult,
  cancelled: () => AdminResult
): Promise<AdminResult> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const to = target ? (FAKE_LOG.find((c) => sameCommit(c.hash, target)) ?? null) : FAKE_LOG[0]!;
  if (!to) return fail(t('settings.lu.err.commit'));
  for (const [p, lines] of [
    ['pull', ['git fetch', `git checkout -B main ${to.short}`, `Switched to and reset branch 'main'`, ' 12 files changed']],
    ['install', ['npm install', 'up to date, audited 412 packages']],
    ['build', ['npm run build', 'vite v8 building for production…', '✓ 187 modules transformed.', '✓ built in 4.2s', 'built system code']],
  ] as const) {
    phase(p);
    for (const l of lines) {
      say(l);
      await wait(350);
    }
  }
  phase('deploy');
  say('lithe-admin update-deploy');
  const r = await adminHelper(['update-deploy', repoPath(), to.hash.slice(0, 12)], 'admin.reason.litheupdate', { onLine: say, fakeOutput: `Copying the build…\nSwitching to the new version…\nDone: LitheOS 0.5.0 (${to.hash.slice(0, 12)})` });
  if (!r.ok) return r.error === 'cancelled' ? cancelled() : fail(r.message || t('settings.lu.err.deploy'));
  say(t('settings.lu.installed'));
  fakeInstalled = to.hash.slice(0, 12);
  patchJob({ busy: false, phase: 'done', error: null });
  await refresh();
  const newer = Math.max(0, fakeIndex());
  patchCheck({ behind: newer, incoming: FAKE_LOG.slice(0, newer).map((c) => ({ hash: c.short, subject: c.subject })), at: Date.now(), error: null });
  return { ok: true };
}

// ------------------------------------------------------------------ the checkout's address

async function setRepo(p: unknown): Promise<AdminResult> {
  const v = (p && typeof p === 'object' ? p : {}) as { path?: unknown; remote?: unknown };
  const next: { repo?: string; remote?: string } = {};
  if (v.path !== undefined) {
    if (typeof v.path !== 'string' || (v.path !== '' && (!path.isAbsolute(v.path) || v.path.includes('\0') || v.path.length > 4000))) return { ok: false, error: 'failed', message: t('settings.lu.err.path') };
    next.repo = v.path;
  }
  if (v.remote !== undefined) {
    if (typeof v.remote !== 'string' || (v.remote.trim() !== '' && !validRemote(v.remote.trim()))) return { ok: false, error: 'failed', message: t('settings.lu.err.remote') };
    next.remote = v.remote.trim();
  }
  if (state.get().job.busy) return { ok: false, error: 'failed', message: t('settings.lu.busy') };
  updateSettings({ litheUpdate: next });
  // (the settings change refreshes the state; an existing checkout gets the new address at the next pull)
  return { ok: true };
}

export function startLitheUpdate(): void {
  handle('litheupdate:refresh', () => refresh());
  handle('litheupdate:check', () => check());
  handle('litheupdate:install', (_e, commit) => install(commit));
  handle('litheupdate:set-repo', (_e, p) => setRepo(p));
  on('litheupdate:restart', () => void restartShell());
  onSettingsChange((s, prev) => {
    if (JSON.stringify(s.litheUpdate) !== JSON.stringify(prev.litheUpdate)) void refresh();
  });
  void refresh();
}
