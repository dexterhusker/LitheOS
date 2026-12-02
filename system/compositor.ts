import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findExecutable, run, spawnDetached } from './env';
import { isX11Session } from './x11';
import type { Settings } from '../shared/settingsSchema';
import { RADII, glassBlur } from '../shared/theme/radii';

/**
 * picom (the compositor) makes see-through windows possible: rounded corners, glass.
 * A window can only become see-through if picom is already running when it is created, so
 * the shell waits for it at start-up (the session starts picom just before LitheOS).
 * Without a compositor (the WSL dev screen) everything still works, with square edges.
 *
 * The session picks picom's renderer (GPU "glx" when OpenGL is accelerated, else CPU
 * "xrender"); Settings → System → Graphics can choose one, and LitheOS then restarts picom
 * with it (windows stay see-through: they were created while a compositor ran).
 */

let compositing = false;
let backend: 'glx' | 'xrender' | null = null;

export const isCompositing = (): boolean => compositing;

/** The renderer picom runs with now (null: no compositor). */
export const compositorBackend = (): 'glx' | 'xrender' | null => (compositing ? backend : null);

function picomRunning(): boolean {
  try {
    // picom owns a window named "picom" while it runs.
    const out = execFileSync('xwininfo', ['-root', '-children'], { timeout: 1500 }).toString();
    return /"picom"/.test(out);
  } catch {
    return false;
  }
}

/** What the session chose (same test as lithe-session): GPU when OpenGL is accelerated. */
async function autoBackend(): Promise<'glx' | 'xrender'> {
  if (!findExecutable('glxinfo')) return 'xrender';
  const out = (await run('glxinfo', ['-B'], 5000)) ?? '';
  return /Accelerated: yes/.test(out) ? 'glx' : 'xrender';
}

export async function waitForCompositor(timeoutMs = 5000): Promise<boolean> {
  if (!isX11Session()) return false;
  const until = Date.now() + timeoutMs;
  // The session tells us whether picom is coming; without that hint, only check once.
  const expected = process.env.LITHE_COMPOSITOR === '1';
  do {
    if (picomRunning()) {
      await new Promise((r) => setTimeout(r, 250)); // let it finish taking over the screen
      compositing = true;
      backend ??= await autoBackend();
      return true;
    }
    if (!expected) return false;
    await new Promise((r) => setTimeout(r, 150));
  } while (Date.now() < until);
  return false;
}

