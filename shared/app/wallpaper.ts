import type { CSSProperties } from 'react';
import type { AppearanceSettings } from '../settingsSchema';

/**
 * How to paint a wallpaper setting: a built-in one is a CSS class (tokens.css), a picture is
 * its lithe:// URL (from the 'wallpaper' topic), drawn with the chosen fit. 'builtin:matte' is
 * one flat colour (appearance.matte, or the theme's calm grey).
 */
export function wallpaperLook(
  setting: string,
  pictureUrl: string | null,
  opts: { fit?: AppearanceSettings['wallpaperFit']; matte?: string } = {}
): { className: string; style?: CSSProperties } {
  if (pictureUrl && !setting.startsWith('builtin:')) {
    return { className: 'bg-bg', style: { background: `url("${pictureUrl}") ${FIT[opts.fit ?? 'fill']}` } };
  }
  const name = setting.startsWith('builtin:') ? setting.slice(8) : 'default';
  if (name === 'matte') {
    return {
      className: 'lithe-wallpaper-matte',
      style: opts.matte && opts.matte !== 'auto' ? { background: opts.matte } : undefined,
    };
  }
  return { className: name === 'default' ? 'lithe-wallpaper' : `lithe-wallpaper-${name}` };
}

/** CSS `background` endings for each fit (the colour behind is the theme's background). */
const FIT: Record<AppearanceSettings['wallpaperFit'], string> = {
  fill: 'center / cover no-repeat var(--lithe-bg)',
  fit: 'center / contain no-repeat var(--lithe-bg)',
  stretch: 'center / 100% 100% no-repeat var(--lithe-bg)',
  center: 'center / auto no-repeat var(--lithe-bg)',
  tile: 'top left / auto repeat var(--lithe-bg)',
};

const SPACING: Record<AppearanceSettings['patternDensity'], number> = { fine: 10, normal: 14, coarse: 22 };

/** A tile of short dashes, like falling code (black = drawn; used as a mask). */
function matrixTile(size: number): string {
  const cols = 6;
  const cell = size;
  const w = cols * cell;
  let rects = '';
  // a fixed pseudo-random pattern, so it never changes between windows or starts
  let seed = 7;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  for (let c = 0; c < cols; c += 1) {
    for (let r = 0; r < cols; r += 1) {
      if (rnd() < 0.45) continue;
      const h = Math.round(cell * (0.4 + rnd() * 0.5));
      rects += `<rect x='${c * cell + cell / 2 - 1}' y='${r * cell}' width='2' height='${h}' rx='1'/>`;
    }
  }
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${w}'>${rects}</svg>`)}")`;
}

/** Film grain: noise whose brightness becomes coverage (a mask). */
function grainTile(): string {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1.4 -0.35'/></filter><rect width='160' height='160' filter='url(%23n)'/></svg>";
  return `url("data:image/svg+xml,${svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/'/g, '%27')}")`;
}

/**
 * The pattern drawn over the wallpaper (Personalisation → Wallpaper), as the style of a layer
 * that covers it: the tint (a token, or the user's colour) shows through a mask of the pattern.
 * Null: no pattern.
 */
export function patternStyle(a: AppearanceSettings): CSSProperties | null {
  if (a.pattern === 'none' || a.patternOpacity <= 0) return null;
  const d = SPACING[a.patternDensity];
  let mask: string;
  let size: string;
  switch (a.pattern) {
    case 'dots':
      mask = 'radial-gradient(circle, #000 1px, transparent 1.6px)';
      size = `${d}px ${d}px`;
      break;
    case 'grid':
      mask = 'linear-gradient(#000 1px, transparent 1px), linear-gradient(90deg, #000 1px, transparent 1px)';
      size = `${d * 2}px ${d * 2}px`;
      break;
    case 'matrix':
      mask = matrixTile(d);
      size = `${d * 6}px ${d * 6}px`;
      break;
    case 'radial':
      mask = `repeating-radial-gradient(circle at 50% 60%, #000 0 1px, transparent 1.5px ${d * 2}px)`;
      size = '100% 100%';
      break;
    case 'grain':
      mask = grainTile();
      size = '160px 160px';
      break;
  }
  return {
    position: 'absolute',
    inset: 0,
    pointerEvents: 'none',
    background: a.patternTint === 'auto' ? 'var(--lithe-pattern)' : a.patternTint,
    opacity: a.patternOpacity / 250,
    WebkitMaskImage: mask,
    WebkitMaskSize: size,
    maskImage: mask,
    maskSize: size,
  };
}
