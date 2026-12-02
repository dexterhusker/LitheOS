import { app } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { translate, type TranslationKey } from '../../../shared/i18n';
import type { AdminResult, LitheUpdatePhase, LitheUpdateState } from '../../../shared/ipc';
import { validRemote } from '../../../shared/settingsSchema';
import { childEnv, findExecutable, HOME, useFakes } from '../../env';
import { handle, on, topic } from '../../hub';
import { adminHelper } from '../admin';
import { getSettings, onSettingsChange, updateSettings } from '../settings';
import { restartShell } from '../system';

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
  check: { busy: false, at: null, behind: 0, incoming: [], error: null },
  job: { busy: false, phase: 'idle', log: [], error: null, needsHelper: false },
});
const state = topic<LitheUpdateState>('litheupdate', empty());
const patch = (p: Partial<LitheUpdateState>): void => state.set({ ...state.get(), ...p });
const patchJob = (p: Partial<LitheUpdateState['job']>): void => patch({ job: { ...state.get().job, ...p } });
const patchCheck = (p: Partial<LitheUpdateState['check']>): void => patch({ check: { ...state.get().check, ...p } });

const t = (key: string, vars?: Record<string, string | number>) => translate(getSettings().language, key as TranslationKey, vars);

// ------------------------------------------------------------------ running programs

interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  onLine?: (line: string) => void;
}

/** Runs a program, each line of its output as it comes (both streams); the last of it is kept. */
function exec(cmd: string, args: string[], o: ExecOptions = {}): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(cmd, args, {
        cwd: o.cwd ?? HOME,
        // git must never wait for a password or a question nobody can answer
        env: { ...childEnv(), LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', ...o.env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      resolve({ code: null, out: (e as Error).message });
      return;
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), o.timeoutMs ?? 60_000);
    const lines = () => {
      let rest = '';
      return (d: Buffer) => {
        const text = d.toString();
        out = (out + text).slice(-6000);
        // progress bars rewrite one line with \r
        rest += text;
        const parts = rest.split(/\r?\n|\r/);
        rest = parts.pop() ?? '';
        for (const l of parts) if (l.trim()) o.onLine?.(l);
      };
    };
    child.stdout.on('data', lines());
    child.stderr.on('data', lines());
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: null, out: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

const git = (cwd: string, args: string[], o: ExecOptions = {}) => exec('git', ['-c', 'protocol.ext.allow=never', ...args], { ...o, cwd });
const tail = (out: string): string => out.trim().split('\n').slice(-4).join('\n');

// ------------------------------------------------------------------ what is there

const repoPath = (): string => getSettings().litheUpdate.repo || DEFAULT_REPO;

function readInstalled(): LitheUpdateState['installed'] {
  if (useFakes) return { version: '0.5.0', commit: FAKE_COMMIT, date: '2026-12-01T10:00:00Z' };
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

async function refresh(): Promise<void> {
  patch({ installed: readInstalled(), tools: tools(), repo: await readRepo() });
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
      return done(null, {
        behind: 3,
        incoming: [
          { hash: 'f00dcafe1234', subject: 'IrisAI: unload models when the window closes' },
          { hash: 'b16b00b5abcd', subject: 'Settings: Updates for LitheOS itself' },
          { hash: '0ddba11c0de1', subject: 'Fix the dock icon bounce on slow machines' },
        ],
      });
    }
    if (!tools().git) return done(t('settings.lu.err.noGit'));
    const { repo } = state.get();
    if (!repo.exists) return done(t('settings.lu.err.noRepo', { path: repo.path }));
    const fetched = await git(repo.path, ['fetch', '--prune', 'origin'], { timeoutMs: 120_000 });
    if (fetched.code !== 0) return done(tail(fetched.out) || t('settings.lu.err.fetch'));
    const up = await git(repo.path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    if (up.code !== 0) return done(t('settings.lu.err.noUpstream'));
    const [count, log] = await Promise.all([
      git(repo.path, ['rev-list', '--count', 'HEAD..@{u}']),
      git(repo.path, ['log', '-n', '30', '--format=%h%x09%s', 'HEAD..@{u}']),
    ]);
    const incoming = log.out
      .split('\n')
      .filter(Boolean)
      .map((l) => ({ hash: l.split('\t')[0] ?? '', subject: l.split('\t').slice(1).join('\t') }));
    return done(null, { behind: Number(count.out.trim()) || 0, incoming });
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

async function install(): Promise<AdminResult> {
  if (state.get().job.busy || state.get().check.busy) return { ok: false, error: 'failed', message: t('settings.lu.busy') };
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
  patchJob({ busy: true, phase: 'tools', log: [], error: null, needsHelper: false });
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
    if (useFakes) return await fakeInstall(say, phase, fail, cancelled);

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
    say('git pull --ff-only');
    const pulled = await git(dir, ['pull', '--ff-only'], { onLine: say, timeoutMs: 20 * 60_000 });
    if (pulled.code !== 0) return fail(/not possible to fast-forward|diverge/i.test(pulled.out) ? t('settings.lu.err.diverged') : tail(pulled.out));
    const head = await git(dir, ['rev-parse', '--short=12', 'HEAD']);
    const commit = /^[0-9a-f]{7,40}$/.test(head.out.trim()) ? head.out.trim() : 'unknown';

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
    patchCheck({ behind: 0, incoming: [] });
    // the new code runs after a restart; it asks first when windows are open
    setTimeout(() => void restartShell(), 1500);
    return { ok: true };
  }
}

/** Development: the same steps acted out, with the real password dialog for the last one. */
async function fakeInstall(
  say: (l: string) => void,
  phase: (p: LitheUpdatePhase) => void,
  fail: (m: string) => AdminResult,
  cancelled: () => AdminResult
): Promise<AdminResult> {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (const [p, lines] of [
    ['pull', ['git pull --ff-only', 'Updating a1b2c3d..f00dcaf', 'Fast-forward', ' apps/iris/ModelPicker.tsx | 24 ++++', ' 12 files changed']],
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
  const r = await adminHelper(['update-deploy', repoPath(), 'f00dcafe1234'], 'admin.reason.litheupdate', { onLine: say, fakeOutput: 'Copying the build…\nSwitching to the new version…\nDone: LitheOS 0.5.0 (f00dcafe1234)' });
  if (!r.ok) return r.error === 'cancelled' ? cancelled() : fail(r.message || t('settings.lu.err.deploy'));
  say(t('settings.lu.installed'));
  patchJob({ busy: false, phase: 'done', error: null });
  patchCheck({ behind: 0, incoming: [] });
  patch({ installed: { version: '0.5.0', commit: 'f00dcafe1234', date: new Date().toISOString() } });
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
  handle('litheupdate:install', () => install());
  handle('litheupdate:set-repo', (_e, p) => setRepo(p));
  on('litheupdate:restart', () => void restartShell());
  onSettingsChange((s, prev) => {
    if (JSON.stringify(s.litheUpdate) !== JSON.stringify(prev.litheUpdate)) void refresh();
  });
  void refresh();
}
