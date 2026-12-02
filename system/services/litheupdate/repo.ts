import { spawn } from 'node:child_process';
import type { LitheCommit } from '../../../shared/ipc';
import { childEnv, HOME } from '../../env';

/**
 * The git side of LitheOS updates, without Electron: scripts/test-update.sh drives it against a
 * real repository. Nothing here touches the system: it reads and moves a checkout in the user's
 * own folder.
 */

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  onLine?: (line: string) => void;
}

/** Runs a program, each line of its output as it comes (both streams); the last of it is kept. */
export function exec(cmd: string, args: string[], o: ExecOptions = {}): Promise<{ code: number | null; out: string }> {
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

export const git = (cwd: string, args: string[], o: ExecOptions = {}) => exec('git', ['-c', 'protocol.ext.allow=never', ...args], { ...o, cwd });
export const tail = (out: string): string => out.trim().split('\n').slice(-4).join('\n');

// ------------------------------------------------------------------ names

/** A branch name git would accept as one word: never an option. */
export const BRANCH = /^[\w.][\w./-]{0,99}$/;
export const COMMIT = /^[0-9a-f]{7,40}$/;
const HISTORY_SIZE = 40;

/** Whether `a` (any length of a commit id) names the same commit as `b`. */
export const sameCommit = (a: string | null, b: string | null): boolean => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/** The branch updates follow: the one checked out, else the remote's default, else main. */
export async function branchOf(dir: string): Promise<string> {
  const cur = await git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']);
  if (cur.code === 0 && BRANCH.test(cur.out.trim())) return cur.out.trim();
  const head = await git(dir, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
  const b = head.code === 0 ? head.out.trim().replace(/^origin\//, '') : '';
  return BRANCH.test(b) ? b : 'main';
}

/** The recent commits of origin/<branch> (what was fetched last), else of what is checked out; newest first. */
export async function readHistory(dir: string): Promise<LitheCommit[]> {
  const branch = await branchOf(dir);
  const format = ['log', '-n', String(HISTORY_SIZE), '--format=%H%x09%h%x09%cI%x09%s'];
  let r = await git(dir, [...format, `origin/${branch}`, '--']);
  if (r.code !== 0) r = await git(dir, [...format, 'HEAD', '--']);
  if (r.code !== 0) return [];
  return r.out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [hash = '', short = '', date = '', ...subject] = l.split('\t');
      return { hash, short, date, subject: subject.join('\t') };
    });
}

// ------------------------------------------------------------------ what the remote has

export type Incoming = { ok: true; remoteHead: string; behind: number; incoming: { hash: string; subject: string }[] } | { ok: false; error: 'noUpstream' };

/** What origin/<branch> has beyond the installed build (not beyond what happens to be checked out). Call after a fetch. */
export async function incomingSince(dir: string, installed: string | null): Promise<Incoming> {
  const branch = await branchOf(dir);
  const remote = `origin/${branch}`;
  const tip = await git(dir, ['rev-parse', '--verify', '-q', '--short=12', `${remote}^{commit}`]);
  if (tip.code !== 0) return { ok: false, error: 'noUpstream' };
  const known = !!installed && COMMIT.test(installed) && (await git(dir, ['cat-file', '-e', `${installed}^{commit}`])).code === 0;
  const base = known ? (installed as string) : 'HEAD';
  const [count, log] = await Promise.all([
    git(dir, ['rev-list', '--count', `${base}..${remote}`]),
    git(dir, ['log', '-n', '30', '--format=%h%x09%s', `${base}..${remote}`, '--']),
  ]);
  const incoming = log.out
    .split('\n')
    .filter(Boolean)
    .map((l) => ({ hash: l.split('\t')[0] ?? '', subject: l.split('\t').slice(1).join('\t') }));
  return { ok: true, remoteHead: tip.out.trim(), behind: Number(count.out.trim()) || 0, incoming };
}

// ------------------------------------------------------------------ the rules for installing

export type Refusal = 'commit' | 'sameVersion' | 'upToDate';

/**
 * Whether an install may start. The newest version only when the remote is ahead of what is
 * installed (as the last check found); a commit of the history only when it is not the one
 * running. No checkout yet: installing downloads it, so it may start.
 */
export function installRefusal(o: { target: string | null; installed: string | null; repoExists: boolean; checked: boolean; behind: number }): Refusal | null {
  if (o.target !== null) {
    if (!COMMIT.test(o.target)) return 'commit';
    return sameCommit(o.installed, o.target) ? 'sameVersion' : null;
  }
  if (!o.repoExists) return null;
  return o.checked && o.behind > 0 ? null : 'upToDate';
}

export type Moved =
  | { ok: true; branch: string; commit: string }
  | { ok: false; error: 'fetch' | 'noUpstream' | 'diverged' | 'commit' | 'upToDate' | 'checkout'; message: string };

/**
 * Fetches and puts the checkout on the newest commit of origin/<branch> (`target` null) or on one
 * commit of its history. The branch is always moved with `checkout -B <branch> <commit>`, never a
 * detached HEAD: after a roll back, the next update puts the branch forward again, so nothing
 * ever fails to fast-forward. Refused when what is checked out is not in the remote's history
 * (the user's own commits would be left behind), or the commit is not in it.
 */
export async function moveTo(dir: string, target: string | null, installed: string | null, onLine?: (l: string) => void): Promise<Moved> {
  const fetched = await git(dir, ['fetch', '--prune', 'origin'], { onLine, timeoutMs: 20 * 60_000 });
  if (fetched.code !== 0) return { ok: false, error: 'fetch', message: tail(fetched.out) };
  const branch = await branchOf(dir);
  const remote = `origin/${branch}`;
  const tip = await git(dir, ['rev-parse', '--verify', '-q', `${remote}^{commit}`]);
  if (tip.code !== 0) return { ok: false, error: 'noUpstream', message: '' };
  if ((await git(dir, ['merge-base', '--is-ancestor', 'HEAD', remote])).code !== 0) return { ok: false, error: 'diverged', message: '' };
  let destination = tip.out.trim();
  if (target !== null) {
    const full = await git(dir, ['rev-parse', '--verify', '-q', `${target}^{commit}`]);
    if (full.code !== 0 || (await git(dir, ['merge-base', '--is-ancestor', full.out.trim(), remote])).code !== 0) return { ok: false, error: 'commit', message: '' };
    destination = full.out.trim();
  } else if (sameCommit(installed, destination)) {
    // after a fresh fetch: the newest is the one running
    return { ok: false, error: 'upToDate', message: '' };
  }
  onLine?.(`git checkout -B ${branch} ${destination.slice(0, 12)}`);
  const moved = await git(dir, ['checkout', '-B', branch, destination], { onLine, timeoutMs: 20 * 60_000 });
  if (moved.code !== 0) return { ok: false, error: 'checkout', message: tail(moved.out) };
  const head = await git(dir, ['rev-parse', '--short=12', 'HEAD']);
  return { ok: true, branch, commit: /^[0-9a-f]{7,40}$/.test(head.out.trim()) ? head.out.trim() : 'unknown' };
}
