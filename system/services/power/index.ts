import type { MessageBus } from 'dbus-next';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { PowerState } from '../../../shared/ipc';
import { call, getAll, getSystemBus, onSignals } from '../../dbus';
import { useFakes } from '../../env';
import { clamp, isNum, on, topic } from '../../hub';
import { activeProfile, setProfile, startPowerExtras } from './extras';

/**
 * Power: shut down / restart / sleep (systemd-logind), battery (UPower), screen brightness
 * (logind's SetBrightness, which lets the session's user change the backlight without root).
 */

const LOGIND = 'org.freedesktop.login1';
const LOGIND_PATH = '/org/freedesktop/login1';
const UPOWER = 'org.freedesktop.UPower';
const DISPLAY_DEVICE = '/org/freedesktop/UPower/devices/DisplayDevice';
const BATTERY_TYPE = 2;
const UP_CHARGING = 1;
const UP_FULL = 4;

const state = topic<PowerState>('power', { battery: null, brightness: null, canSuspend: false });

interface PowerBackend {
  start(): Promise<void>;
  setBrightness(v: number): void;
  shutdown(): void;
  restart(): void;
  suspend(): void;
}

/** The first backlight in /sys/class/backlight, if the screen has one. */
function findBacklight(): { name: string; max: number; value: number } | null {
  const base = '/sys/class/backlight';
  try {
    for (const name of readdirSync(base)) {
      const max = Number(readFileSync(path.join(base, name, 'max_brightness'), 'utf8'));
      const value = Number(readFileSync(path.join(base, name, 'brightness'), 'utf8'));
      if (max > 0) return { name, max, value };
    }
  } catch {
    // no backlight (desktop PC, VM)
  }
  return null;
}

class SystemPower implements PowerBackend {
  private bus: MessageBus | null = null;
  private backlight = findBacklight();
  private pending: number | null = null;
  private busy = false;

  async start(): Promise<void> {
    this.bus = await getSystemBus();
    let canSuspend = false;
    if (this.bus) {
      const [can] = await call(this.bus, LOGIND, LOGIND_PATH, `${LOGIND}.Manager`, 'CanSuspend').catch(() => ['no']);
      canSuspend = can === 'yes' || can === 'challenge';
    }
    state.set({
      battery: null,
      brightness: this.backlight ? this.backlight.value / this.backlight.max : null,
      canSuspend,
    });
    if (!this.bus) return;
    await onSignals(
      this.bus,
      `type='signal',sender='${UPOWER}',path='${DISPLAY_DEVICE}'`,
      (m) => m.path === DISPLAY_DEVICE,
      () => void this.readBattery()
    ).catch(() => undefined);
    await this.readBattery();
  }

  private async readBattery(): Promise<void> {
    const d = await getAll(this.bus!, UPOWER, DISPLAY_DEVICE, `${UPOWER}.Device`).catch(() => null);
    const battery =
      d && d.IsPresent && d.Type === BATTERY_TYPE
        ? { percent: Math.round(d.Percentage ?? 0), charging: d.State === UP_CHARGING || d.State === UP_FULL }
        : null;
    state.set({ ...state.get(), battery });
  }

  setBrightness(v: number): void {
    const bl = this.backlight;
    if (!bl || !this.bus) return;
    const value = clamp(v, 0.02, 1); // never fully dark
    state.set({ ...state.get(), brightness: value });
    this.pending = Math.max(1, Math.round(value * bl.max));
    if (this.busy) return;
    this.busy = true;
    void (async () => {
      while (this.pending !== null) {
        const raw = this.pending;
        this.pending = null;
        await call(this.bus!, LOGIND, `${LOGIND_PATH}/session/auto`, `${LOGIND}.Session`, 'SetBrightness', 'ssu', [
          'backlight',
          bl.name,
          raw,
        ]).catch((e) => console.error('[power] brightness:', e?.message ?? e));
      }
      this.busy = false;
    })();
  }

  private manager(method: 'PowerOff' | 'Reboot' | 'Suspend'): void {
    if (!this.bus) return;
    void call(this.bus, LOGIND, LOGIND_PATH, `${LOGIND}.Manager`, method, 'b', [false]).catch((e) =>
      console.error(`[power] ${method} failed:`, e?.message ?? e)
    );
  }
  shutdown() {
    this.manager('PowerOff');
  }
  restart() {
    this.manager('Reboot');
  }
  suspend() {
    this.manager('Suspend');
  }
}

/** Development: battery and brightness are pretend; power actions only print a line. */
class FakePower implements PowerBackend {
  async start(): Promise<void> {
    state.set({ battery: { percent: 76, charging: false }, brightness: 0.7, canSuspend: true });
  }
  setBrightness(v: number): void {
    const brightness = clamp(v, 0.02, 1);
    state.set({ ...state.get(), brightness });
    // like the real system, the change is confirmed late (tests stale values mid-drag)
    setTimeout(() => state.set({ ...state.get(), brightness }), 250);
  }
  shutdown() {
    console.log('[power] (fake) shut down');
  }
  restart() {
    console.log('[power] (fake) restart');
  }
  suspend() {
    console.log('[power] (fake) sleep');
  }
}

let backendRef: PowerBackend | null = null;
/** The screen's backlight 0-1 (auto-brightness, dimming when idle). */
export const setScreenBrightness = (v: number): void => backendRef?.setBrightness(v);
export const getPowerProfile = (): string | null => activeProfile();
export const setPowerProfile = (name: string): Promise<boolean> => setProfile(name);
export const getPowerState =(): PowerState => state.get();
export const onPowerChange = (cb: (s: PowerState) => void) => state.onChange(cb);

export function startPower(): void {
  const backend: PowerBackend = useFakes ? new FakePower() : new SystemPower();
  backendRef = backend;
  void backend.start().catch((e) => console.error('[power] failed to start:', e));
  on('power:setBrightness', (_e, v) => {
    if (isNum(v)) backend.setBrightness(v);
  });
  on('power:shutdown', () => backend.shutdown());
  on('power:restart', () => backend.restart());
  on('power:suspend', () => backend.suspend());
  startPowerExtras();
}
