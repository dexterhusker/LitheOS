import { existsSync, readdirSync, readFileSync, watch } from 'node:fs';
import path from 'node:path';
import type { InputState } from '../../../shared/ipc';
import type { Settings } from '../../../shared/settingsSchema';
import { debounce, findExecutable, run, useFakes } from '../../env';
import { clamp, handle, isNum, topic } from '../../hub';
import { call, getSystemBus } from '../../dbus';
import { isX11Session } from '../../x11';
import { getX11 } from '../../x11client';
import { reapplyPointerRotation } from '../display/pointers';
import { getSettings, onSettingsChange } from '../settings';

/**
 * Keyboard, mouse and touchpad (Settings → Bluetooth & Devices, Time & Language, Accessibility):
 *  - keyboard layouts and options with setxkbmap (switch keys, Caps Lock, Ctrl/Super swap);
 *    the active layout comes from XKB events, so the top bar's indicator is always right;
 *  - key repeat (xset), NumLock (numlockx), sticky/slow/bounce keys (xkbset);
 *  - mouse and touchpad with libinput's X properties (xinput), applied again whenever an input
 *    device appears (/dev/input is watched);
 *  - the keyboard backlight through logind (no administrator rights needed).
 */

const LOGIND = 'org.freedesktop.login1';

const state = topic<InputState>('input', { mouse: false, touchpad: false, kbdBacklight: null, layout: { layouts: [], active: 0 } });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------------ keyboard

const SWITCH: Record<Settings['input']['keyboard']['switchKeys'], string> = {
  alt_shift: 'grp:alt_shift_toggle',
  win_space: 'grp:win_space_toggle',
  ctrl_shift: 'grp:ctrl_shift_toggle',
  caps: 'grp:caps_toggle',
};
const CAPS: Record<Settings['input']['keyboard']['caps'], string | null> = {
  caps: null,
  esc: 'caps:escape',
  ctrl: 'ctrl:nocaps',
  off: 'caps:none',
};

/** setxkbmap's arguments for these settings (layouts and options). */
export function xkbArgs(s: Settings): string[] {
  const k = s.input.keyboard;
  const args: string[] = [];
  const layouts = s.keyboard?.layouts ?? [];
  if (layouts.length) args.push('-layout', layouts.map((l) => l.layout).join(','), '-variant', layouts.map((l) => l.variant).join(','));
  args.push('-option', ''); // clear old options first
  if (layouts.length > 1) args.push('-option', SWITCH[k.switchKeys]);
  // Caps Lock can't both switch layouts and do something else
  const caps = k.switchKeys === 'caps' && layouts.length > 1 ? null : CAPS[k.caps];
  if (caps) args.push('-option', caps);
  if (k.swapCtrlSuper) args.push('-option', 'ctrl:swap_lwin_lctl');
  return args;
}

async function applyKeyboard(s: Settings): Promise<void> {
  if (!isX11Session()) return;
  const out = await run('setxkbmap', xkbArgs(s));
  if (out === null) console.error('[input] setxkbmap failed for', xkbArgs(s).join(' '));
  publishLayout();
}

async function applyRepeat(s: Settings): Promise<void> {
  if (!isX11Session()) return;
  const k = s.input.keyboard;
  await run('xset', ['r', 'rate', String(k.repeatDelay), String(k.repeatRate)]);
}

async function applyNumlock(on: boolean): Promise<void> {
  if (isX11Session() && findExecutable('numlockx')) await run('numlockx', [on ? 'on' : 'off']);
}

/** Sticky, slow and bounce keys (Accessibility → Interaction). */
async function applyAccessKeys(s: Settings): Promise<void> {
  if (!isX11Session() || !findExecutable('xkbset')) return;
  const a = s.accessibility;
  await run('xkbset', a.stickyKeys ? ['sticky', '-twokey', '-latchlock'] : ['-sticky']);
  await run('xkbset', a.slowKeys ? ['slowkeys', String(a.slowKeysDelay)] : ['-slowkeys']);
  await run('xkbset', a.bounceKeys ? ['bouncekeys', String(a.bounceKeysDelay)] : ['-bouncekeys']);
  // AccessX features normally switch themselves off after a while of no use: keep them
  await run('xkbset', ['exp', '=sticky', '=slowkeys', '=bouncekeys']);
}

