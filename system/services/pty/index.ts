import type { WebContents } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import os from 'node:os';
import { StringDecoder } from 'node:string_decoder';
import { childEnv, findExecutable, HOME, run } from '../../env';
import { handle, isNum, isStr, on } from '../../hub';
import { translate } from '../../../shared/i18n';
import { getSettings } from '../settings';

/**
 * Terminal sessions without native modules: util-linux `script` gives the shell a real
 * pseudo-terminal (so sudo, apt, nano and htop work) and passes bytes through its stdin and
 * stdout. The size is set with `stty` on that terminal; the kernel then sends SIGWINCH to the
 * programs in it, as with any terminal.
 */

interface Session {
  proc: ChildProcessWithoutNullStreams;
  owner: WebContents;
  decoder: StringDecoder;
  pts: string | null;
  /** The end of what it printed, and when it was last typed in (IrisAI's @terminal). */
  tail: string;
  used: number;
}

const TAIL = 48 * 1024;

const sessions = new Map<number, Session>();

/** The raw end of the output of the terminal tab used last, or null with no terminal open. */
export function recentTerminalOutput(): string | null {
  const used = [...sessions.values()].filter((s) => s.tail).sort((a, b) => b.used - a.used)[0];
  return used?.tail ?? null;
}
let nextId = 1;

/** A program for a Terminal window's first tab instead of a shell (Terminal=true apps). */
const pendingRuns = new Map<number, { argv: string[]; cwd: string }>();

/** The next terminal session of this page runs `argv` (in `cwd`) instead of the user's shell. */
export function runInNextSession(owner: WebContents, argv: string[], cwd: string): void {
  pendingRuns.set(owner.id, { argv, cwd });
  owner.once('destroyed', () => pendingRuns.delete(owner.id));
}

/** Quotes a word for sh: it's -> 'it'\''s' */
const shQuote = (w: string) => `'${w.replace(/'/g, "'\\''")}'`;

function userShell(): string {
  const sh = os.userInfo().shell ?? process.env.SHELL ?? '/bin/bash';
  return /^[\w/.+-]+$/.test(sh) && findExecutable(sh) ? sh : '/bin/bash';
}

const dims = (n: number, max: number) => Math.max(2, Math.min(max, Math.round(n)));

/** The pts of the shell `script` started (its child's stdin), e.g. /dev/pts/3. */
function findPts(scriptPid: number): string | null {
  try {
    const children = readFileSync(`/proc/${scriptPid}/task/${scriptPid}/children`, 'utf8').trim().split(/\s+/);
    for (const c of children) {
      const target = readlinkSync(`/proc/${c}/fd/0`);
      if (target.startsWith('/dev/pts/')) return target;
    }
  } catch {
    // not started yet, or gone
  }
  return null;
}

function create(owner: WebContents, cols: number, rows: number): number {
  if (!findExecutable('script')) return -1;
  const id = nextId++;
  const c = dims(cols, 1000);
  const r = dims(rows, 500);
  const shell = userShell();
  const run = pendingRuns.get(owner.id);
  pendingRuns.delete(owner.id);
  // A program that fails (not found, crashed) leaves its tab open with a note, instead of the
  // window vanishing at once; one that ends normally closes it, like the shell's `exit`.
  const failed = shQuote(translate(getSettings().language, 'terminal.runFailed'));
  const program = run
    ? `${run.argv.map(shQuote).join(' ')}; s=$?; [ $s -eq 0 ] || { printf '\\n\\033[2m%s (%s)\\033[0m ' ${failed} "$s"; read -r _; }`
    : `exec ${shell}`;
  const proc = spawn('script', ['-qf', '-E', 'auto', '-c', `stty rows ${r} cols ${c} 2>/dev/null; ${program}`, '/dev/null'], {
    cwd: run?.cwd ?? HOME,
    env: { ...childEnv(), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'LitheOS', SHELL: shell },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const s: Session = { proc, owner, decoder: new StringDecoder('utf8'), pts: null, tail: '', used: Date.now() };
  sessions.set(id, s);
  const send = (data: string) => {
    if (data) s.tail = (s.tail + data).slice(-TAIL);
    if (data && !owner.isDestroyed()) owner.send('lithe:pty:data', id, data);
  };
  proc.stdout.on('data', (d: Buffer) => send(s.decoder.write(d)));
  proc.stderr.on('data', (d: Buffer) => send(s.decoder.write(d)));
  proc.on('error', () => undefined);
  proc.on('close', () => {
    sessions.delete(id);
    if (!owner.isDestroyed()) owner.send('lithe:pty:exit', id);
  });
  proc.stdin.on('error', () => undefined);
  return id;
}

async function resize(s: Session, cols: number, rows: number): Promise<void> {
  if (!s.proc.pid) return;
  s.pts ??= findPts(s.proc.pid);
  if (!s.pts) return;
  await run('stty', ['-F', s.pts, 'rows', String(dims(rows, 500)), 'cols', String(dims(cols, 1000))], 2000);
}

/**
 * Closing a tab or window hangs up its shell, like closing any terminal: SIGHUP to the shell's
 * process group (the shell and the program running in it). `script` then ends at once; it
 * ignores SIGHUP itself and takes ~2 s on SIGTERM because interactive bash ignores SIGTERM.
 */
function hangUp(s: Session): void {
  const pid = s.proc.pid;
  try {
    const shell = pid ? Number(readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/)[0]) : 0;
    if (shell > 0) {
      process.kill(-shell, 'SIGHUP'); // the shell leads its own session and process group
      return;
    }
  } catch {
    // already gone, or no /proc
  }
  s.proc.kill('SIGTERM');
}

const owned = (wc: WebContents, id: unknown) => {
  const s = isNum(id) ? sessions.get(id) : undefined;
  return s && s.owner === wc ? s : null;
};

export function startPty(): void {
  handle('pty:create', (e, cols, rows) => {
    if (!isNum(cols) || !isNum(rows)) return -1;
    const wc = e.sender;
    if (![...sessions.values()].some((s) => s.owner === wc)) {
      // the window closes: end its shells (closing the terminal hangs them up, as usual)
      wc.once('destroyed', () => {
        for (const [, s] of sessions) if (s.owner === wc) hangUp(s);
      });
    }
    return create(wc, cols, rows);
  });
  on('pty:write', (e, id, data) => {
    const s = owned(e.sender, id);
    if (s && isStr(data, 1_000_000)) {
      s.used = Date.now();
      s.proc.stdin.write(data);
    }
  });
  on('pty:resize', (e, id, cols, rows) => {
    const s = owned(e.sender, id);
    if (s && isNum(cols) && isNum(rows)) void resize(s, cols, rows);
  });
  on('pty:kill', (e, id) => {
    const s = owned(e.sender, id);
    if (s) hangUp(s);
  });
}
