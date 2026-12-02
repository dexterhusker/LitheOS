import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Settings } from '../../../shared/settingsSchema';
import { CONFIG_DIR, HOME, debounce, findExecutable, run, runWithInput, setChildEnv, spawnDetached, useFakes } from '../../env';
import { handle } from '../../hub';
import { isX11Session } from '../../x11';
import { getSettings, onSettingsChange } from '../settings';
import { onAppsChange } from '../apps';
import { applySystemFrames } from './frames';

/**
 * Settings that other programs read from their own files:
 *  - openbox: window buttons on the left or right (titleLayout), where new windows go, and
 *    LitheOS's keybinds. LitheOS writes ~/.config/lithe/openbox/rc.xml from the session's
 *    rc.xml (distro/openbox/rc.xml) plus these, and openbox reloads it.
 *  - GTK apps (Firefox's dialogs, GIMP...): dark or light, cursor, icons, font, double-click
 *    time (~/.config/gtk-3.0/settings.ini and gtk-4.0; other keys in them are kept).
 *  - X resources (Xcursor, Xft): cursor and font rendering for every X app started later.
 *  - xcape: a lone tap of Super opens the launcher, or not.
 * Also lists what can be chosen: fonts, cursor themes, icon themes.
 */

const RC_OUT = path.join(CONFIG_DIR, 'openbox', 'rc.xml');
const MARK = path.join(process.env.XDG_RUNTIME_DIR || '/tmp', 'lithe-openbox-rc');

/** The rc.xml the session started openbox with (dev mode downloads its own). */
function rcSource(): string | null {
  for (const p of [process.env.LITHE_OPENBOX_RC, '/tmp/lithe-rc.xml', '/etc/lithe/openbox/rc.xml', path.join(process.cwd(), 'distro/openbox/rc.xml')]) {
    if (p && existsSync(p) && path.resolve(p) !== RC_OUT) return p;
  }
  return null;
}

/** rc.xml with the user's choices. */
export function renderRc(src: string, s: Settings): string {
  let x = src;
  x = x.replace(/<titleLayout>[^<]*<\/titleLayout>/, `<titleLayout>${s.appearance.controlsLeft ? 'CIML' : 'LIMC'}</titleLayout>`);
  const center = s.windows.placement === 'center' ? 'yes' : 'no';
  x = x.replace(/(<placement>[\s\S]*?<policy>)[^<]*(<\/policy>)/, `$1Smart$2`);
  x = x.replace(/(<placement>[\s\S]*?<center>)[^<]*(<\/center>)/, `$1${center}$2`);
  // Alt+Tab: LitheOS's own window switcher
  const switcher = `
  <keybind key="A-Tab"><action name="Execute"><command>lithe-ctl switcher next</command></action></keybind>
  <keybind key="A-S-Tab"><action name="Execute"><command>lithe-ctl switcher prev</command></action></keybind>
  <keybind key="XF86PowerOff"><action name="Execute"><command>lithe-ctl power-button</command></action></keybind>`;
  x = x.replace(/<keybind key="A-(S-)?Tab">[\s\S]*?<\/keybind>\s*/g, '');
  x = x.replace(/<keybind key="XF86PowerOff">[\s\S]*?<\/keybind>\s*/g, '');
  x = x.replace('<keyboard>', `<keyboard>${switcher}`);
  return x;
}

