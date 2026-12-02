import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { nativeById } from '../../../shared/store';
import { CONFIG_DIR, ensureDir, useFakes } from '../../env';

/**
 * Which of LitheOS's own optional apps (Notes, Tasks, Monitor, Preview...) are installed. They
 * all run inside the one LitheOS process; installing one means its package puts a marker in
 * /usr/lib/lithe/apps/<id>/app.json (plus the .desktop and AppStream files). Without the
 * package layout (a development tree, the live session before packages exist) every built app
 * is on. The shared runtime package owns `.managed`: where it exists, only markers count (so
 * removing the last app can't turn them all back on).
 *
 * In fake mode (Windows, LITHE_FAKE=1) "installed" is a list in ~/.config/lithe/store-sim.json.
 */

export const APPS_DIR = process.env.LITHE_APPS_DIR || '/usr/lib/lithe/apps';
const SIM_FILE = path.join(CONFIG_DIR, 'store-sim.json');

interface Sim {
  removed: string[];
  /** Extra installed things in fake mode: package → source. */
  installed: Record<string, string>;
}

function readSim(): Sim {
  try {
    const j = JSON.parse(readFileSync(SIM_FILE, 'utf8')) as Partial<Sim>;
    return { removed: Array.isArray(j.removed) ? j.removed.filter((x): x is string => typeof x === 'string') : [], installed: j.installed && typeof j.installed === 'object' ? j.installed : {} };
  } catch {
    return { removed: [], installed: {} };
  }
}

function writeSim(s: Sim): void {
  try {
    ensureDir(CONFIG_DIR);
    writeFileSync(SIM_FILE, JSON.stringify(s, null, 1));
  } catch (e) {
    console.error('[store] cannot write the simulated state:', (e as Error).message);
  }
}

export const simState = (): Sim => readSim();

export function simSet(change: (s: Sim) => void): void {
  const s = readSim();
  change(s);
  writeSim(s);
}

/** Version of an installed native app (from its marker); '' when unknown. */
export function nativeVersion(id: string): string {
  if (useFakes) return '0.5.0';
  try {
    const j = JSON.parse(readFileSync(path.join(APPS_DIR, id, 'app.json'), 'utf8')) as { version?: unknown };
    return typeof j.version === 'string' ? j.version : '';
  } catch {
    return '';
  }
}

export function isNativeInstalled(id: string): boolean {
  const app = nativeById(id);
  if (!app || app.planned) return false;
  if (app.core) return true;
  if (useFakes) return !readSim().removed.includes(id);
  if (!existsSync(path.join(APPS_DIR, '.managed'))) return true;
  return existsSync(path.join(APPS_DIR, id, 'app.json'));
}
