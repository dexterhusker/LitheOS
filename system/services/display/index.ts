import { BrowserWindow, screen } from 'electron';
import { existsSync } from 'node:fs';
import { translate } from '../../../shared/i18n';
import type { AdminResult, DisplayMode, DisplayOutput, DisplayState } from '../../../shared/ipc';
import { SETTINGS, type OutputLayout, type Settings } from '../../../shared/settingsSchema';
import { inPeriod, minutesOf } from '../../../shared/sun';
import { call, getSystemBus, onSignals } from '../../dbus';
import { debounce, findExecutable, HOME, run, useFakes } from '../../env';
import { clamp, handle, isNum, on, senderWindow, topic } from '../../hub';
import { pickFiles } from '../../surfaces/filePicker';
import { appWebPreferences, loadPage } from '../../pages';
import { showDialog } from '../../surfaces/popups';
import { isX11Session } from '../../x11';
import { adminHelper } from '../admin';
import { isDaytime, onSunChange } from '../daylight';
import { getGpus } from '../graphics';
import { setScreenBrightness } from '../power';
import { getSettings, onSettingsChange, updateSettings } from '../settings';
import { syncPointerRotation } from './pointers';

/**
 * Screens (Settings → System → Display), all through xrandr:
 *  - every output with its modes and refresh rates, the monitor's name (EDID), position,
 *    rotation; an arrangement is applied in one xrandr call, then kept only if the user
 *    confirms within 15 s (else put back). Arrangements are remembered per set of monitors
 *    (their EDIDs) and applied again when that set is plugged in.
 *  - night light: a warm colour through xrandr's gamma, on a schedule (sunset to sunrise from
 *    the time zone's place, or chosen hours), changed smoothly;
 *  - external monitors' brightness over DDC/CI (ddcutil); auto-brightness from an ambient
 *    light sensor (iio-sensor-proxy, D-Bus);
 *  - variable refresh rate: an xorg.conf.d file (lithe-admin), used after a restart.
 */

const EMPTY: DisplayState = {
  outputs: [],
  ddc: [],
  vrr: { supported: false, driver: null, restartNeeded: false },
  ambientLight: false,
  nightLightActive: false,
};
const state = topic<DisplayState>('monitors', EMPTY);
const set = (patch: Partial<DisplayState>) => state.set({ ...state.get(), ...patch });

const ROTATIONS: Record<string, OutputLayout['rotation']> = { normal: 0, left: 90, inverted: 180, right: 270 };
const ROTATE_ARG: Record<number, string> = { 0: 'normal', 90: 'left', 180: 'inverted', 270: 'right' };

// ------------------------------------------------------------------ reading

/** The monitor's name and identity from its EDID (hex as xrandr --prop prints it). */
export function parseEdid(hex: string): { name: string | null; id: string | null } {
  const b = Buffer.from(hex.replace(/\s+/g, ''), 'hex');
  if (b.length < 128) return { name: null, id: null };
  let name: string | null = null;
  for (let off = 54; off <= 108; off += 18) {
    if (b[off] === 0 && b[off + 1] === 0 && b[off + 3] === 0xfc) {
      name = b
        .subarray(off + 5, off + 18)
        .toString('latin1')
        .replace(/\n[\s\S]*$/, '')
        .trim();
    }
  }
  const maker = b.readUInt16BE(8);
  const letters = String.fromCharCode(64 + ((maker >> 10) & 31), 64 + ((maker >> 5) & 31), 64 + (maker & 31));
  const id = `${letters}-${b.readUInt16LE(10).toString(16)}-${b.readUInt32LE(12).toString(16)}`;
  return { name: name || null, id };
}