/** picom's settings file as the session started it (dev mode downloads its own copy). */
function sourceConfig(): string | null {
  for (const p of [process.env.LITHE_PICOM_CONF, '/tmp/lithe-picom.conf', '/etc/lithe/picom.conf']) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

async function inVm(): Promise<boolean> {
  return ((await run('systemd-detect-virt', ['--vm'], 3000)) ?? 'none').trim() !== 'none';
}

/** What picom's look depends on (Settings: renderer, vsync, corners, glass, motion, games). */
export interface PicomLook {
  renderer: 'auto' | 'glx' | 'xrender';
  vsync: boolean;
  /** Corner radius of other apps' windows, screen pixels. */
  radius: number;
  /** Blur behind see-through surfaces (glx only): 0 = none, else picom's strength 1-10. */
  blur: number;
  fading: boolean;
  /** Full-screen windows (games) skip the compositor. */
  unredirect: boolean;
}

let lastLook: PicomLook | null = null;
let lastText = '';
let applying: Promise<boolean> = Promise.resolve(true);

/** Our options, written over the template's (the template keeps shadows and exclusions). */
function render(template: string, b: 'glx' | 'xrender', damage: boolean, look: PicomLook): string {
  const set = (text: string, key: string, value: string) => {
    const re = new RegExp(`^${key} = .*$`, 'm');
    return re.test(text) ? text.replace(re, `${key} = ${value};`) : `${text}\n${key} = ${value};`;
  };
  let t = template;
  t = set(t, 'backend', `"${b}"`);
  t = set(t, 'use-damage', String(damage));
  t = set(t, 'vsync', String(look.vsync));
  t = set(t, 'corner-radius', String(look.radius));
  t = set(t, 'fading', String(look.fading));
  t = set(t, 'unredir-if-possible', String(look.unredirect));
  if (b === 'glx' && look.blur > 0) {
    // Only LitheOS's own see-through surfaces (dock, top bar, popups): blurring every
    // window would cost GPU time for nothing (other apps are opaque).
    t += `
blur-method = "dual_kawase";
blur-strength = ${look.blur};
blur-background = true;
blur-background-frame = false;
blur-background-exclude = [
  "window_type = 'desktop'",
  "_NET_WM_STATE@[*] = '_NET_WM_STATE_FULLSCREEN'",
  "class_i != 'litheos'"
];
`;
  }
  return t;
}

/**
 * Restarts picom with the chosen look ('auto' renderer: the session's choice). If the GPU
 * renderer doesn't start (no working OpenGL), falls back to the CPU one; false then. Calls
 * that would write the same configuration again do nothing.
 */
export function applyCompositor(look: PicomLook): Promise<boolean> {
  lastLook = look;
  applying = applying.then(() => (lastLook === look ? restart(look) : true));
  return applying;
}

async function restart(look: PicomLook): Promise<boolean> {
  if (!isX11Session() || process.env.LITHE_COMPOSITOR !== '1' || !findExecutable('picom')) return false;
  const src = sourceConfig();
  if (!src) return false;
  const want = look.renderer === 'auto' ? await autoBackend() : look.renderer;
  const damage = !(await inVm()); // VMSVGA reports damage wrongly
  const start = async (b: 'glx' | 'xrender') => {
    const conf = render(readFileSync(src, 'utf8'), b, damage, look);
    if (conf === lastText && picomRunning()) return true;
    const out = path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'lithe-picom-live.conf');
    writeFileSync(out, conf);
    await run('pkill', ['-x', 'picom'], 3000);
    for (let i = 0; i < 20 && picomRunning(); i += 1) await new Promise((r) => setTimeout(r, 100));
    await spawnDetached(['picom', '--config', out]);
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      if (picomRunning()) {
        backend = b;
        lastText = conf;
        console.log(`[compositor] picom ${b}, use-damage ${damage}, blur ${b === 'glx' ? look.blur : 0}`);
        return true;
      }
    }
    return false;
  };
  if (await start(want)) return true;
  console.error(`[compositor] picom did not start with ${want}${want === 'glx' ? '; back to xrender' : ''}`);
  if (want === 'glx' && (await start('xrender'))) return false;
  backend = null;
  return false;
}

/**
 * "No compositor" (Settings → Graphics): stops the picom the session started, before any
 * window exists (windows made see-through while picom ran would turn black without it).
 */
export async function stopCompositor(): Promise<void> {
  if (!isX11Session()) return;
  await run('pkill', ['-x', 'picom'], 3000);
  for (let i = 0; i < 20 && picomRunning(); i += 1) await new Promise((r) => setTimeout(r, 100));
  compositing = false;
  backend = null;
}

/** BrowserWindow options for a shell surface that should be see-through when possible. */
export function surfaceBackground(opaqueColor: string) {
  return compositing
    ? { transparent: true, backgroundColor: '#00000000' }
    : { backgroundColor: opaqueColor };
}

/** picom's look for these settings. */
export function lookFrom(s: Settings, gaming = false): PicomLook {
  const solid = s.accessibility.reduceTransparency || s.accessibility.highContrast;
  return {
    renderer: s.graphics.compositor === 'off' ? 'auto' : s.graphics.compositor,
    vsync: s.graphics.vsync,
    radius: RADII[s.appearance.corners].window,
    blur: solid ? 0 : glassBlur(s.appearance.glass),
    fading: !s.accessibility.reduceMotion,
    unredirect: gaming && s.gaming.unredirect,
  };
}
