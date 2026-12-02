import { spawn, type ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AdminResult, PowerDetails } from '../../../shared/ipc';
import type { Settings } from '../../../shared/settingsSchema';
import { call, getAll, getSystemBus, onSignals, setProp, Variant } from '../../dbus';
import { childEnv, findExecutable, run, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { lockScreen } from '../../surfaces/lock';
import { showDialog } from '../../surfaces/popups';
import { isX11Session } from '../../x11';
import { getX11 } from '../../x11client';
import { translate } from '../../../shared/i18n';
import { adminHelper } from '../admin';
import { addCommand } from '../control';
import { getSettings, onSettingsChange } from '../settings';
import { getPowerState, setScreenBrightness } from './index';

/**
 * Settings → System → Power & Battery, beyond what index.ts does:
 *  - power modes (power-profiles-daemon, D-Bus), and Power Saver below 20 % on battery;
 *  - battery health, cycles, power draw (sysfs, read when UPower says the battery changed);
 *    the charge limit (charge_control_end_threshold, through lithe-admin, kept with tmpfiles);
 *  - when idle: dim, turn the screen off, ask for the password after a delay, sleep — with
 *    different times plugged in and on battery. X's screen saver tells us when the screen
 *    blanks (MIT-SCREEN-SAVER events) and when input comes back; nothing is polled;
 *  - lid and power button: LitheOS takes them from logind (an inhibitor held by a
 *    systemd-inhibit child) when it should do something else than sleep;
 *  - lock when the computer goes to sleep (logind's PrepareForSleep).
 */

const LOGIND = 'org.freedesktop.login1';
const LOGIND_PATH = '/org/freedesktop/login1';
const UPOWER = 'org.freedesktop.UPower';
const UPOWER_PATH = '/org/freedesktop/UPower';
const PROFILE_SERVICES = [
  { name: 'org.freedesktop.UPower.PowerProfiles', path: '/org/freedesktop/UPower/PowerProfiles' },
  { name: 'net.hadess.PowerProfiles', path: '/net/hadess/PowerProfiles' },
];

const EMPTY: PowerDetails = { onAC: true, profiles: [], profile: null, battery: null, canHibernate: false, lid: false };
const details = topic<PowerDetails>('power:details', EMPTY);
const set = (p: Partial<PowerDetails>) => details.set({ ...details.get(), ...p });

// ------------------------------------------------------------------ battery details

function batteryDir(): string | null {
  try {
    const name = readdirSync('/sys/class/power_supply').find((n) => /^BAT/.test(n));
    return name ? path.join('/sys/class/power_supply', name) : null;
  } catch {
    return null;
  }
}

const num = (dir: string, file: string): number | null => {
  try {
    const v = Number(readFileSync(path.join(dir, file), 'utf8').trim());
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
};

function readBattery(): PowerDetails['battery'] {
  if (useFakes) return { health: 0.87, cycles: 214, watts: 9.4, chargeLimit: getSettingsLimit(), chargeLimitSupported: true, path: '/sys/class/power_supply/BAT0' };
  const dir = batteryDir();
  if (!dir) return null;
  const full = num(dir, 'energy_full') ?? num(dir, 'charge_full');
  const design = num(dir, 'energy_full_design') ?? num(dir, 'charge_full_design');
  const powerNow = num(dir, 'power_now');
  const watts = powerNow !== null ? powerNow / 1e6 : (() => {
    const i = num(dir, 'current_now');
    const v = num(dir, 'voltage_now');
    return i !== null && v !== null ? (i * v) / 1e12 : null;
  })();
  const limit = num(dir, 'charge_control_end_threshold');
  return {
    health: full && design ? Math.min(1, full / design) : null,
    cycles: num(dir, 'cycle_count') || null,
    watts: watts !== null ? Math.round(watts * 10) / 10 : null,
    chargeLimit: limit,
    chargeLimitSupported: limit !== null,
    path: dir,
  };
}
let fakeLimit = 100;
const getSettingsLimit = () => fakeLimit;

async function setChargeLimit(value: number): Promise<AdminResult> {
  const b = details.get().battery;
  if (!b?.chargeLimitSupported || (value !== 80 && value !== 100)) return { ok: false, error: 'failed' };
  if (useFakes) {
    fakeLimit = value;
    set({ battery: readBattery() });
    return { ok: true };
  }
  const file = path.join(b.path, 'charge_control_end_threshold');
  const r = await adminHelper(['sysfs', file, String(value)], 'admin.reason.power');
  if (r.ok) {
    // kept after a restart (systemd-tmpfiles writes it at boot)
    if (value === 100) await adminHelper(['remove-conf', 'charge-limit'], 'admin.reason.power');
    else await adminHelper(['write-conf', 'charge-limit'], 'admin.reason.power', { input: `w ${file} - - - - ${value}\n` });
  }
  set({ battery: readBattery() });
  return r;
}

// ------------------------------------------------------------------ power modes

let profiles: { name: string; path: string } | null = null;

async function readProfiles(): Promise<void> {
  if (useFakes) {
    if (!details.get().profiles.length) set({ profiles: ['power-saver', 'balanced', 'performance'], profile: 'balanced' });
    return;
  }
  const bus = await getSystemBus();
  if (!bus) return;
  for (const svc of PROFILE_SERVICES) {
    const p = await getAll(bus, svc.name, svc.path, svc.name).catch(() => null);
    if (!p) continue;
    profiles = svc;
    const list = Array.isArray(p.Profiles) ? (p.Profiles as { Profile?: string }[]).map((x) => x.Profile).filter((x): x is string => !!x) : [];
    set({ profiles: list, profile: (p.ActiveProfile as string) ?? null });
    return;
  }
}

/** The active power profile, or null when there is no power-profiles-daemon. */
export const activeProfile = (): string | null => details.get().profile;

/** Power Saver / Balanced / Performance, through power-profiles-daemon's D-Bus interface (no root). */
export async function setProfile(name: string): Promise<boolean> {
  if (!details.get().profiles.includes(name)) return false;
  if (useFakes) {
    set({ profile: name });
    return true;
  }
  const bus = await getSystemBus();
  if (!bus || !profiles) return false;
  try {
    await setProp(bus, profiles.name, profiles.path, profiles.name, 'ActiveProfile', new Variant('s', name));
    await readProfiles();
    return true;
  } catch (e) {
    console.error('[power] cannot change the power mode:', (e as Error).message);
    return false;
  }
}

/** Power Saver below 20 % on battery; the mode before comes back when plugged in. */
let savedProfile: string | null = null;
function autoSaver(): void {
  const d = details.get();
  const bat = getPowerState().battery;
  if (!getSettings().power.autoSaver || !bat || !d.profiles.includes('power-saver')) return;
  if (!d.onAC && bat.percent < 20 && d.profile !== 'power-saver' && savedProfile === null) {
    savedProfile = d.profile;
    void setProfile('power-saver');
  } else if (d.onAC && savedProfile !== null) {
    const back = savedProfile;
    savedProfile = null;
    void setProfile(back);
  }
}

// ------------------------------------------------------------------ idle: dim, screen off, lock, sleep

const DIM_BEFORE_S = 20;
let dimmed: number | null = null;
let lockTimer: NodeJS.Timeout | null = null;
let sleepTimer: NodeJS.Timeout | null = null;

const timesFor = (s: Settings, onAC: boolean) => ({
  screenOff: (onAC ? s.power.screenOffMinutes : s.power.screenOffBatteryMinutes) * 60,
  suspend: (onAC ? s.power.suspendMinutes : s.power.suspendBatteryMinutes) * 60,
});

/**
 * X's screen saver fires at "screen off" (minus a little when dimming first); DPMS then turns
 * the screen off. A dimmed screen gets its brightness back on input.
 */
async function applyIdle(): Promise<void> {
  if (!isX11Session()) return;
  const s = getSettings();
  const { screenOff } = timesFor(s, details.get().onAC);
  if (screenOff === 0) {
    await run('xset', ['s', 'off', '-dpms']);
  } else {
    const dim = s.power.dim && getPowerState().brightness !== null && screenOff > DIM_BEFORE_S * 2;
    const saver = dim ? screenOff - DIM_BEFORE_S : screenOff;
    const sec = String(screenOff);
    await run('xset', ['s', String(saver), String(saver)]);
    await run('xset', ['+dpms', 'dpms', sec, sec, sec]);
  }
  scheduleSleep();
}

/** Sleeping after N minutes of no input: a timer for the time still to wait (re-checked). */
function scheduleSleep(): void {
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  const { suspend } = timesFor(getSettings(), details.get().onAC);
  if (!suspend || !getPowerState().canSuspend) return;
  const check = async () => {
    const x = await getX11();
    const idle = ((await x?.idleMs()) ?? 0) / 1000;
    if (idle >= suspend) {
      if (getSettings().lockscreen.onSuspend) lockScreen();
      await suspendNow();
      sleepTimer = setTimeout(() => void check(), suspend * 1000);
      return;
    }
    sleepTimer = setTimeout(() => void check(), (suspend - idle) * 1000 + 500);
  };
  sleepTimer = setTimeout(() => void check(), suspend * 1000);
}

function onSaver(on: boolean): void {
  const s = getSettings();
  if (on) {
    // dim first (the screen goes off DIM_BEFORE_S later through DPMS)
    const b = getPowerState().brightness;
    if (s.power.dim && b !== null && dimmed === null) {
      dimmed = b;
      setScreenBrightness(Math.max(0.05, b * 0.3));
    }
    // the password is needed again after the chosen delay
    const { screenOff } = timesFor(s, details.get().onAC);
    if (screenOff > 0) {
      const extra = s.power.dim && dimmed !== null ? DIM_BEFORE_S : 0;
      if (lockTimer) clearTimeout(lockTimer);
      lockTimer = setTimeout(() => {
        lockTimer = null;
        lockScreen();
      }, (extra + s.lockscreen.delay) * 1000);
    }
  } else {
    if (lockTimer) clearTimeout(lockTimer);
    lockTimer = null;
    if (dimmed !== null) {
      setScreenBrightness(dimmed);
      dimmed = null;
    }
  }
}

// ------------------------------------------------------------------ sleep, lid, power button

async function logind(method: string, sig = '', args: unknown[] = []): Promise<unknown[]> {
  const bus = await getSystemBus();
  if (!bus) return [];
  return call(bus, LOGIND, LOGIND_PATH, `${LOGIND}.Manager`, method, sig, args).catch((e) => {
    console.error(`[power] ${method}:`, (e as Error).message);
    return [];
  });
}
const suspendNow = () => (useFakes ? Promise.resolve(console.log('[power] (fake) suspend')) : logind('Suspend', 'b', [false]));
const hibernateNow = () => (useFakes ? Promise.resolve(console.log('[power] (fake) hibernate')) : logind('Hibernate', 'b', [false]));
const screenOffNow = () => run('xset', ['dpms', 'force', 'off'], 2000);

/** Inhibitors held while LitheOS handles the lid / power key itself (systemd-inhibit children). */
const inhibitors = new Map<string, ChildProcess>();
function inhibit(what: 'handle-lid-switch' | 'handle-power-key' | 'sleep', on: boolean, mode: 'block' | 'delay' = 'block'): void {
  const cur = inhibitors.get(what);
  if (on === !!cur) return;
  if (!on) {
    cur?.kill();
    inhibitors.delete(what);
    return;
  }
  if (useFakes || !findExecutable('systemd-inhibit')) return;
  const p = spawn('systemd-inhibit', [`--what=${what}`, `--mode=${mode}`, '--who=LitheOS', '--why=Settings → Power', 'sleep', 'infinity'], {
    env: childEnv(),
    stdio: 'ignore',
  });
  p.on('error', () => undefined);
  p.on('exit', () => {
    if (inhibitors.get(what) === p) inhibitors.delete(what);
  });
  inhibitors.set(what, p);
}

function syncInhibitors(): void {
  const p = getSettings().power;
  inhibit('handle-lid-switch', p.lid !== 'suspend');
  inhibit('handle-power-key', p.powerButton !== 'shutdown');
  // a short delay before sleeping, to lock the screen first
  inhibit('sleep', getSettings().lockscreen.onSuspend, 'delay');
}

async function onLid(closed: boolean): Promise<void> {
  const a = getSettings().power.lid;
  if (!closed || a === 'suspend' || a === 'ignore') return;
  if (a === 'lock') lockScreen();
  else if (a === 'blank') {
    lockScreen();
    await screenOffNow();
  } else if (a === 'hibernate') {
    if (getSettings().lockscreen.onSuspend) lockScreen();
    await hibernateNow();
  }
}

/** The power button (openbox keybind XF86PowerOff → lithe-ctl power-button). */
async function powerButton(): Promise<void> {
  const a = getSettings().power.powerButton;
  if (a === 'suspend') {
    if (getSettings().lockscreen.onSuspend) lockScreen();
    await suspendNow();
  } else if (a === 'hibernate') await hibernateNow();
  else if (a === 'blank') await screenOffNow();
  else if (a === 'shutdown') await logind('PowerOff', 'b', [false]);
  else {
    const lang = getSettings().language;
    const choice = await showDialog({
      kind: 'choice',
      title: translate(lang, 'power.button.title'),
      message: translate(lang, 'power.button.message'),
      buttons: [
        { id: 'cancel', label: translate(lang, 'common.cancel') },
        { id: 'sleep', label: translate(lang, 'topbar.menu.sleep') },
        { id: 'restart', label: translate(lang, 'topbar.menu.restart.short') },
        { id: 'shutdown', label: translate(lang, 'topbar.menu.shutdown.short'), danger: true },
      ],
    });
    if (choice === 'sleep') await suspendNow();
    else if (choice === 'restart') await logind('Reboot', 'b', [false]);
    else if (choice === 'shutdown') await logind('PowerOff', 'b', [false]);
  }
}

// ------------------------------------------------------------------ start

export function startPowerExtras(): void {
  // the inhibitor children must not outlive LitheOS (a restart would pile them up)
  process.on('exit', () => {
    for (const p of inhibitors.values()) p.kill();
  });
  set({ battery: readBattery() });
  void readProfiles();
  addCommand('power-button', () => void powerButton());
  syncInhibitors();

  void (async () => {
    if (useFakes) {
      set({ onAC: false, canHibernate: false, lid: true });
      return;
    }
    const bus = await getSystemBus();
    if (!bus) return;
    const up = await getAll(bus, UPOWER, UPOWER_PATH, UPOWER).catch(() => ({}) as Record<string, unknown>);
    const [hib] = (await logind('CanHibernate')) as [string?];
    set({ onAC: up.OnBattery !== true, lid: up.LidIsPresent === true, canHibernate: hib === 'yes' });
    // UPower: on battery or not, the lid, the battery changing
    await onSignals(bus, `type='signal',sender='${UPOWER}',interface='org.freedesktop.DBus.Properties'`, () => true, (m) => {
      const changed = (m.body?.[1] ?? {}) as Record<string, { value?: unknown }>;
      if ('OnBattery' in changed) {
        set({ onAC: changed.OnBattery!.value !== true });
        void applyIdle();
        autoSaver();
      }
      if ('LidIsClosed' in changed) void onLid(changed.LidIsClosed!.value === true);
      if (m.path !== UPOWER_PATH) {
        set({ battery: readBattery() });
        autoSaver();
      }
    }).catch(() => undefined);
    // power modes changed elsewhere
    for (const svc of PROFILE_SERVICES) {
      await onSignals(bus, `type='signal',sender='${svc.name}'`, () => true, () => void readProfiles()).catch(() => undefined);
    }
    // going to sleep: lock first (the delay inhibitor gives us the moment to)
    await onSignals(bus, `type='signal',sender='${LOGIND}',member='PrepareForSleep'`, () => true, (m) => {
      const going = m.body?.[0] === true;
      if (going) {
        if (getSettings().lockscreen.onSuspend) lockScreen();
        setTimeout(() => inhibit('sleep', false), 400); // lets the sleep go on
      } else syncInhibitors();
    }).catch(() => undefined);
  })();

  void applyIdle();
  void getX11().then((x) => x?.onScreenSaver(onSaver));
  onSettingsChange((s, p) => {
    if (JSON.stringify([s.power, s.lockscreen.delay]) !== JSON.stringify([p.power, p.lockscreen.delay])) void applyIdle();
    if (s.power.lid !== p.power.lid || s.power.powerButton !== p.power.powerButton || s.lockscreen.onSuspend !== p.lockscreen.onSuspend) syncInhibitors();
    if (s.power.autoSaver !== p.power.autoSaver) autoSaver();
  });

  handle('power:setProfile', (_e, name) => (isStr(name, 40) ? setProfile(name) : false));
  handle('power:setChargeLimit', (_e, v) => setChargeLimit(Number(v)));
  handle('power:hibernate', () => hibernateNow().then(() => true));
}