/** All outputs from `xrandr --prop`. */
export function parseXrandrProp(text: string): DisplayOutput[] {
  const outs: DisplayOutput[] = [];
  let cur: DisplayOutput | null = null;
  let edid: string | null = null;
  const finish = () => {
    if (cur && edid !== null) {
      const e = parseEdid(edid);
      if (e.name) cur.label = e.name;
      cur.edidId = e.id;
    }
    edid = null;
  };
  for (const line of text.split('\n')) {
    const head = /^(\S+) (connected|disconnected)( primary)?(?: (\d+)x(\d+)\+(\d+)\+(\d+))?(?: (normal|left|inverted|right))?/.exec(line);
    if (head) {
      finish();
      const mm = /(\d+)mm x (\d+)mm/.exec(line);
      cur = {
        name: head[1]!,
        label: head[1]!,
        edidId: null,
        connected: head[2] === 'connected',
        enabled: !!head[4],
        primary: !!head[3],
        builtin: /^(eDP|LVDS|DSI)/i.test(head[1]!),
        x: Number(head[6] ?? 0),
        y: Number(head[7] ?? 0),
        width: Number(head[4] ?? 0),
        height: Number(head[5] ?? 0),
        rotation: ROTATIONS[head[8] ?? 'normal'] ?? 0,
        mode: null,
        rate: null,
        modes: [],
        mmWidth: Number(mm?.[1] ?? 0),
        mmHeight: Number(mm?.[2] ?? 0),
      };
      outs.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^\tEDID:/.test(line)) {
      edid = '';
      continue;
    }
    if (edid !== null) {
      const hex = /^\t\t([0-9a-f]+)\s*$/.exec(line);
      if (hex) {
        edid += hex[1];
        continue;
      }
      finish();
    }
    const m = /^ {2,3}(\d+)x(\d+)(i?)\S*\s+(.*)$/.exec(line);
    if (!m) continue;
    const size = `${m[1]}x${m[2]}${m[3]}`;
    const mode: DisplayMode = cur.modes.find((x) => x.size === size) ?? { size, width: Number(m[1]), height: Number(m[2]), rates: [], preferred: false };
    if (!cur.modes.includes(mode)) cur.modes.push(mode);
    for (const tok of m[4]!.trim().split(/\s+/)) {
      const r = /^([\d.]+)(\*?)(\+?)$/.exec(tok);
      if (!r) continue;
      const rate = Number(r[1]);
      if (!mode.rates.includes(rate)) mode.rates.push(rate);
      if (r[2] === '*') {
        cur.mode = size;
        cur.rate = rate;
      }
      if (r[3] === '+') mode.preferred = true;
    }
  }
  finish();
  for (const o of outs) for (const md of o.modes) md.rates.sort((a, b) => b - a);
  return outs;
}

const FAKE: DisplayOutput[] = [
  {
    name: 'eDP-1', label: 'Built-in Display', edidId: 'BOE-1', connected: true, enabled: true, primary: true, builtin: true,
    x: 0, y: 0, width: 1920, height: 1080, rotation: 0, mode: '1920x1080', rate: 60, mmWidth: 344, mmHeight: 194,
    modes: [
      { size: '1920x1080', width: 1920, height: 1080, rates: [60, 48], preferred: true },
      { size: '1600x900', width: 1600, height: 900, rates: [60], preferred: false },
      { size: '1280x720', width: 1280, height: 720, rates: [60], preferred: false },
    ],
  },
  {
    name: 'HDMI-1', label: 'LG ULTRAGEAR', edidId: 'GSM-5b7f-1', connected: true, enabled: true, primary: false, builtin: false,
    x: 1920, y: 0, width: 2560, height: 1440, rotation: 0, mode: '2560x1440', rate: 143.97, mmWidth: 597, mmHeight: 336,
    modes: [
      { size: '2560x1440', width: 2560, height: 1440, rates: [143.97, 120, 99.95, 59.95], preferred: true },
      { size: '1920x1080', width: 1920, height: 1080, rates: [143.85, 119.88, 60, 59.94, 50], preferred: false },
      { size: '1280x720', width: 1280, height: 720, rates: [60, 50], preferred: false },
    ],
  },
];
let fake = structuredClone(FAKE);

async function readOutputs(): Promise<DisplayOutput[]> {
  if (useFakes) return structuredClone(fake);
  if (!isX11Session()) return [];
  const out = await run('xrandr', ['--prop'], 6000);
  return out ? parseXrandrProp(out) : state.get().outputs;
}

