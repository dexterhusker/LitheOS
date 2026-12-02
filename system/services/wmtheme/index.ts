import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HOME, run } from '../../env';
import { on } from '../../hub';
import { isX11Session } from '../../x11';
import type { WindowControls } from '../../../shared/settingsSchema';
import { HEADER_HEIGHT } from '../../../shared/frame';
import { onScaleChange, uiScale } from '../../scale';
import { getSettings, onSettingsChange } from '../settings';

/**
 * The title bars openbox draws for other apps' windows (Firefox, xterm...) look like our own
 * app headers: same colours (light/dark, from the tokens), title centred, buttons on the right
 * in our order — minimise | full screen | close. The theme is written to ~/.themes/LitheOS
 * (rc.xml names it) whenever the colours change, then openbox reloads it.
 *
 * The colours come from the top bar's page (it reads the tokens; see TopBar.tsx), so they are
 * never written down twice.
 */

export interface WmColors {
  surface: string;
  text: string;
  muted: string;
  border: string;
  danger: string;
  /** The "dots" window-button style's colours (close, minimise, full screen). */
  dotClose?: string;
  dotMin?: string;
  dotFull?: string;
}

/**
 * openbox makes the title bar as tall as one line of the title's font plus this padding above
 * and below. LINE is that line for the title font in distro/openbox/rc.xml (Inter 10 pt), so
 * that at 100 % the bar is as tall as our own header.
 */
const LINE = 18;
/** openbox's button for that line: pictures larger than this are cut off. */
const BUTTON = 14;
export const titlePadding = (scale = 1): number => Math.max(2, Math.round((HEADER_HEIGHT * scale - LINE) / 2));

/**
 * The "pills" buttons: round, like ours. openbox draws a button's picture in one colour and
 * its backgrounds only as rectangles, so each picture is a disc with the symbol cut out of
 * it (the title bar's colour shows through).
 */
export function disc(symbol: string[], size = BUTTON): string[] {
  const c = (size - 1) / 2;
  const at = Math.floor((size - symbol.length) / 2);
  return Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => {
      const inside = (x - c) ** 2 + (y - c) ** 2 <= (size / 2) ** 2;
      return inside && symbol[y - at]?.[x - at] !== '#' ? '#' : '.';
    }).join('')
  );
}
const SYMBOLS: Record<string, string[]> = {
  iconify: ['........', '........', '........', '########', '########', '........', '........', '........'],
  // two corner brackets, at the corners (full screen)
  max: ['........', '...####.', '......#.', '......#.', '.#......', '.#......', '.####...', '........'],
  // the same turned inwards
  max_toggled: ['........', '.....#..', '.....#..', '.....###', '###.....', '..#.....', '..#.....', '........'],
  close: ['##....##', '###..###', '.######.', '..####..', '..####..', '.######.', '###..###', '##....##'],
};
const DISCS = Object.fromEntries(Object.entries(SYMBOLS).map(([name, art]) => [name, disc(art)]));

/** Window buttons in the style chosen in Settings (the same four as our app headers). */
type Style = WindowControls;

/** A filled circle (the "dots" style). */
const DOT = ['...####...', '.########.', '.########.', '##########', '##########', '##########', '##########', '.########.', '.########.', '...####...'];
/** Thinner, smaller glyphs (the "hairline" style). */
const HAIRLINE: Record<string, string[]> = {
  iconify: ['..........', '..........', '..........', '..........', '..........', '..######..', '..........', '..........', '..........', '..........'],
  max: ['..........', '.....####.', '........#.', '.......#.#', '..........', '..........', '.#.#......', '.#........', '.####.....', '..........'],
  max_toggled: ['..........', '..####....', '.....#....', '....#.#...', '..........', '..........', '...#.#....', '....#.....', '....####..', '..........'],
  close: ['..........', '.#......#.', '..#....#..', '...#..#...', '....##....', '....##....', '...#..#...', '..#....#..', '.#......#.', '..........'],
};

function buttonsFor(style: Style): Record<string, string[]> {
  if (style === 'dots') return { ...BUTTONS, iconify: DOT, max: DOT, max_toggled: DOT, close: DOT };
  if (style === 'hairline') return { ...BUTTONS, ...HAIRLINE };
  if (style === 'pills') return { ...BUTTONS, ...DISCS };
  return BUTTONS;
}

const DIR = path.join(HOME, '.themes', 'LitheOS', 'openbox-3');