let lastRc = '';
async function applyOpenbox(s: Settings): Promise<void> {
  const src = rcSource();
  if (!src) return;
  const text = renderRc(readFileSync(src, 'utf8'), s);
  if (text === lastRc && existsSync(RC_OUT)) return;
  lastRc = text;
  mkdirSync(path.dirname(RC_OUT), { recursive: true });
  writeFileSync(RC_OUT, text);
  if (!isX11Session() || !findExecutable('openbox')) return;
  // openbox reloads the file it was started with. Sessions from before this file existed
  // started it with another one: replace openbox once (windows stay), then reconfigure.
  const pid = ((await run('pgrep', ['-xo', 'openbox'], 2000)) ?? '').trim();
  let marked = '';
  try {
    marked = readFileSync(MARK, 'utf8').trim();
  } catch {
    // first time in this session
  }
  const usesOurs = marked === pid || process.env.LITHE_OPENBOX_ACTIVE === RC_OUT;
  if (pid && usesOurs) await run('openbox', ['--reconfigure'], 3000);
  else {
    await spawnDetached(['openbox', '--replace', '--config-file', RC_OUT]);
    // the new openbox's pid, once it is up
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      const np = ((await run('pgrep', ['-xn', 'openbox'], 2000)) ?? '').trim();
      if (np && np !== pid) {
        writeFileSync(MARK, np);
        break;
      }
    }
  }
}

// ------------------------------------------------------------------ GTK, X resources