async function refresh(): Promise<void> {
  set({ outputs: await readOutputs() });
  // absolute pointers turn with the picture, and back (a revert, a change made elsewhere)
  await syncPointerRotation(state.get().outputs);
}

// ------------------------------------------------------------------ arranging

/** The set of connected monitors (what arrangements are remembered by). */
const monitorSet = (outs: DisplayOutput[]) =>
  outs
    .filter((o) => o.connected)
    .map((o) => o.edidId ?? o.name)
    .sort()
    .join('|');

/** The arrangement now, as settings store it. */
function currentLayout(outs: DisplayOutput[]): OutputLayout[] {
  const saved = getSettings().display.layouts[monitorSet(outs)] ?? [];
  return outs
    .filter((o) => o.connected)
    .map((o) => ({
      name: o.name,
      enabled: o.enabled,
      mode: o.mode ?? o.modes.find((m) => m.preferred)?.size ?? o.modes[0]?.size ?? '1024x768',
      rate: o.rate ?? 0,
      x: o.x,
      y: o.y,
      rotation: o.rotation,
      primary: o.primary,
      underscan: saved.find((s) => s.name === o.name)?.underscan ?? 0,
    }));
}

/** Outputs that have an underscan transform now: only they need it taken away. */
const transformed = new Set<string>();

/** xrandr's arguments for an arrangement. */
export function xrandrArgs(layout: OutputLayout[], outs: DisplayOutput[]): string[] {
  const args: string[] = [];
  const saved = getSettings().display.layouts[monitorSet(outs)] ?? [];
  for (const l of layout) {
    const o = outs.find((x) => x.name === l.name);
    if (!o?.connected) continue;
    args.push('--output', l.name);
    if (!l.enabled) {
      args.push('--off');
      continue;
    }
    args.push('--mode', l.mode);
    if (l.rate) args.push('--rate', l.rate.toFixed(2));
    args.push('--pos', `${l.x}x${l.y}`, '--rotate', ROTATE_ARG[l.rotation] ?? 'normal');
    if (l.primary) args.push('--primary');
    // underscan (TVs): the picture drawn a little smaller, centred
    if (l.underscan > 0) {
      const k = 1 + l.underscan / 100;
      const [w, h] = l.mode.split('x').map((n) => parseInt(n, 10));
      const dx = Math.round(((w ?? 0) * (k - 1)) / 2);
      const dy = Math.round(((h ?? 0) * (k - 1)) / 2);
      args.push('--transform', `${k.toFixed(3)},0,-${dx},0,${k.toFixed(3)},-${dy},0,0,1`);
    } else if (transformed.has(l.name) || saved.some((s) => s.name === l.name && s.underscan > 0)) args.push('--transform', 'none');
  }
  return args;
}

async function applyLayout(layout: OutputLayout[]): Promise<boolean> {
  const outs = state.get().outputs;
  if (!layout.some((l) => l.enabled)) return false; // never every screen off
  if (useFakes) {
    for (const l of layout) {
      const o = fake.find((x) => x.name === l.name);
      if (!o) continue;
      const [w, h] = l.mode.split('x').map((n) => parseInt(n, 10));
      const turned = l.rotation === 90 || l.rotation === 270;
      Object.assign(o, { enabled: l.enabled, mode: l.mode, rate: l.rate || o.modes.find((m) => m.size === l.mode)?.rates[0] || 60, x: l.x, y: l.y, rotation: l.rotation, primary: l.primary, width: turned ? h : w, height: turned ? w : h });
    }
    await new Promise((r) => setTimeout(r, 250));
    await refresh();
    return true;
  }
  const ok = (await run('xrandr', xrandrArgs(layout, outs), 15_000)) !== null;
  if (ok) {
    for (const l of layout) {
      if (l.enabled && l.underscan > 0) transformed.add(l.name);
      else transformed.delete(l.name);
    }
  }
  await refresh();
  void applyNightLight(true);
  return ok;
}

