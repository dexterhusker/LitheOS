import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { translate, type TranslationKey } from '../../../shared/i18n';
import type { LaunchResult } from '../../../shared/ipc';
import { childEnv, findExecutable, HOME, run, useFakes } from '../../env';
import { showDialog } from '../../surfaces/popups';
import { isX11Session } from '../../x11';
import { runAdmin } from '../admin';
import { setRootRunner } from '../apps';
import { getSecurity } from '../security';
import { getSettings } from '../settings';
import { blockedByLevel, rootAppFor, rootArgv, type RootApp } from './table';

/**
 * Opening administrator tools (GParted, Timeshift) from the Dock or the Launcher: LitheOS's
 * password dialog and sudo, with root let onto the screen for as long as the program runs.
 * Not at security level 3 and above.
 */

/** Programs being opened or open: a second click must not ask again. */
const running = new Set<string>();

function tell(title: TranslationKey, message: TranslationKey, vars?: Record<string, string | number>): void {
  if (!isX11Session()) return;
  const lang = getSettings().language;
  void showDialog({ kind: 'info', title: translate(lang, title, vars), message: translate(lang, message, vars) });
}

// ------------------------------------------------------------------ the screen

/** Root may use this X display; true when that had to be allowed now (and must be undone). */
async function grantScreen(): Promise<boolean> {
  if (!findExecutable('xhost')) return false; // the cookie in XAUTHORITY still works
  const list = (await run('xhost', [], 3000)) ?? '';
  if (/SI:localuser:root/i.test(list)) return false;
  return (await run('xhost', ['+SI:localuser:root'], 3000)) !== null;
}

let granted = false;
async function revokeScreen(): Promise<void> {
  if (!granted || running.size) return;
  granted = false;
  await run('xhost', ['-SI:localuser:root'], 3000);
}

/** Longer than sudo takes to refuse a command: ending sooner with an error means it never ran. */
const START_MS = 2000;

/** Starts `sudo args` on its own and answers as soon as it is clearly running. */
function startSudo(app: RootApp, args: string[], stdin: string): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('sudo', args, { cwd: HOME, env: childEnv(), detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
    const timer = setTimeout(() => {
      resolve({ code: 0, stderr: '' });
      child.unref();
    }, START_MS);
    const ended = (code: number | null) => {
      clearTimeout(timer);
      resolve({ code, stderr: '' });
      running.delete(app.program);
      void revokeScreen();
    };
    child.on('error', () => ended(null));
    child.on('exit', ended);
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(stdin);
  });
}

// ------------------------------------------------------------------ opening

async function open(app: RootApp, args: string[], name: string): Promise<LaunchResult> {
  const level = getSecurity().level;
  if (blockedByLevel(level)) {
    console.log(`[rootapps] ${app.program} blocked at security level ${level}`);
    tell('rootapps.blocked.title', 'rootapps.blocked.message', { name, level: level! });
    return { ok: false, error: 'failed' };
  }
  if (running.has(app.program)) return { ok: true }; // its window, or its question, is there
  if (!useFakes && !existsSync(app.program)) return { ok: false, error: 'not-found' };
  running.add(app.program);
  const xauth = process.env.XAUTHORITY ?? path.join(HOME, '.Xauthority');
  const argv = rootArgv(app.program, args, { display: process.env.DISPLAY ?? ':0', xauthority: existsSync(xauth) ? xauth : null });
  let started = false;
  try {
    const r = await runAdmin(argv, 'admin.reason.rootApp', {
      // after the password was right: nothing is opened up for a cancelled dialog
      sudo: async (sudoArgs, stdin) => {
        if (await grantScreen()) granted = true;
        return startSudo(app, sudoArgs, stdin);
      },
    });
    started = r.ok;
    if (r.ok) return { ok: true };
    if (r.error !== 'cancelled') {
      console.error(`[rootapps] ${app.program} did not start:`, r.message ?? r.error);
      tell('rootapps.failed.title', 'rootapps.failed.message', { name });
    }
    return { ok: false, error: 'failed' };
  } finally {
    // (fake mode runs nothing, so nothing stays open)
    if (!started || useFakes) {
      running.delete(app.program);
      void revokeScreen();
    }
  }
}

export function startRootApps(): void {
  setRootRunner((argv, name) => {
    const hit = rootAppFor(argv);
    return hit ? open(hit.app, hit.args, name) : null;
  });
}
