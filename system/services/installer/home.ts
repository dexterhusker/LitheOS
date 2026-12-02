import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Settings } from '../../../shared/settingsSchema';
import { settingsText } from '../settings/file';

/**
 * What goes into the new user's home: the settings chosen while trying LitheOS (and in the
 * installer), with the pictures they use copied along — a path like /home/lithe/Pictures/x.jpg
 * doesn't exist on the installed system, so pictures go to ~/Pictures/Wallpapers there and
 * the settings point at that. Returns the folder (its contents land in /home/<user>).
 */
export function prepareHome(dir: string, username: string, s: Settings, configDir: string): string {
  rmSync(dir, { recursive: true, force: true });
  const config = path.join(dir, '.config', 'lithe');
  const pictures = path.join(dir, 'Pictures', 'Wallpapers');
  mkdirSync(config, { recursive: true, mode: 0o700 });
  const next = structuredClone(s);
  const taken = new Map<string, string>();
  const used = new Set<string>();
  /** The picture's path in the new home, or null if it can't be copied. */
  const carry = (file: string | null): string | null => {
    if (!file || file.startsWith('builtin:')) return file;
    if (taken.has(file)) return taken.get(file)!;
    try {
      if (!statSync(file).isFile()) return null;
    } catch {
      return null;
    }
    mkdirSync(pictures, { recursive: true });
    const ext = path.extname(file);
    const base = path.basename(file, ext).replace(/[^\p{L}\p{N} ._-]/gu, '_') || 'picture';
    let name = `${base}${ext}`;
    for (let i = 2; used.has(name); i += 1) name = `${base} ${i}${ext}`;
    used.add(name);
    try {
      copyFileSync(file, path.join(pictures, name));
    } catch (e) {
      console.error('[installer] cannot copy', file, e);
      return null;
    }
    const target = `/home/${username}/Pictures/Wallpapers/${name}`;
    taken.set(file, target);
    return target;
  };
  next.wallpaper = carry(next.wallpaper) ?? 'builtin:default';
  next.recentWallpapers = next.recentWallpapers.map(carry).filter((x): x is string => !!x);
  next.lockscreen.picture = carry(next.lockscreen.picture);
  if (!next.lockscreen.picture) next.lockscreen.background = 'wallpaper';
  // a slideshow folder of the live session doesn't exist there
  next.appearance.slideshow = { ...next.appearance.slideshow, enabled: false, folder: null };
  writeFileSync(path.join(config, 'settings.json'), settingsText(next));
  const windows = path.join(configDir, 'windows.json');
  if (existsSync(windows)) copyFileSync(windows, path.join(config, 'windows.json'));
  return dir;
}