function remember(layout: OutputLayout[]): void {
  const outs = state.get().outputs;
  const key = monitorSet(outs);
  const primary = layout.find((l) => l.primary && l.enabled) ?? layout.find((l) => l.enabled);
  updateSettings({
    display: {
      layouts: { ...getSettings().display.layouts, [key]: layout },
      // the single-screen setting of M3, kept in step
      mode: primary && /^\d+x\d+$/.test(primary.mode) ? primary.mode : null,
    },
  });
}

let trying = false;
/** Tries an arrangement; it stays only if the user confirms it in time. */
async function tryLayout(layout: OutputLayout[]): Promise<'kept' | 'reverted' | 'failed'> {
  if (trying) return 'failed';
  trying = true;
  try {
    const before = currentLayout(state.get().outputs);
    if (!(await applyLayout(layout))) {
      await applyLayout(before);
      return 'failed';
    }
    const lang = getSettings().language;
    const keep = await showDialog({
      kind: 'confirm',
      title: translate(lang, 'settings.display.keep.title'),
      message: translate(lang, 'settings.display.keep.message', { seconds: 15 }),
      confirmLabel: translate(lang, 'settings.display.keep.confirm'),
      cancelLabel: translate(lang, 'settings.display.keep.revert'),
      timeoutMs: 15_000,
    });
    if (keep === true) {
      remember(layout);
      return 'kept';
    }
    await applyLayout(before);
    return 'reverted';
  } finally {
    trying = false;
  }
}

/** The remembered arrangement for the monitors connected now, if it isn't the current one. */
async function restoreLayout(): Promise<void> {
  if (trying) return;
  const outs = state.get().outputs;
  const saved = getSettings().display.layouts[monitorSet(outs)];
  if (saved) {
    const cur = currentLayout(outs);
    const differs = saved.some((s) => {
      const c = cur.find((x) => x.name === s.name);
      return !c || c.enabled !== s.enabled || (s.enabled && (c.mode !== s.mode || c.x !== s.x || c.y !== s.y || c.rotation !== s.rotation || (s.rate && Math.abs(c.rate - s.rate) > 0.05) || s.underscan > 0));
    });
    if (differs) await applyLayout(saved);
    return;
  }
  // M3 kept only a resolution for the single screen
  const mode = getSettings().display.mode;
  const primary = outs.find((o) => o.primary && o.enabled) ?? outs.find((o) => o.enabled);
  if (mode && primary && primary.mode !== mode && primary.modes.some((m) => m.size === mode)) {
    await applyLayout(currentLayout(outs).map((l) => (l.name === primary.name ? { ...l, mode, rate: 0 } : l)));
  }
}

// ------------------------------------------------------------------ games: the highest refresh rate

/** The arrangement before a game raised the refresh rate (null: not raised). */
let beforeBoost: OutputLayout[] | null = null;

/**
 * While a game runs (services/gaming): each screen (or the main one) at the highest refresh
 * rate of its current resolution; back to how it was afterwards. No confirmation: those rates
 * are ones the screen itself offers.
 */
export async function boostRefresh(on: boolean, primaryOnly: boolean): Promise<void> {
  if (trying) return;
  const outs = state.get().outputs;
  if (on && !beforeBoost) {
    const cur = currentLayout(outs);
    const boosted = cur.map((l) => {
      const o = outs.find((x) => x.name === l.name);
      if (!l.enabled || !o || (primaryOnly && !l.primary)) return l;
      const best = o.modes.find((m) => m.size === l.mode)?.rates[0];
      return best && best > l.rate + 0.5 ? { ...l, rate: best } : l;
    });
    if (JSON.stringify(boosted) === JSON.stringify(cur)) return;
    beforeBoost = cur;
    await applyLayout(boosted);
  } else if (!on && beforeBoost) {
    const back = beforeBoost;
    beforeBoost = null;
    await applyLayout(back);
  }
}

// ------------------------------------------------------------------ identify

