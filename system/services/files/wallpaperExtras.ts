import { nativeImage, type BrowserWindow } from 'electron';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { translate } from '../../../shared/i18n';
import { HOME } from '../../env';
import { handle, senderWindow } from '../../hub';
import { picturesDir, pickFiles } from '../../surfaces/filePicker';
import { getSettings, onSettingsChange, updateSettings } from '../settings';

/**
 * Personalisation → Wallpaper, the parts that live in the system:
 *  - "Match accent to wallpaper": the accent becomes the picture's most vivid colour.
 *  - Slideshow: a new picture from a folder every N minutes (a timer for that interval).
 */

const PICTURE = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** The most vivid common colour of a picture, as #rrggbb (null: none stands out). */
export function vividColour(file: string): string | null {
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return null;
  const small = img.resize({ width: 48, height: 48, quality: 'good' });
  const px = small.toBitmap(); // BGRA
  const buckets = new Map<number, { n: number; r: number; g: number; b: number; s: number }>();
  for (let i = 0; i < px.length; i += 4) {
    const b = px[i]!;
    const g = px[i + 1]!;
    const r = px[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const light = (max + min) / 510;
    // skip greys, near-black and near-white: they make poor accents
    if (sat < 0.25 || light < 0.15 || light > 0.9) continue;
    // hue in 24 buckets
    let h = 0;
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    const key = Math.floor((((h * 60 + 360) % 360) / 360) * 24);
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, s: 0 };
    e.n += 1;
    e.r += r;
    e.g += g;
    e.b += b;
    e.s += sat;
    buckets.set(key, e);
  }
  let best: { n: number; r: number; g: number; b: number; s: number } | null = null;
  let bestScore = 0;
  for (const e of buckets.values()) {
    const score = e.n * (e.s / e.n); // common and colourful
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  if (!best || best.n < 20) return null;
  const hex = (v: number) => Math.round(v / best!.n).toString(16).padStart(2, '0');
  return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`;
}

function matchAccent(): void {
  const s = getSettings();
  if (!s.appearance.matchAccent || s.wallpaper.startsWith('builtin:')) return;
  const c = vividColour(s.wallpaper);
  if (c && c !== s.accent) updateSettings({ accent: c as `#${string}` });
}

// ------------------------------------------------------------------ slideshow

let slideTimer: NodeJS.Timeout | null = null;
let order: string[] = [];

function pictures(folder: string): string[] {
  try {
    return readdirSync(folder)
      .filter((n) => PICTURE.test(n))
      .map((n) => path.join(folder, n))
      .filter((p) => {
        try {
          return statSync(p).isFile();
        } catch {
          return false;
        }
      })
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function nextSlide(): void {
  const { slideshow } = getSettings().appearance;
  if (!slideshow.enabled || !slideshow.folder) return;
  if (!order.length) {
    order = pictures(slideshow.folder);
    if (slideshow.shuffle) order.sort(() => Math.random() - 0.5);
  }
  const current = getSettings().wallpaper;
  let next = order.shift();
  if (next === current && order.length) next = order.shift();
  if (next) updateSettings({ wallpaper: next });
}

function scheduleSlides(): void {
  if (slideTimer) clearInterval(slideTimer);
  slideTimer = null;
  order = [];
  const { slideshow } = getSettings().appearance;
  if (!slideshow.enabled || !slideshow.folder) return;
  nextSlide();
  slideTimer = setInterval(nextSlide, slideshow.interval * 60_000);
}

async function chooseFolder(parent: BrowserWindow | null): Promise<string | null> {
  const chosen = await pickFiles(
    { mode: 'folder', title: translate(getSettings().language, 'settings.wp.slideshow.choose'), defaultPath: picturesDir(HOME), pictures: true },
    parent
  );
  return chosen?.[0] ?? null;
}

export function startWallpaperExtras(): void {
  scheduleSlides();
  matchAccent();
  onSettingsChange((s, prev) => {
    const a = s.appearance.slideshow;
    const b = prev.appearance.slideshow;
    if (a.enabled !== b.enabled || a.folder !== b.folder || a.interval !== b.interval || a.shuffle !== b.shuffle) scheduleSlides();
    if (s.wallpaper !== prev.wallpaper || (s.appearance.matchAccent && !prev.appearance.matchAccent)) matchAccent();
  });
  handle('wallpaper:chooseFolder', async (e) => {
    const folder = await chooseFolder(senderWindow(e));
    if (folder) updateSettings({ appearance: { slideshow: { folder, enabled: true } } });
    return folder;
  });
  handle('wallpaper:chooseLockPicture', async (e) => {
    const chosen = await pickFiles(
      {
        mode: 'open',
        title: translate(getSettings().language, 'settings.ls.picture.choose'),
        defaultPath: picturesDir(HOME),
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'],
        pictures: true,
      },
      senderWindow(e)
    );
    const file = chosen?.[0] ?? null;
    if (file) updateSettings({ lockscreen: { picture: file, background: 'picture' } });
    return file;
  });
  handle('wallpaper:next', () => {
    nextSlide();
    return true;
  });
}
