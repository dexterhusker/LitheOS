import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { translate, type TranslationKey } from '../../../shared/i18n';
import type { AdminResult } from '../../../shared/ipc';
import { childEnv, runStreaming, runWithInput, useFakes } from '../../env';
import { showDialog } from '../../surfaces/popups';
import { getSettings } from '../settings';
import { checkPassword } from './password';

/**
 * Actions that need administrator rights (uninstall an app, change the time zone...).
 *
 * The session has no polkit authentication agent, so pkexec would fail. Instead: sudo. If the
 * user may use it without a password (the live session), it just runs; otherwise LitheOS asks
 * for the password in its own dialog and hands it to `sudo -S` on stdin. The password is never
 * stored, logged or put on a command line.
 */

const MAX_TRIES = 3;
const env = () => ({ ...childEnv(), LC_ALL: 'C', DEBIAN_FRONTEND: 'noninteractive' });

async function askPassword(reason: TranslationKey, error?: string): Promise<string | null> {
  const lang = getSettings().language;
  const answer = await showDialog({
    kind: 'password',
    title: translate(lang, 'admin.title'),
    message: translate(lang, reason),
    confirmLabel: translate(lang, 'admin.confirm'),
    cancelLabel: translate(lang, 'common.cancel'),
    error,
  });
  return typeof answer === 'string' && answer ? answer : null;
}

const wrongPassword = (stderr: string) => /incorrect password|Sorry, try again|authentication failure/i.test(stderr);

/** An administrator command's result, with what it printed. */
export type AdminRun = AdminResult & { stdout?: string };

interface AdminOptions {
  /** Text for the command's stdin (after sudo has read the password). */
  input?: string;
  timeoutMs?: number;
  /** Each output line as it comes (long jobs: installs, updates). */
  onLine?: (line: string) => void;
  /** Development: what the command would print (fake mode doesn't run it). */
  fakeOutput?: string;
  /**
   * Ask for the password even when sudo wouldn't (the live session, a recent password), and
   * check it: for changes that lower the computer's protection.
   */
  askAlways?: boolean;
  /**
   * Runs `sudo ARGS` (stdin: the password when asked for) instead of waiting for it to end:
   * programs that stay open (services/rootapps).
   */
  sudo?: (args: string[], stdin: string) => Promise<{ code: number | null; stderr: string }>;
}

/** sudo said this user may not run that: a security level limits it (services/security). */
const notAllowed = (stderr: string) => /is not allowed to (execute|run)|may not run sudo/i.test(stderr);

async function asAdmin(argv: string[], reason: TranslationKey, o: AdminOptions = {}): Promise<AdminRun> {
  const lang = getSettings().language;
  const input = o.input ?? '';
  const done = (r: { code: number | null; stdout?: string; stderr: string }): AdminRun =>
    r.code === 0
      ? { ok: true, stdout: r.stdout ?? '' }
      : { ok: false, error: 'failed', message: notAllowed(r.stderr) ? translate(lang, 'admin.blocked') : r.stderr.trim().split('\n').slice(-3).join('\n') };
  const exec = (args: string[], stdin: string) =>
    o.sudo
      ? o.sudo(args, stdin)
      : o.onLine
        ? runStreaming('sudo', args, stdin, o.onLine, { env: env() })
        : runWithInput('sudo', args, stdin, { env: env(), timeout: o.timeoutMs ?? 120_000 });

  if (useFakes) {
    // Development: the dialog flow is real, the command isn't run. Password: "password".
    let error: string | undefined;
    for (let i = 0; i < MAX_TRIES; i += 1) {
      const pw = await askPassword(reason, error);
      if (pw === null) return { ok: false, error: 'cancelled' };
      if (pw === 'password') {
        console.log('[admin] (fake) would run:', argv.join(' '));
        for (const line of (o.fakeOutput ?? '').split('\n')) if (line && o.onLine) o.onLine(line);
        return { ok: true, stdout: o.fakeOutput ?? '' };
      }
      error = translate(lang, 'admin.wrong');
    }
    return { ok: false, error: 'denied' };
  }

  // Allowed without a password?
  const passwordless = async () => (await runWithInput('sudo', ['-n', 'true'], '', { env: env(), timeout: 5000 })).code === 0;
  if (!o.askAlways && (await passwordless())) return done(await exec(['-n', '--', ...argv], input));

  let error: string | undefined;
  for (let i = 0; i < MAX_TRIES; i += 1) {
    const pw = await askPassword(reason, error);
    if (pw === null) return { ok: false, error: 'cancelled' };
    if (o.askAlways) {
      // where sudo wouldn't ask, it wouldn't check either: PAM does
      if (!(await checkPassword(pw))) {
        error = translate(lang, 'admin.wrong');
        continue;
      }
      if (await passwordless()) return done(await exec(['-n', '--', ...argv], input));
    }
    // check the password first: a wrong one must not start (and half-run) the job. "-v" asks
    // sudo to only check it, which also works when a security level limits what it may run
    const check = await runWithInput('sudo', ['-S', '-k', '-v', '-p', ''], `${pw}\n`, { env: env(), timeout: 15_000 });
    if (check.code !== 0) {
      if (!wrongPassword(check.stderr)) return done(check);
      error = translate(lang, 'admin.wrong');
      continue;
    }
    return done(await exec(['-S', '-p', '', '--', ...argv], `${pw}\n${input}`));
  }
  return { ok: false, error: 'denied' };
}

/**
 * Runs a long administrator job and hands each output line to `onLine` as it comes (the
 * installer). Same password rules as runAsAdmin.
 */
export function streamAsAdmin(argv: string[], reason: TranslationKey, onLine: (line: string) => void): Promise<AdminResult> {
  return asAdmin(argv, reason, { onLine });
}

export function runAsAdmin(argv: string[], reason: TranslationKey, timeoutMs = 120_000): Promise<AdminResult> {
  return asAdmin(argv, reason, { timeoutMs });
}

/** Like runAsAdmin, with all the options and what the command printed. */
export const runAdmin = (argv: string[], reason: TranslationKey, o: AdminOptions = {}): Promise<AdminRun> => asAdmin(argv, reason, o);

// ------------------------------------------------------------------ lithe-admin

/** Built into the system code by scripts/build-system.mjs. */
declare const __LITHE_ADMIN_HELPER__: string;

/**
 * Where Settings' root helper is: the ISO's (/usr/local/sbin/lithe-admin, owned by root), or
 * else the copy built into this code, written to the private runtime folder (systems installed
 * before the helper existed, and dev mode in the VM).
 */
function helperArgv(): string[] {
  if (process.env.LITHE_ADMIN_HELPER) return ['bash', process.env.LITHE_ADMIN_HELPER];
  if (existsSync('/usr/local/sbin/lithe-admin')) return ['/usr/local/sbin/lithe-admin'];
  const dir = process.env.XDG_RUNTIME_DIR && existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : os.tmpdir();
  const file = path.join(dir, 'lithe-admin');
  writeFileSync(file, __LITHE_ADMIN_HELPER__, { mode: 0o700 });
  return ['/bin/bash', file];
}

/**
 * One of lithe-admin's actions (see the script for the list), as administrator:
 *   adminHelper(['ufw', 'enable'], 'admin.reason.firewall')
 */
export function adminHelper(args: string[], reason: TranslationKey, o: AdminOptions = {}): Promise<AdminRun> {
  return asAdmin([...helperArgv(), ...args], reason, o);
}