let activeGroup = 0;
function publishLayout(): void {
  const layouts = getSettings().keyboard?.layouts ?? [];
  const next = { ...state.get(), layout: { layouts, active: Math.min(activeGroup, Math.max(0, layouts.length - 1)) } };
  if (!same(next, state.get())) state.set(next);
}

// ------------------------------------------------------------------ mouse and touchpad

interface Device {
  id: string;
  name: string;
  touchpad: boolean;
  props: Map<string, string>;
}

async function devices(): Promise<Device[]> {
  if (!findExecutable('xinput')) return [];
  const list = (await run('xinput', ['list', '--short'], 4000)) ?? '';
  const out: Device[] = [];
  for (const line of list.split('\n')) {
    const m = /^[^A-Za-z]*(.+?)\s+id=(\d+)\s+\[slave\s+pointer/.exec(line);
    if (!m) continue;
    const [, name, id] = m;
    if (/XTEST|Virtual core/i.test(name!)) continue;
    const text = (await run('xinput', ['list-props', id!], 4000)) ?? '';
    const props = new Map<string, string>();
    for (const p of text.split('\n')) {
      const pm = /^\s+(.+?) \(\d+\):\s*(.*)$/.exec(p);
      if (pm) props.set(pm[1]!, pm[2]!);
    }
    if (!props.has('libinput Accel Speed')) continue; // not a libinput pointer
    out.push({ id: id!, name: name!, touchpad: props.has('libinput Tapping Enabled'), props });
  }
  return out;
}

const setProp = (d: Device, prop: string, ...values: (string | number)[]) =>
  d.props.has(prop) ? run('xinput', ['set-prop', d.id, prop, ...values.map(String)], 3000) : Promise.resolve(null);

/** libinput's acceleration profile as a list of flags: adaptive, flat[, custom]. */
function profileFlags(d: Device, flat: boolean): string[] {
  const n = (d.props.get('libinput Accel Profiles Available') ?? '1, 1').split(',').length;
  return Array.from({ length: n }, (_, i) => (i === (flat ? 1 : 0) ? '1' : '0'));
}

async function applyPointers(s: Settings): Promise<void> {
  if (!isX11Session() || useFakes) return;
  void reapplyPointerRotation(); // a pointer plugged in while the screen is rotated
  const list = await devices();
  for (const d of list) {
    const m = d.touchpad ? s.input.touchpad : s.input.mouse;
    await setProp(d, 'libinput Accel Speed', m.speed.toFixed(2));
    await setProp(d, 'libinput Natural Scrolling Enabled', m.natural ? 1 : 0);
    if (d.touchpad) {
      const t = s.input.touchpad;
      await setProp(d, 'libinput Tapping Enabled', t.tap ? 1 : 0);
      await setProp(d, 'libinput Disable While Typing Enabled', t.disableWhileTyping ? 1 : 0);
      // click method: bottom-right corner area, or two fingers
      await setProp(d, 'libinput Click Method Enabled', t.twoFingerClick ? 0 : 1, t.twoFingerClick ? 1 : 0);
    } else {
      const mm = s.input.mouse;
      await setProp(d, 'libinput Accel Profile Enabled', ...profileFlags(d, mm.flat));
      await setProp(d, 'libinput Left Handed Enabled', mm.leftHanded ? 1 : 0);
    }
  }
  const touchpad = list.some((d) => d.touchpad);
  const mouse = list.some((d) => !d.touchpad);
  if (touchpad !== state.get().touchpad || mouse !== state.get().mouse) state.set({ ...state.get(), touchpad, mouse });
}

// ------------------------------------------------------------------ keyboard backlight

function findKbdBacklight(): { name: string; max: number; value: number } | null {
  if (useFakes) return null;
  try {
    for (const name of readdirSync('/sys/class/leds')) {
      if (!name.includes('kbd_backlight')) continue;
      const dir = path.join('/sys/class/leds', name);
      const max = Number(readFileSync(path.join(dir, 'max_brightness'), 'utf8'));
      const value = Number(readFileSync(path.join(dir, 'brightness'), 'utf8'));
      if (max > 0) return { name, max, value };
    }
  } catch {
    // no LEDs
  }
  return null;
}

async function setKbdBacklight(v: number): Promise<boolean> {
  const kb = state.get().kbdBacklight;
  if (!kb) return false;
  const raw = Math.round(clamp(v, 0, 1) * kb.max);
  const bus = await getSystemBus();
  if (!bus) return false;
  try {
    await call(bus, LOGIND, '/org/freedesktop/login1/session/auto', `${LOGIND}.Session`, 'SetBrightness', 'ssu', ['leds', kb.name, raw]);
    state.set({ ...state.get(), kbdBacklight: { ...kb, value: raw } });
    return true;
  } catch (e) {
    console.error('[input] keyboard backlight:', (e as Error).message);
    return false;
  }
}

// ------------------------------------------------------------------ start

export function startInput(): void {
  const s = getSettings();
  state.set({ ...state.get(), kbdBacklight: findKbdBacklight(), mouse: useFakes, touchpad: useFakes });
  void applyKeyboard(s);
  void applyRepeat(s);
  void applyNumlock(s.input.keyboard.numlock);
  void applyAccessKeys(s);
  void applyPointers(s);
  publishLayout();

  onSettingsChange((n, p) => {
    if (!same(xkbArgs(n), xkbArgs(p))) void applyKeyboard(n);
    else if (!same(n.keyboard, p.keyboard)) publishLayout();
    const kn = n.input.keyboard;
    const kp = p.input.keyboard;
    if (kn.repeatDelay !== kp.repeatDelay || kn.repeatRate !== kp.repeatRate) void applyRepeat(n);
    if (kn.numlock !== kp.numlock) void applyNumlock(kn.numlock);
    const acc = (x: Settings) => [x.accessibility.stickyKeys, x.accessibility.slowKeys, x.accessibility.slowKeysDelay, x.accessibility.bounceKeys, x.accessibility.bounceKeysDelay];
    if (!same(acc(n), acc(p))) void applyAccessKeys(n);
    if (!same(n.input.mouse, p.input.mouse) || !same(n.input.touchpad, p.input.touchpad)) void applyPointers(n);
  });

  // the active layout, from XKB (keys, the indicator's menu, setxkbmap all count)
  void getX11().then(async (x) => {
    if (!x) return;
    activeGroup = (await x.keyboardGroup()) ?? 0;
    publishLayout();
    x.onKeyboardGroup((g) => {
      activeGroup = g;
      publishLayout();
    });
  });

  // a mouse or keyboard plugged in: its settings again (X resets new devices)
  if (!useFakes && existsSync('/dev/input')) {
    const again = debounce(() => {
      const cur = getSettings();
      void applyPointers(cur);
      void applyRepeat(cur);
      void applyKeyboard(cur);
    }, 1500);
    try {
      watch('/dev/input', again);
    } catch (e) {
      console.error('[input] cannot watch /dev/input:', e);
    }
  }

  handle('input:setLayout', async (_e, i) => {
    if (!isNum(i)) return false;
    const x = await getX11();
    x?.setKeyboardGroup(Math.round(clamp(i, 0, 3)));
    if (!x) {
      activeGroup = Math.round(clamp(i, 0, 3));
      publishLayout();
    }
    return true;
  });
  handle('input:setKbdBacklight', (_e, v) => (isNum(v) ? setKbdBacklight(v) : false));
}
