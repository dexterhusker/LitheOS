import { execFile, spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Paths, the fake-services switch, and how LitheOS starts other programs. */

export const HOME = os.homedir();
export const CONFIG_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'lithe');
export const DATA_HOME = process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share');

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Fake hardware services (network, audio, bluetooth, power): always on Windows, and in Linux
 * development when LITHE_FAKE=1 (dev-x11.sh sets it). Real ones otherwise.
 */
export const useFakes = process.platform !== 'linux' || process.env.LITHE_FAKE === '1';

/**
 * A PATH with the administrator folders too. Debian leaves them out for ordinary users, yet
 * menus name programs there (GParted is /usr/sbin/gparted). At the end, so they never hide a
 * user's program.
 */
export function withSbin(current: string | undefined): string {
  const dirs = (current || '/usr/local/bin:/usr/bin:/bin').split(':').filter(Boolean);
  for (const d of ['/usr/local/sbin', '/usr/sbin', '/sbin']) if (!dirs.includes(d)) dirs.push(d);
  return dirs.join(':');
}
if (process.platform === 'linux') process.env.PATH = withSbin(process.env.PATH);

/** gtk3-nocsd: GTK 3 apps leave their title bar to the window manager (openbox, LitheOS's look). */
const NOCSD = ['/usr/lib/x86_64-linux-gnu/libgtk3-nocsd.so.0', '/usr/lib/aarch64-linux-gnu/libgtk3-nocsd.so.0'];

/**
 * What makes other apps leave their title bar to LitheOS. Only for programs LitheOS starts,
 * never for LitheOS itself (whose windows draw their own header).
 *  - MOZ_GTK_TITLEBAR_DECORATION=none (Firefox, Thunderbird): "this system has no
 *    client-side title bars". The name reads backwards, but it is the only switch that also
 *    beats a setting saved in the user's profile; their pref alone doesn't.
 *  - gtk3-nocsd, when installed, and GTK_CSD=0. GTK 3 only: GTK 4 and libadwaita ignore both.
 */
export function frameEnv(env: NodeJS.ProcessEnv, nocsd = [process.env.LITHE_NOCSD_LIB ?? '', ...NOCSD].find((p) => p && existsSync(p))): NodeJS.ProcessEnv {
  env.MOZ_GTK_TITLEBAR_DECORATION = 'none';
  if (nocsd) {
    env.GTK_CSD = '0';
    const preload = (env.LD_PRELOAD ?? '').split(/[: ]+/).filter(Boolean);
    if (!preload.includes(nocsd)) env.LD_PRELOAD = [...preload, nocsd].join(':');
  }
  return env;
}

/**
 * Electron rewrites XDG_CURRENT_DESKTOP (to "Unity", for tray icons) and keeps the original
 * in ORIGINAL_XDG_CURRENT_DESKTOP. Apps we start must see the real value.
 */
export const currentDesktop = (): string =>
  process.env.ORIGINAL_XDG_CURRENT_DESKTOP ?? process.env.XDG_CURRENT_DESKTOP ?? 'LitheOS';

/** The environment for programs LitheOS starts: ours, minus Electron/LitheOS internals. */
export function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('ELECTRON_') || k.startsWith('LITHE_') || k === 'ORIGINAL_XDG_CURRENT_DESKTOP') continue;
    if (k === 'CHROME_DESKTOP' || k === 'GDK_BACKEND' || k === 'NO_AT_BRIDGE') continue;
    env[k] = v;
  }
  env.XDG_CURRENT_DESKTOP = currentDesktop();
  if (process.platform === 'linux') frameEnv(env);
  for (const [k, v] of extraEnv) {
    if (v === null) delete env[k];
    else env[k] = v;
  }
  return env;
}

/** Variables Settings adds to (or removes from) apps LitheOS starts: cursor, proxy, MangoHud. */
const extraEnv = new Map<string, string | null>();

/** Sets (or with null, removes) a variable for apps started from now on. */
export function setChildEnv(key: string, value: string | null | undefined): void {
  if (value === undefined) extraEnv.delete(key);
  else extraEnv.set(key, value);
}

/**
 * Starts a program fully detached (its own session, like setsid): it keeps running when
 * LitheOS restarts. Resolves false if it could not be started at all.
 */
export function spawnDetached(argv: string[], cwd = HOME): Promise<boolean> {
  const [cmd, ...args] = argv;
  if (!cmd) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { cwd, env: childEnv(), detached: true, stdio: 'ignore' });
      child.once('error', (err) => {
        console.error(`[launch] ${cmd}: ${err.message}`);
        resolve(false);
      });
      child.once('spawn', () => {
        child.unref();
        resolve(true);
      });
    } catch (err) {
      console.error(`[launch] ${cmd}:`, err);
      resolve(false);
    }
  });
}

/** Runs a command and returns its output (null if it failed). */
export function run(cmd: string, args: string[], timeout = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, env: childEnv(), maxBuffer: 4 * 1024 * 1024 }, (err, stdout) =>
      resolve(err ? null : stdout.toString())
    );
  });
}

export interface RunResult {
  /** Exit code (null: could not start, timed out or killed). */
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a command with `input` on its stdin (passwords go this way, never as arguments). */
export function runWithInput(
  cmd: string,
  args: string[],
  input: string,
  opts: { timeout?: number; env?: NodeJS.ProcessEnv } = {}
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let child;
    try {
      child = spawn(cmd, args, { env: opts.env ?? childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      resolve({ code: null, stdout, stderr });
      return;
    }
    const timer = setTimeout(() => child.kill('SIGTERM'), opts.timeout ?? 10_000);
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.on('error', () => undefined); // the program may exit without reading
    child.stdin.end(input);
  });
}

/**
 * Like runWithInput, but hands every output line (stdout and stderr) to `onLine` as it comes
 * (long jobs that report progress: the installer).
 */
export function runStreaming(
  cmd: string,
  args: string[],
  input: string,
  onLine: (line: string) => void,
  opts: { env?: NodeJS.ProcessEnv } = {}
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stderr = '';
    let child;
    try {
      child = spawn(cmd, args, { env: opts.env ?? childEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      resolve({ code: null, stdout: '', stderr });
      return;
    }
    const lines = (keep: (s: string) => void) => {
      let rest = '';
      return (d: Buffer) => {
        rest += d.toString();
        const parts = rest.split('\n');
        rest = parts.pop() ?? '';
        for (const l of parts) keep(l);
      };
    };
    child.stdout.on('data', lines(onLine));
    child.stderr.on('data', lines((l) => {
      stderr += `${l}\n`;
      onLine(l);
    }));
    child.on('error', () => resolve({ code: null, stdout: '', stderr }));
    child.on('close', (code) => resolve({ code, stdout: '', stderr }));
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

/** Path of an executable: absolute and executable, or found in PATH. */
export function findExecutable(name: string): string | null {
  const ok = (p: string) => {
    try {
      accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (name.includes('/')) return ok(name) ? name : null;
  for (const dir of (process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin').split(':')) {
    if (dir && ok(path.join(dir, name))) return path.join(dir, name);
  }
  return null;
}

/** Calls fn at most once per `ms`, always with the latest arguments (trailing call). */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let timer: NodeJS.Timeout | null = null;
  let last: A;
  return (...args: A) => {
    last = args;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...last);
    }, ms);
  };
}