/** 10x10 button pictures (X bitmaps), drawn as text: '#' = ink. */
const BUTTONS: Record<string, string[]> = {
  // minimise: a line
  iconify: ['..........', '..........', '..........', '..........', '..........', '.########.', '..........', '..........', '..........', '..........'],
  // full screen: two corners pointing out
  max: ['......####', '.......###', '......#.##', '.....#...#', '..........', '..........', '#...#.....', '##.#......', '###.......', '####......'],
  // the same, pointing in, while the window fills the screen
  max_toggled: ['####......', '###.......', '##.#......', '#...#.....', '..........', '..........', '.....#...#', '......#.##', '.......###', '......####'],
  close: ['#........#', '.#......#.', '..#....#..', '...#..#...', '....##....', '....##....', '...#..#...', '..#....#..', '.#......#.', '#........#'],
  // not on our title bars, but openbox wants them
  desk: ['..........', '..........', '..##..##..', '..##..##..', '..........', '..........', '..##..##..', '..##..##..', '..........', '..........'],
  shade: ['..........', '..........', '..........', '..........', '.########.', '..........', '..........', '..........', '..........', '..........'],
};

function xbm(name: string, rows: string[]): string {
  const bytes: string[] = [];
  for (const row of rows) {
    for (let b = 0; b < Math.ceil(row.length / 8); b += 1) {
      let v = 0;
      for (let i = 0; i < 8; i += 1) if (row[b * 8 + i] === '#') v |= 1 << i;
      bytes.push(`0x${v.toString(16).padStart(2, '0')}`);
    }
  }
  return `#define ${name}_width ${rows[0]!.length}\n#define ${name}_height ${rows.length}\nstatic unsigned char ${name}_bits[] = {\n  ${bytes.join(', ')} };\n`;
}

