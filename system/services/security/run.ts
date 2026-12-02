import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TranslationKey } from '../../../shared/i18n';
import type { AdminResult } from '../../../shared/ipc';
import { ALLOW_OUT_RE } from '../../../shared/security';
import { childEnv, CONFIG_DIR, runWithInput, useFakes } from '../../env';
import { adminHelper, runAdmin } from '../admin';

/**
 * Running lithe-security, the root helper that puts security levels in force:
 *  - for real: through sudo (services/admin);
 *  - development on Linux: the same helper in its test mode, as the normal user, writing into
 *    ~/.config/lithe/security-sim instead of the system (the password dialog is real);
 *  - development on Windows (no bash): a small stand-in that only keeps the choices.
 */

/** Built into the system code by scripts/build-system.mjs. */
declare const __LITHE_SECURITY_HELPER__: string;
declare const __LITHE_ADMIN_HELPER__: string;

export const INSTALLED_HELPER = '/usr/local/sbin/lithe-security';

/** The helper's files: the real ones, or the development copy. */
export const SIM_ROOT = path.join(CONFIG_DIR, 'security-sim');
export const simulated = useFakes && process.platform === 'linux';
export const ROOT = simulated ? SIM_ROOT : '';

function tempCopy(): string {
  const dir = process.env.XDG_RUNTIME_DIR && existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : os.tmpdir();
  const file = path.join(dir, 'lithe-security');
  writeFileSync(file, __LITHE_SECURITY_HELPER__, { mode: 0o700 });
  return file;
}

/** A pretend system for the helper's test mode, made on first use. */
function prepareSim(): string {
  const sbin = path.join(SIM_ROOT, 'usr/local/sbin');
  mkdirSync(sbin, { recursive: true });
  writeFileSync(path.join(sbin, 'lithe-admin'), __LITHE_ADMIN_HELPER__, { mode: 0o755 });
  const helper = path.join(sbin, 'lithe-security');
  writeFileSync(helper, __LITHE_SECURITY_HELPER__, { mode: 0o755 });
  const seed = (rel: string, text: string) => {
    const file = path.join(SIM_ROOT, rel);
    if (existsSync(file)) return;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  seed('etc/ufw/ufw.conf', 'ENABLED=no\n');
  seed('etc/passwd', 'lithe:x:1000:1000::/home/lithe:/bin/bash\n');
  seed('sys/bus/usb/devices/usb1/authorized_default', '1\n');
  seed('sys/kernel/security/lockdown', '[none] integrity confidentiality\n');
  seed('etc/apparmor.d/lsb_release', 'profile lsb_release /usr/bin/lsb_release {\n}\n');
  for (const dir of ['home/lithe', 'proc', 'tmp', 'var/tmp']) mkdirSync(path.join(SIM_ROOT, dir), { recursive: true });
  return helper;
}

/** The helper in test mode, without asking anything. */
export async function runSim(args: string[]): Promise<AdminResult> {
  const helper = prepareSim();
  const r = await runWithInput('bash', [helper, ...args], '', { env: { ...childEnv(), LITHE_SEC_TEST_ROOT: SIM_ROOT }, timeout: 60_000 });
  if (r.code === 0) return { ok: true };
  console.error('[security] (simulated) helper failed:', r.stderr.trim());
  return { ok: false, error: 'failed', message: r.stderr.trim().split('\n').slice(-3).join('\n') };
}

// ------------------------------------------------------------------ the Windows stand-in

/** The Windows stand-in's /etc/lithe/iris-custom-policy.json. */
let standInOwnRules: string | null = null;
export const standInIrisCustom = (): string | null => standInOwnRules;

let standIn = { level: null as number | null, pending: null as number | null, camera: true, usbGuard: false, unlockedUntil: 0, allowOut: [] as string[] };

export function standInStatus(): string {
  const l = standIn.level;
  return JSON.stringify({
    ...standIn,
    bootId: 'stand-in',
    rebootRequired: standIn.pending !== null,
    parts:
      l === null
        ? []
        : [
            { id: 'firewall', state: l === 0 ? 'off' : 'ok', why: l === 0 ? 'open' : 'strict' },
            { id: 'usb', state: l >= 4 || standIn.usbGuard ? 'ok' : 'off', why: l === 5 ? 'blocked' : l >= 4 || standIn.usbGuard ? 'ask' : null },
          ],
  });
}

function runStandIn(args: string[]): void {
  const [verb, a, b] = args;
  if (verb === 'apply') {
    const n = Number(a);
    standIn = standIn.level === 5 && n !== 5 ? { ...standIn, pending: n } : { ...standIn, level: n, pending: null, unlockedUntil: 0 };
  } else if (verb === 'camera') standIn.camera = a === 'on';
  else if (verb === 'usb-guard') standIn.usbGuard = a === 'on';
  else if (verb === 'unlock') standIn.unlockedUntil = Math.floor(Date.now() / 1000) + Number(a) * 60;
  else if (verb === 'relock') standIn.unlockedUntil = 0;
  else if (verb === 'iris-custom') {
    const capabilities = Object.fromEntries(args.slice(2).map((pair) => pair.split('=')));
    standInOwnRules = JSON.stringify({ followSecurityLevel: a === 'follow', capabilities });
  }
  else if (verb === 'allow-out' && b && ALLOW_OUT_RE.test(b)) standIn.allowOut = [...standIn.allowOut.filter((s) => s !== b), ...(a === 'add' ? [b] : [])];
}

// ------------------------------------------------------------------ running it

/** One of lithe-security's verbs, as administrator. `askAlways`: it lowers protection. */
export async function securityHelper(args: string[], reason: TranslationKey, askAlways: boolean): Promise<AdminResult> {
  if (useFakes) {
    // the password dialog, exactly as for real (fake password: "password")
    const auth = await adminHelper(['true'], reason, { askAlways });
    if (!auth.ok) return auth;
    if (simulated) return runSim(args);
    runStandIn(args);
    return { ok: true };
  }
  // Systems installed before the helper existed (and dev mode in the VM) run the copy built
  // into this code; applying a level then installs it where it belongs.
  const argv = existsSync(INSTALLED_HELPER) ? [INSTALLED_HELPER, ...args] : ['/bin/bash', tempCopy(), ...args];
  return runAdmin(argv, reason, { askAlways, timeoutMs: 5 * 60_000 });
}