let identifyWins: BrowserWindow[] = [];
function identify(): void {
  for (const w of identifyWins) if (!w.isDestroyed()) w.destroy();
  identifyWins = [];
  const outs = state.get().outputs.filter((o) => o.enabled);
  outs.forEach((o, i) => {
    const w = new BrowserWindow({
      type: 'notification',
      x: o.x + Math.round(o.width / 2) - 110,
      y: o.y + Math.round(o.height / 2) - 90,
      width: 220,
      height: 180,
      frame: false,
      show: false,
      focusable: false,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: appWebPreferences(),
    });
    w.setTitle('Lithe Identify');
    w.once('ready-to-show', () => w.showInactive());
    loadPage(w, 'identify', encodeURIComponent(`${i + 1}:${o.label}`));
    identifyWins.push(w);
  });
  setTimeout(() => {
    for (const w of identifyWins) if (!w.isDestroyed()) w.destroy();
    identifyWins = [];
  }, 3500);
}

// ------------------------------------------------------------------ night light

/** RGB multipliers (0-1) of a colour temperature (Tanner Helland's fit of blackbody colours). */
export function kelvinToRgb(k: number): [number, number, number] {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v: number) => Math.min(1, Math.max(0.05, v / 255));
  return [c(r), c(g), c(b)];
}

/** Should night light be on now (its schedule)? */
function nightWanted(s: Settings, now = new Date()): boolean {
  const n = s.display.nightLight;
  if (!n.enabled) return false;
  if (n.schedule === 'always') return true;
  if (n.schedule === 'sunset') return !isDaytime(now);
  return inPeriod(now, n.from, n.to);
}

let shownTemp = 6500;
let fadeTimer: NodeJS.Timeout | null = null;

async function setGamma(temp: number): Promise<void> {
  shownTemp = temp;
  if (useFakes || !isX11Session()) return;
  const [r, g, b] = kelvinToRgb(temp);
  const gamma = temp >= 6500 ? '1:1:1' : `${r.toFixed(3)}:${g.toFixed(3)}:${b.toFixed(3)}`;
  for (const o of state.get().outputs.filter((x) => x.enabled)) {
    await run('xrandr', ['--output', o.name, '--gamma', gamma], 4000);
  }
}

/**
 * Brings the screen to the temperature night light wants now: at once (start, a new screen),
 * or over about a minute when the schedule turns it on or off (a timer only while fading).
 */
