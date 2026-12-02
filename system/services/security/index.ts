import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { translate } from '../../../shared/i18n';
import type { AdminResult, SecurityState, UsbDevice } from '../../../shared/ipc';
import { ALLOW_OUT_MAX, ALLOW_OUT_RE, isSecurityLevel, normaliseAllowOut, UNLOCK_MINUTES } from '../../../shared/security';
import { debounce, useFakes } from '../../env';
import { handle, isBool, isNum, isStr, topic } from '../../hub';
import { showDialog } from '../../surfaces/popups';
import { isLocked } from '../../surfaces/lock';
import { isX11Session } from '../../x11';
import { getEdition } from '../edition';
import { refreshFeatures } from '../features';
import { getSettings } from '../settings';
import { ROOT, runSim, securityHelper, simulated, standInStatus } from './run';
import { EMPTY_SECURITY, parseStatus } from './state';
import { watchUsb } from './usb';

/**
 * Security Levels 0-5 (docs/... Security Levels Specification + Technical Implementation
 * Guide). The root helper lithe-security does the enforcing and writes what is in force to
 * /var/lib/lithe; this service reads that (at start, and whenever the folder changes), runs
 * the helper for changes made in Settings, and asks about USB devices USBGuard holds back.
 *
 * Lowering protection (a lower level, level 0, allowing the camera or a USB device, the
 * temporary unlock, opening an address at level 5) always asks for the password.
 */

const state = topic<SecurityState>('security', EMPTY_SECURITY);
export const getSecurity = (): SecurityState => state.get();
export const onSecurityChange = (cb: (s: SecurityState) => void) => state.onChange(cb);

/** sudo only runs LitheOS's helpers: other administrator commands must go through them. */
export const sudoRestricted = (): boolean => !useFakes && state.get().restricted;

const libDir = () => `${ROOT}/var/lib/lithe`;
const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

let blocked: UsbDevice[] = [];
let busy = false;
let unlockTimer: NodeJS.Timeout | null = null;

function read(): void {
  const standIn = useFakes && !simulated;
  const file = Number(readText(path.join(libDir(), 'security-level'))?.trim() || NaN);
  // a fresh install made before this file existed still has the installer's choice
  const edition = getEdition();
  const chosen = edition.installed && edition.edition ? edition.securityLevel : null;
  const saved = isSecurityLevel(file) ? file : chosen;
  const next = parseStatus(standIn ? standInStatus() : readText(path.join(libDir(), 'security-status.json')), {
    saved,
    bootId: standIn ? 'stand-in' : (readText('/proc/sys/kernel/random/boot_id')?.trim() ?? 'none'),
    live: !useFakes && existsSync('/run/live/medium'),
    now: Date.now(),
  });
  if (!next.usbGuard) blocked = [];
  state.set({ ...next, blockedUsb: blocked, busy });
  // "unlocked" ends on its own: show it when it does
  if (unlockTimer) clearTimeout(unlockTimer);
  unlockTimer = next.unlockedUntil ? setTimeout(read, next.unlockedUntil - Date.now() + 1500) : null;
  if (next.usbGuard) startUsbWatch();
}

let watcher: FSWatcher | null = null;
/** The folder appears the first time a level is applied, so this is tried again after that. */
function watchStatus(): void {
  if (watcher || !existsSync(libDir())) return;
  try {
    const changed = debounce(read, 300);
    watcher = watch(libDir(), changed);
  } catch (e) {
    console.error('[security] cannot watch', libDir(), (e as Error).message);
  }
}

async function change(args: string[], askAlways: boolean): Promise<AdminResult> {
  if (busy) return { ok: false, error: 'failed', message: translate(getSettings().language, 'settings.sec.busy') };
  busy = true;
  state.set({ ...state.get(), busy });
  try {
    const r = await securityHelper(args, askAlways ? 'admin.reason.securityLower' : 'admin.reason.security', askAlways);
    if (r.ok) console.log('[security] done:', args.join(' '));
    return r;
  } finally {
    busy = false;
    watchStatus();
    read();
    // a level can turn systemd-resolved on or off (Network → DNS shows it)
    refreshFeatures();
    const bad = state.get().parts.filter((p) => p.state === 'failed' || p.state === 'unavailable');
    if (bad.length) console.log('[security] not in force:', bad.map((p) => `${p.id} (${p.state}${p.why ? `: ${p.why}` : ''})`).join(', '));
  }
}

/**
 * services/iris: "Iris follows security level" and the user's own Iris permissions
 * (lithe-security iris-custom). `widens`: Iris gets more, so the password is always asked.
 */
export const setIrisCustom = (args: string[], widens: boolean): Promise<AdminResult> => change(['iris-custom', ...args], widens);