/** An ini file with `values` set in [Settings]; other keys are kept. */
function mergeIni(file: string, values: Record<string, string>): void {
  let lines: string[] = [];
  try {
    lines = readFileSync(file, 'utf8').split('\n');
  } catch {
    // new file
  }
  if (!lines.some((l) => l.trim() === '[Settings]')) lines = ['[Settings]', ...lines.filter((l) => l.trim())];
  for (const [k, v] of Object.entries(values)) {
    const i = lines.findIndex((l) => l.split('=')[0]!.trim() === k);
    if (i >= 0) lines[i] = `${k}=${v}`;
    else lines.splice(lines.indexOf('[Settings]') + 1, 0, `${k}=${v}`);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join('\n').trim()}\n`);
}

const HINTSTYLE = { none: 'hintnone', slight: 'hintslight', medium: 'hintmedium', full: 'hintfull' } as const;

async function applyToolkits(s: Settings): Promise<void> {
  const a = s.appearance;
  const cursorTheme = a.cursorTheme || 'Adwaita';
  const cursorSize = s.accessibility.largeText && a.cursorSize < 32 ? 32 : a.cursorSize;
  const font = `${a.font || 'Inter'} 10`;
  const common = {
    'gtk-application-prefer-dark-theme': s.theme === 'dark' ? '1' : '0',
    'gtk-icon-theme-name': a.iconTheme || 'Adwaita',
    'gtk-cursor-theme-name': cursorTheme,
    'gtk-cursor-theme-size': String(cursorSize),
    'gtk-font-name': font,
    'gtk-double-click-time': String(s.input.mouse.doubleClick),
    'gtk-enable-animations': s.accessibility.reduceMotion ? '0' : '1',
  };
  mergeIni(path.join(CONFIG_DIR, '..', 'gtk-3.0', 'settings.ini'), {
    ...common,
    'gtk-xft-antialias': a.antialias === 'none' ? '0' : '1',
    'gtk-xft-hinting': a.hinting === 'none' ? '0' : '1',
    'gtk-xft-hintstyle': HINTSTYLE[a.hinting],
    'gtk-xft-rgba': a.antialias === 'subpixel' ? 'rgb' : 'none',
  });
  mergeIni(path.join(CONFIG_DIR, '..', 'gtk-4.0', 'settings.ini'), common);
  setChildEnv('XCURSOR_THEME', cursorTheme);
  setChildEnv('XCURSOR_SIZE', String(cursorSize));
  if (!isX11Session()) return;
  const xres = [
    `Xcursor.theme: ${cursorTheme}`,
    `Xcursor.size: ${cursorSize}`,
    `Xft.antialias: ${a.antialias === 'none' ? 0 : 1}`,
    `Xft.hinting: ${a.hinting === 'none' ? 0 : 1}`,
    `Xft.hintstyle: ${HINTSTYLE[a.hinting]}`,
    `Xft.rgba: ${a.antialias === 'subpixel' ? 'rgb' : 'none'}`,
  ];
  await runWithInput('xrdb', ['-merge'], `${xres.join('\n')}\n`);
  // the desktop's own pointer (windows started from now on read the resources themselves)
  if (findExecutable('xsetroot')) void run('xsetroot', ['-xcf', cursorFile(cursorTheme), String(cursorSize)], 2000).then((r) => {
    if (r === null) void run('xsetroot', ['-cursor_name', 'left_ptr'], 2000);
  });
}

function cursorFile(theme: string): string {
  for (const dir of iconDirs()) {
    const f = path.join(dir, theme, 'cursors', 'left_ptr');
    if (existsSync(f)) return f;
  }
  return '/usr/share/icons/Adwaita/cursors/left_ptr';
}

// ------------------------------------------------------------------ xcape (lone Super)

async function applySuperKey(on: boolean): Promise<void> {
  if (!isX11Session() || !findExecutable('xcape')) return;
  await run('pkill', ['-x', 'xcape'], 2000);
  if (on) await spawnDetached(['xcape', '-e', 'Super_L=Alt_L|F1']);
}

// ------------------------------------------------------------------ what can be chosen

const iconDirs = () => [path.join(HOME, '.icons'), path.join(HOME, '.local/share/icons'), '/usr/local/share/icons', '/usr/share/icons'];

export interface LookChoices {
  fonts: string[];
  monoFonts: string[];
  cursorThemes: string[];
  iconThemes: string[];
}

async function fontFamilies(mono: boolean): Promise<string[]> {
  if (useFakes) return mono ? ['DejaVu Sans Mono', 'Noto Sans Mono'] : ['Inter', 'Noto Sans', 'Noto Serif', 'DejaVu Sans'];
  const out = (await run('fc-list', [mono ? ':spacing=mono' : ':', 'family'], 8000)) ?? '';
  const names = new Set<string>();
  for (const line of out.split('\n')) {
    const first = line.split(',')[0]!.trim();
    if (first && /^[\p{L}\p{N} _.'()+-]{1,80}$/u.test(first)) names.add(first);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

function themesWith(test: (dir: string) => boolean): string[] {
  const names = new Set<string>();
  for (const base of iconDirs()) {
    let entries: string[] = [];
    try {
      entries = readdirSync(base);
    } catch {
      continue;
    }
    for (const name of entries) if (name !== 'default' && name !== 'hicolor' && test(path.join(base, name))) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

async function choices(): Promise<LookChoices> {
  const [fonts, monoFonts] = await Promise.all([fontFamilies(false), fontFamilies(true)]);
  if (useFakes) return { fonts, monoFonts, cursorThemes: ['Adwaita', 'Bibata-Modern-Classic', 'DMZ-White'], iconThemes: ['Adwaita', 'Papirus'] };
  return {
    fonts,
    monoFonts,
    cursorThemes: themesWith((d) => existsSync(path.join(d, 'cursors'))),
    iconThemes: themesWith((d) => {
      try {
        return /^Directories=/m.test(readFileSync(path.join(d, 'index.theme'), 'utf8'));
      } catch {
        return false;
      }
    }),
  };
}

// ------------------------------------------------------------------ start

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const rcPart = (s: Settings) => [s.appearance.controlsLeft, s.windows.placement];
const toolkitPart = (s: Settings) => [s.theme, s.appearance, s.input.mouse.doubleClick, s.accessibility.largeText, s.accessibility.reduceMotion];

export function startWmConfig(): void {
  const s = getSettings();
  if (!useFakes) {
    applySystemFrames();
    onAppsChange(() => applySystemFrames()); // a Flatpak installed or removed
  }
  void applyOpenbox(s);
  void applyToolkits(s);
  if (!s.launcher.superKey) void applySuperKey(false); // the session started it
  const toolkits = debounce(() => void applyToolkits(getSettings()), 400);
  onSettingsChange((next, prev) => {
    if (!same(rcPart(next), rcPart(prev))) void applyOpenbox(next);
    if (!same(toolkitPart(next), toolkitPart(prev))) toolkits();
    if (next.launcher.superKey !== prev.launcher.superKey) void applySuperKey(next.launcher.superKey);
  });
  handle('look:choices', () => choices());
}