async function applyNightLight(now = false): Promise<void> {
  const s = getSettings();
  const want = nightWanted(s) ? s.display.nightLight.temperature : 6500;
  set({ nightLightActive: want < 6500 });
  if (fadeTimer) clearInterval(fadeTimer);
  fadeTimer = null;
  if (now || Math.abs(want - shownTemp) < 200) return setGamma(want);
  const steps = 30;
  const from = shownTemp;
  let i = 0;
  fadeTimer = setInterval(() => {
    i += 1;
    void setGamma(Math.round(from + ((want - from) * i) / steps));
    if (i >= steps && fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
  }, 2000);
}

/** Timers to the next change of a "custom hours" schedule (not polled). */
let customTimer: NodeJS.Timeout | null = null;
function scheduleCustom(): void {
  if (customTimer) clearTimeout(customTimer);
  customTimer = null;
  const n = getSettings().display.nightLight;
  if (!n.enabled || n.schedule !== 'custom') return;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const next = [minutesOf(n.from), minutesOf(n.to)].map((m) => (m > mins ? m - mins : m + 1440 - mins)).sort((a, b) => a - b)[0]!;
  customTimer = setTimeout(() => {
    void applyNightLight();
    scheduleCustom();
  }, next * 60_000 - now.getSeconds() * 1000 + 500);
}

// ------------------------------------------------------------------ DDC/CI brightness

async function readDdc(): Promise<void> {
  if (useFakes) {
    set({ ddc: [{ id: 1, label: 'LG ULTRAGEAR', value: 70, max: 100 }] });
    return;
  }
  if (!findExecutable('ddcutil')) return;
  const out = (await run('ddcutil', ['detect', '--brief'], 20_000)) ?? '';
  const list: DisplayState['ddc'] = [];
  for (const block of out.split(/\n(?=Display \d+)/)) {
    const id = /^Display (\d+)/.exec(block)?.[1];
    if (!id) continue;
    const label = /Monitor:\s+[^:]*:([^:\n]+)/.exec(block)?.[1]?.trim() ?? `Display ${id}`;
    const v = (await run('ddcutil', ['--display', id, 'getvcp', '10', '--brief'], 8000)) ?? '';
    const m = /VCP 10 C (\d+) (\d+)/.exec(v);
    if (m) list.push({ id: Number(id), label, value: Number(m[1]), max: Number(m[2]) || 100 });
  }
  set({ ddc: list });
}

const ddcPending = new Map<number, number>();
const ddcBusy = new Set<number>();
async function setDdc(id: number, value: number): Promise<boolean> {
  const d = state.get().ddc.find((x) => x.id === id);
  if (!d) return false;
  const raw = Math.round(clamp(value, 0, 1) * d.max);
  set({ ddc: state.get().ddc.map((x) => (x.id === id ? { ...x, value: raw } : x)) });
  if (useFakes) return true;
  // DDC/CI is slow (a fraction of a second per change): send only the latest value
  ddcPending.set(id, raw);
  if (ddcBusy.has(id)) return true;
  ddcBusy.add(id);
  while (ddcPending.has(id)) {
    const v = ddcPending.get(id)!;
    ddcPending.delete(id);
    await run('ddcutil', ['--display', String(id), 'setvcp', '10', String(v)], 8000);
  }
  ddcBusy.delete(id);
  return true;
}

// ------------------------------------------------------------------ auto-brightness

const SENSOR = 'net.hadess.SensorProxy';
async function startAmbientLight(): Promise<void> {
  if (useFakes) return;
  const bus = await getSystemBus();
  if (!bus) return;
  let has = false;
  try {
    const [v] = await call(bus, SENSOR, '/net/hadess/SensorProxy', 'org.freedesktop.DBus.Properties', 'Get', 'ss', [SENSOR, 'HasAmbientLight']);
    has = !!(v as { value?: unknown })?.value;
  } catch {
    return; // no iio-sensor-proxy
  }
  set({ ambientLight: has });
  if (!has) return;
  let claimed = false;
  const sync = async () => {
    const want = getSettings().display.autoBrightness;
    if (want === claimed) return;
    claimed = want;
    await call(bus, SENSOR, '/net/hadess/SensorProxy', SENSOR, want ? 'ClaimLight' : 'ReleaseLight').catch(() => undefined);
  };
  await sync();
  onSettingsChange((s, p) => {
    if (s.display.autoBrightness !== p.display.autoBrightness) void sync();
  });
  // the light level, as it changes: dim room → dim screen (never below 15 %)
  await onSignals(
    bus,
    `type='signal',sender='${SENSOR}',interface='org.freedesktop.DBus.Properties'`,
    () => true,
    (m) => {
      if (!claimed) return;
      const changed = (m.body?.[1] ?? {}) as Record<string, { value?: unknown }>;
      const lux = Number(changed.LightLevel?.value);
      if (!Number.isFinite(lux)) return;
      setScreenBrightness(clamp(0.15 + Math.log10(1 + lux) / 3, 0.15, 1));
    }
  ).catch(() => undefined);
}

// ------------------------------------------------------------------ variable refresh rate

const VRR_FILE = '/etc/X11/xorg.conf.d/20-lithe-vrr.conf';

function vrrState(): DisplayState['vrr'] {
  const driver = getGpus().map((g) => g.driver).find((d) => d === 'amdgpu' || d === 'i915' || d === 'xe') ?? null;
  const written = existsSync(VRR_FILE);
  return { supported: !!driver || useFakes, driver: driver ?? (useFakes ? 'amdgpu' : null), restartNeeded: written !== getSettings().display.vrr };
}

async function setVrr(on: boolean): Promise<AdminResult> {
  const v = vrrState();
  if (!v.supported) return { ok: false, error: 'failed' };
  // amdgpu has its own X driver; Intel cards use modesetting
  const driver = v.driver === 'amdgpu' ? 'amdgpu' : 'modesetting';
  const conf = `# Written by LitheOS (Settings → Display → Variable refresh rate)\nSection "Device"\n  Identifier "LitheVRR"\n  Driver "${driver}"\n  Option "VariableRefresh" "true"\nEndSection\n`;
  const r = on
    ? await adminHelper(['write-conf', 'xorg-vrr'], 'admin.reason.display', { input: conf })
    : await adminHelper(['remove-conf', 'xorg-vrr'], 'admin.reason.display');
  if (r.ok) updateSettings({ display: { vrr: on } });
  set({ vrr: { ...vrrState(), restartNeeded: true } });
  return r;
}

// ------------------------------------------------------------------ colour profiles (ICC)

/** dispwin numbers screens 1.. in the order X lists the enabled ones. */
const dispwinIndex = (name: string) => state.get().outputs.filter((o) => o.enabled).findIndex((o) => o.name === name) + 1;

/** Loads a calibration profile into a screen (Argyll's dispwin: installs it and its curves). */
async function loadIcc(name: string, parent: BrowserWindow | null): Promise<string | null> {
  const n = dispwinIndex(name);
  if (n < 1) return null;
  const lang = getSettings().language;
  const file = (await pickFiles({ mode: 'open', title: translate(lang, 'settings.dsp.icc.choose'), defaultPath: HOME, extensions: ['icc', 'icm'] }, parent))?.[0];
  if (!file) return null;
  if (useFakes) return file;
  const ok = (await run('dispwin', ['-d', String(n), '-I', file], 20_000)) !== null;
  return ok ? file : null;
}

async function clearIcc(name: string): Promise<boolean> {
  const n = dispwinIndex(name);
  if (n < 1) return false;
  if (useFakes) return true;
  return (await run('dispwin', ['-d', String(n), '-c'], 10_000)) !== null;
}

// ------------------------------------------------------------------ start

export function startDisplay(): void {
  void refresh().then(async () => {
    await restoreLayout();
    await applyNightLight(true);
    set({ vrr: vrrState() });
  });
  void readDdc();
  void startAmbientLight();
  scheduleCustom();
  onSunChange(() => void applyNightLight());

  // a screen plugged in or out, a resolution changed elsewhere
  const changed = debounce(async () => {
    await refresh();
    await restoreLayout();
    void applyNightLight(true);
    void readDdc();
  }, 700);
  screen.on('display-added', changed);
  screen.on('display-removed', changed);
  screen.on('display-metrics-changed', debounce(() => void refresh(), 400));

  onSettingsChange((s, p) => {
    if (JSON.stringify(s.display.nightLight) !== JSON.stringify(p.display.nightLight)) {
      scheduleCustom();
      // dragging the temperature: straight there
      void applyNightLight(s.display.nightLight.temperature !== p.display.nightLight.temperature);
    }
  });

  handle('monitors:apply', (_e, layout) => {
    const l = (Array.isArray(layout) ? layout : []) as unknown[];
    const valid = updateCheck(l);
    return valid ? tryLayout(valid) : 'failed';
  });
  on('monitors:identify', () => identify());
  handle('monitors:ddc', (_e, id, v) => (isNum(id) && isNum(v) ? setDdc(id, v) : false));
  handle('monitors:vrr', (_e, v) => setVrr(v === true));
  handle('monitors:loadIcc', async (e, name) => (typeof name === 'string' ? loadIcc(name, senderWindow(e)) : null));
  handle('monitors:clearIcc', (_e, name) => (typeof name === 'string' ? clearIcc(name) : false));
}

/** The page's arrangement, checked like settings are (only known outputs and modes). */
function updateCheck(list: unknown[]): OutputLayout[] | null {
  // the settings schema validates each output
  const merged = SETTINGS.merge(getSettings(), { display: { layouts: { check: list } } });
  const out = merged.display.layouts.check;
  if (!out?.length) return null;
  const outs = state.get().outputs;
  return out.every((l) => outs.find((o) => o.name === l.name)?.modes.some((m) => m.size === l.mode) || !l.enabled) ? out : null;
}
