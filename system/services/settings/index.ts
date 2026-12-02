import { ipcMain, nativeTheme } from 'electron';
import { readFileSync, renameSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isLanguage, type Language } from '../../../shared/i18n';
import { SETTINGS, settingsDefaults, type Settings, type SettingsPatch } from '../../../shared/settingsSchema';
import { CONFIG_DIR, debounce, ensureDir, runWithInput } from '../../env';
import { on, topic } from '../../hub';
import { effectiveScale } from '../../scale';
import { isX11Session } from '../../x11';
import { REVISION, settingsText } from './file';

export { settingsText };

/**
 * Settings: ~/.config/lithe/settings.json, owned here. Windows get the whole object (topic
 * 'settings') and send patches; every change is validated (shared/settingsSchema.ts), saved and
 * sent to every window. The file is watched, so editing it by hand also applies live.
 */

const FILE = path.join(CONFIG_DIR, 'settings.json');

/** Apps pinned to the dock on first start (the ones that aren't installed are skipped). */
const DEFAULT_PINS = ['lithe:files', 'firefox-esr.desktop', 'firefox.desktop', 'lithe:terminal', 'lithe:editor', 'lithe:notes', 'lithe:settings'];
/** LitheOS's own apps, added once to docks set up before they existed (M3). */
const NEW_IN_M3 = ['lithe:files', 'lithe:terminal', 'lithe:editor', 'lithe:settings'];
/** Notes joins the dock once (an app that isn't installed is skipped). */
const NEW_IN_SUITE = ['lithe:notes'];

function systemLanguage(): Language {
  const lang = (process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '').slice(0, 2);
  return isLanguage(lang) ? lang : 'en';
}

export function defaults(): Settings {
  const d = settingsDefaults();
  d.language = systemLanguage();
  d.dock.pinned = [...DEFAULT_PINS];
  return d;
}

/** Merges a patch into settings, keeping only valid values. */
export function sanitize(base: Settings, patch: unknown): Settings {
  return SETTINGS.merge(base, patch);
}

/**
 * One-time changes for files written by older versions (`revision` in the file).
 * M3 (3): our own apps join the dock. Settings v4 (4): people who had LitheOS before glass,
 * patterns and desktop arrangement existed keep the look they had (no pattern, the old 72 %
 * surfaces, icons where they put them).
 */
function migrate(s: Settings, raw: Record<string, unknown>): Settings {
  const revision = Number(raw.revision ?? 0);
  const out = structuredClone(s);
  if (revision < 3) {
    for (const id of NEW_IN_M3) if (!out.dock.pinned.includes(id)) out.dock.pinned.push(id);
  }
  if (revision < 5) {
    for (const id of NEW_IN_SUITE) if (!out.dock.pinned.includes(id)) out.dock.pinned.push(id);
  }
  if (revision < 4 && !raw.appearance) {
    out.appearance.pattern = 'none';
    out.appearance.glass = 40;
  }
  if (revision < 4 && !raw.desktop) out.desktop.arrange = 'free';
  return out;
}

/**
 * The graphics settings, read straight from the file: Chromium's GPU switches have to be set
 * before the app is ready, before the settings service starts.
 */
export function storedGraphics(): Settings['graphics'] {
  try {
    return sanitize(defaults(), JSON.parse(readFileSync(FILE, 'utf8'))).graphics;
  } catch {
    return defaults().graphics;
  }
}

/** The stored settings, migrated; `migrated` = it must be saved again. */
function load(): { settings: Settings; migrated: boolean } {
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>;
    const s = sanitize(defaults(), raw);
    if (Number(raw.revision ?? 0) >= REVISION) return { settings: s, migrated: false };
    return { settings: migrate(s, raw), migrated: true };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[settings] unreadable, using defaults:', e);
    return { settings: defaults(), migrated: false };
  }
}

const settings = topic<Settings>('settings', defaults());
const listeners = new Set<(s: Settings, prev: Settings) => void>();
let lastWritten = '';

export const getSettings = (): Settings => settings.get();

/** Called after every change. */
export function onSettingsChange(cb: (s: Settings, prev: Settings) => void): void {
  listeners.add(cb);
}

function save(s: Settings): void {
  try {
    ensureDir(CONFIG_DIR);
    const text = settingsText(s);
    lastWritten = text;
    writeFileSync(`${FILE}.tmp`, text);
    renameSync(`${FILE}.tmp`, FILE); // atomic: never a half-written file
  } catch (e) {
    console.error('[settings] cannot save:', e);
  }
}

function commit(next: Settings, persist: boolean): void {
  const prev = settings.get();
  if (JSON.stringify(prev) === JSON.stringify(next)) return;
  settings.set(next);
  if (persist) save(next);
  applySystem(next, prev);
  for (const cb of listeners) cb(next, prev);
}

export function updateSettings(patch: SettingsPatch | unknown): void {
  commit(sanitize(settings.get(), patch), true);
}

/** Settings that act on the system rather than on our windows. */
function applySystem(s: Settings, prev: Settings | null): void {
  nativeTheme.themeSource = s.theme; // Chromium's prefers-color-scheme and GTK dialogs
  if (!isX11Session()) return;

  // the keyboard (layouts, options, repeat...) belongs to services/input

  // screen off and sleep after idle: services/power/extras (plugged in / on battery)

  // Other apps follow the scale through Xft.dpi (GTK, Qt, Firefox) when they start.
  const scale = effectiveScale(s);
  if (!prev || scale !== effectiveScale(prev)) {
    void runWithInput('xrdb', ['-merge'], `Xft.dpi: ${Math.round(96 * scale)}\n`);
  }
}

export function startSettings(): void {
  const { settings: initial, migrated } = load();
  settings.set(initial);
  if (migrated) save(initial);
  applySystem(initial, null);

  on('settings:set', (_e, patch) => updateSettings(patch));
  // Read once by each window's preload, so the first paint already has the right theme.
  ipcMain.on('lithe:settings:sync', (e) => {
    e.returnValue = settings.get();
  });

  // External edits (by hand, or another tool): reload when the file changes.
  try {
    ensureDir(CONFIG_DIR);
    const reload = debounce(() => {
      let text = '';
      try {
        text = readFileSync(FILE, 'utf8');
      } catch {
        return;
      }
      if (text === lastWritten) return; // our own write
      try {
        commit(sanitize(defaults(), JSON.parse(text)), false);
      } catch {
        // half-written or invalid: wait for the next change
      }
    }, 200);
    watch(CONFIG_DIR, (_ev, file) => {
      if (file === 'settings.json') reload();
    });
  } catch (e) {
    console.error('[settings] cannot watch the settings file:', e);
  }
}