/** #rrggbb mixed with another colour (openbox needs plain colours, no transparency). */
function mix(a: string, b: string, amount: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** Any CSS colour Chromium reports ("rgb(…)", "#…") as #rrggbb; null when unreadable. */
export function toHex(css: string): string | null {
  const s = css.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  const m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(s);
  if (!m) return null;
  return `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
}

export function themerc(c: WmColors, style: Style = 'minimal', scale = 1): string {
  const hover = mix(c.surface, c.text, 0.1);
  const pressed = mix(c.surface, c.text, 0.18);
  const lines: Record<string, string> = {
    'border.width': '1',
    // the gap between the buttons, and to the window's edge
    'padding.width': '8',
    'padding.height': String(titlePadding(scale)),
    'window.handle.width': '0',
    'window.client.padding.width': '0',
    'window.client.padding.height': '0',
    'window.label.text.justify': 'center',
    'menu.overlap': '0',
  };
  for (const state of ['active', 'inactive'] as const) {
    const fg = state === 'active' ? c.text : c.muted;
    const w = `window.${state}`;
    Object.assign(lines, {
      [`${w}.border.color`]: c.border,
      [`${w}.client.color`]: c.surface,
      [`${w}.title.bg`]: 'Flat Solid',
      [`${w}.title.bg.color`]: c.surface,
      [`${w}.title.separator.color`]: c.border,
      [`${w}.label.bg`]: 'Parentrelative',
      [`${w}.label.text.color`]: fg,
      [`${w}.handle.bg`]: 'Flat Solid',
      [`${w}.handle.bg.color`]: c.surface,
      [`${w}.grip.bg`]: 'Flat Solid',
      [`${w}.grip.bg.color`]: c.surface,
      [`${w}.button.unpressed.bg`]: 'Parentrelative',
      [`${w}.button.unpressed.image.color`]: fg,
      [`${w}.button.hover.bg`]: 'Flat Solid',
      [`${w}.button.hover.bg.color`]: hover,
      [`${w}.button.hover.image.color`]: c.text,
      [`${w}.button.pressed.bg`]: 'Flat Solid',
      [`${w}.button.pressed.bg.color`]: pressed,
      [`${w}.button.pressed.image.color`]: c.text,
      [`${w}.button.disabled.bg`]: 'Parentrelative',
      [`${w}.button.disabled.image.color`]: c.muted,
      [`${w}.button.toggled.unpressed.bg`]: 'Parentrelative',
      [`${w}.button.toggled.unpressed.image.color`]: fg,
      [`${w}.button.toggled.hover.bg`]: 'Flat Solid',
      [`${w}.button.toggled.hover.bg.color`]: hover,
      [`${w}.button.toggled.hover.image.color`]: c.text,
      [`${w}.button.toggled.pressed.bg`]: 'Flat Solid',
      [`${w}.button.toggled.pressed.bg.color`]: pressed,
      [`${w}.button.toggled.pressed.image.color`]: c.text,
    });
  }
  // traffic lights: each button its own colour
  if (style === 'dots') {
    for (const state of ['active', 'inactive'] as const) {
      for (const [button, colour] of [['close', c.dotClose], ['iconify', c.dotMin], ['max', c.dotFull]] as const) {
        if (!colour) continue;
        const col = state === 'active' ? colour : mix(colour, c.surface, 0.55);
        for (const kind of ['unpressed', 'hover', 'pressed']) {
          lines[`window.${state}.button.${button}.${kind}.image.color`] = col;
          lines[`window.${state}.button.${button}.${kind}.bg`] = 'Parentrelative';
        }
        if (button === 'max') {
          for (const kind of ['unpressed', 'hover', 'pressed']) lines[`window.${state}.button.max.toggled.${kind}.image.color`] = col;
        }
      }
    }
  }
  // round buttons: the disc carries the colour, there is no rectangle behind it
  if (style === 'pills') {
    for (const state of ['active', 'inactive'] as const) {
      const rest = mix(c.surface, c.text, state === 'active' ? 0.46 : 0.26);
      for (const prefix of [`window.${state}.button`, `window.${state}.button.toggled`]) {
        lines[`${prefix}.unpressed.image.color`] = rest;
        lines[`${prefix}.hover.image.color`] = mix(c.surface, c.text, 0.7);
        lines[`${prefix}.pressed.image.color`] = c.text;
        for (const kind of ['hover', 'pressed']) lines[`${prefix}.${kind}.bg`] = 'Parentrelative';
      }
    }
    lines['window.active.button.close.hover.image.color'] = c.danger;
    lines['window.active.button.close.hover.bg'] = 'Parentrelative';
  }
  // the close button turns red under the pointer, like ours
  if (style === 'minimal' || style === 'hairline') Object.assign(lines, {
    'window.active.button.close.hover.bg': 'Flat Solid',
    'window.active.button.close.hover.bg.color': c.danger,
    'window.active.button.close.hover.image.color': '#ffffff',
  });
  // openbox's own menus and on-screen boxes (rarely seen)
  Object.assign(lines, {
    'menu.border.color': c.border,
    'menu.title.bg': 'Flat Solid',
    'menu.title.bg.color': c.surface,
    'menu.title.text.color': c.text,
    'menu.items.bg': 'Flat Solid',
    'menu.items.bg.color': c.surface,
    'menu.items.text.color': c.text,
    'menu.items.disabled.text.color': c.muted,
    'menu.items.active.bg': 'Flat Solid',
    'menu.items.active.bg.color': hover,
    'menu.items.active.text.color': c.text,
    'menu.separator.color': c.border,
    'osd.border.color': c.border,
    'osd.bg': 'Flat Solid',
    'osd.bg.color': c.surface,
    'osd.label.bg': 'Parentrelative',
    'osd.label.text.color': c.text,
    'osd.hilight.bg': 'Flat Solid',
    'osd.hilight.bg.color': c.text,
    'osd.unhilight.bg': 'Flat Solid',
    'osd.unhilight.bg.color': c.muted,
  });
  return `# Written by LitheOS (system/services/wmtheme): edits are replaced.\n${Object.entries(lines)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n`;
}

let last = '';
let lastColors: WmColors | null = null;

function write(c: WmColors): void {
  lastColors = c;
  const style = getSettings().appearance.controls;
  const rc = themerc(c, style, uiScale());
  if (rc === last) return;
  last = rc;
  try {
    mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, 'themerc');
    // (also when themerc is unchanged: the button pictures can differ, and openbox may not
    // have read this theme yet)
    writeFileSync(file, rc);
    for (const [name, rows] of Object.entries(buttonsFor(style))) writeFileSync(path.join(DIR, `${name}.xbm`), xbm(name, rows));
  } catch (e) {
    console.error('[wmtheme] cannot write the theme:', (e as Error).message);
    return;
  }
  // openbox reads its theme again (nothing happens when no openbox runs)
  if (isX11Session()) void run('openbox', ['--reconfigure'], 3000);
}

export function startWmTheme(): void {
  onScaleChange(() => lastColors && write(lastColors));
  onSettingsChange((s, prev) => {
    if (s.appearance.controls !== prev.appearance.controls && lastColors) write(lastColors);
  });
  on('wm:colors', (_e, colors) => {
    const c = colors as Partial<Record<keyof WmColors, unknown>> | null;
    if (!c) return;
    const hex = (k: keyof WmColors) => (typeof c[k] === 'string' ? toHex(c[k] as string) : null);
    const out = { surface: hex('surface'), text: hex('text'), muted: hex('muted'), border: hex('border'), danger: hex('danger') };
    if (Object.values(out).some((v) => !v)) return;
    write({ ...(out as WmColors), dotClose: hex('dotClose') ?? undefined, dotMin: hex('dotMin') ?? undefined, dotFull: hex('dotFull') ?? undefined });
  });
}