function setLevel(level: number): Promise<AdminResult> {
  const s = state.get();
  // compared with what is in force now (leaving level 5 stays "level 5" until the restart)
  const current = s.level ?? s.saved;
  return change(['apply', String(level)], level === 0 || (current !== null && level < current));
}

/** Opening an address lowers protection; the helper's two reasons for refusing a name. */
async function allowOut(action: 'add' | 'del', spec: string): Promise<AdminResult> {
  const r = await change(['allow-out', action, spec], action === 'add');
  if (r.ok || !r.message) return r;
  const lang = getSettings().language;
  if (r.message.includes('no addresses found')) return { ...r, message: translate(lang, 'settings.sec.allow.unresolved') };
  if (r.message.includes('need encrypted DNS')) return { ...r, message: translate(lang, 'settings.sec.allow.noResolver') };
  return r;
}

// ------------------------------------------------------------------ USB approval

const prompts: UsbDevice[] = [];
let prompting = false;

function publishUsb(): void {
  state.set({ ...state.get(), blockedUsb: blocked });
}

async function decide(id: number, what: 'once' | 'always' | 'block'): Promise<AdminResult> {
  if (!blocked.some((d) => d.id === id)) return { ok: false, error: 'failed' };
  // blocked already: "block" only stops showing it
  const r = what === 'block' ? ({ ok: true } as AdminResult) : await change(['usb', what, String(id)], true);
  if (r.ok) {
    blocked = blocked.filter((d) => d.id !== id);
    publishUsb();
  }
  return r;
}

/** "A new USB device": one question at a time. Unanswered, the device stays blocked. */
async function prompt(): Promise<void> {
  if (prompting) return;
  prompting = true;
  try {
    for (let d = prompts.shift(); d; d = prompts.shift()) {
      // on the lock screen nobody can be asked: it waits in Settings
      if (!blocked.some((b) => b.id === d!.id) || isLocked()) continue;
      const lang = getSettings().language;
      const answer = await showDialog({
        kind: 'choice',
        title: translate(lang, 'security.usb.title'),
        message: translate(lang, 'security.usb.message', { name: d.name }),
        // the last one is what Enter does: keep it blocked
        buttons: [
          { id: 'always', label: translate(lang, 'security.usb.always') },
          { id: 'once', label: translate(lang, 'security.usb.once') },
          { id: 'block', label: translate(lang, 'security.usb.block') },
        ],
      });
      if (answer === 'always' || answer === 'once') await decide(d.id, answer);
    }
  } finally {
    prompting = false;
  }
}

function onBlocked(d: UsbDevice, fresh: boolean): void {
  if (blocked.some((b) => b.id === d.id)) return;
  blocked = [...blocked, d];
  publishUsb();
  if (fresh && isX11Session()) {
    prompts.push(d);
    void prompt();
  }
}

let usbWatching = false;
let fakeUsbShown = false;
function startUsbWatch(): void {
  if (useFakes) {
    // development: LITHE_FAKE_USB=1 plugs in a stick shortly after approval comes on
    if (process.env.LITHE_FAKE_USB === '1' && !fakeUsbShown) {
      fakeUsbShown = true;
      setTimeout(() => onBlocked({ id: 12, name: 'SanDisk Cruzer Blade (0781:5567)' }, true), 2500);
    }
    return;
  }
  if (usbWatching) return;
  usbWatching = true;
  void watchUsb({
    blocked: onBlocked,
    gone: (id) => {
      blocked = blocked.filter((d) => d.id !== id);
      publishUsb();
    },
  }).finally(() => {
    // asked for the list again the next time the guard comes on
    usbWatching = false;
  });
}

// ------------------------------------------------------------------ start

export function startSecurity(): void {
  read();
  watchStatus();
  // development: a restart of LitheOS stands for a restart of the computer
  if (simulated && state.get().pending !== null) void runSim(['boot']).then(() => (watchStatus(), read()));

  const bad = { ok: false as const, error: 'failed' as const };
  handle('security:setLevel', (_e, level) => (isSecurityLevel(level) ? setLevel(level) : bad));
  handle('security:setCamera', (_e, on) => (isBool(on) ? change(['camera', on ? 'on' : 'off'], on) : bad));
  handle('security:setUsbAsk', (_e, on) => (isBool(on) ? change(['usb-guard', on ? 'on' : 'off'], !on) : bad));
  handle('security:usb', (_e, id, what) => (isNum(id) && (what === 'once' || what === 'always' || what === 'block') ? decide(id, what) : bad));
  handle('security:allowOut', (_e, action, spec) =>
    (action === 'add' || action === 'del') && isStr(spec, ALLOW_OUT_MAX) && ALLOW_OUT_RE.test(spec) ? allowOut(action, normaliseAllowOut(spec)) : bad
  );
  handle('security:unlock', () => change(['unlock', String(UNLOCK_MINUTES)], true));
  handle('security:relock', () => change(['relock'], false));
}
