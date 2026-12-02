import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_HOME } from '../../env';

/**
 * Apps that draw their own title bar but can be asked to use the system's (LitheOS's, drawn by
 * openbox) with a command-line option. For each such Flatpak that is installed, LitheOS keeps a
 * copy of its launcher in ~/.local/share/applications with the option added, so it applies
 * however the app is started (Dock, Launcher, opening a file). A launcher the user made
 * themselves is never touched.
 *
 * Not here: Thunderbird and Firefox have a system-wide preference (in the ISO:
 * /etc/thunderbird/pref/lithe.js, /etc/firefox-esr/lithe.js). GTK header-bar and libadwaita
 * apps (e.g. Loupe) build their buttons into their toolbar: nothing outside can remove them.
 */

const FLATPAK_FRAMES: { id: string; flag: string }[] = [{ id: 'org.onlyoffice.desktopeditors', flag: '--system-title-bar' }];

const MARK = 'X-Lithe-SystemTitleBar=true';
const EXPORTS = ['/var/lib/flatpak/exports/share/applications', path.join(DATA_HOME, 'flatpak/exports/share/applications')];

/** The launcher with `flag` right after the app id in every `flatpak run` command line. */
export function withFrameFlag(entry: string, appId: string, flag: string): string {
  const lines = entry.split('\n').map((line) => {
    if (!line.startsWith('Exec=')) return line;
    const words = line.slice(5).split(' ');
    const at = words.indexOf(appId);
    if (at < 0 || words.includes(flag)) return line;
    words.splice(at + 1, 0, flag);
    return `Exec=${words.join(' ')}`;
  });
  const head = lines.indexOf('[Desktop Entry]');
  if (head >= 0 && !lines.includes(MARK)) lines.splice(head + 1, 0, MARK);
  return lines.join('\n');
}

/** Brings the copies up to date with what is installed (nothing is written when unchanged). */
export function applySystemFrames(exportDirs = EXPORTS, userDir = path.join(DATA_HOME, 'applications')): void {
  for (const { id, flag } of FLATPAK_FRAMES) {
    const target = path.join(userDir, `${id}.desktop`);
    try {
      const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
      if (current !== null && !current.includes(MARK)) continue; // the user's own
      const source = exportDirs.map((d) => path.join(d, `${id}.desktop`)).find((f) => existsSync(f));
      if (!source) {
        if (current !== null) rmSync(target); // uninstalled
        continue;
      }
      const next = withFrameFlag(readFileSync(source, 'utf8'), id, flag);
      if (next === current) continue;
      mkdirSync(userDir, { recursive: true });
      writeFileSync(target, next);
    } catch (e) {
      console.error('[frames] cannot set up', id, (e as Error).message);
    }
  }
}
