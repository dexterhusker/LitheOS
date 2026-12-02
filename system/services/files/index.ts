import { BrowserWindow, nativeImage, screen } from 'electron';
import { allAppWindows } from '../../apps/appWindow';
import { picturesDir, pickFiles } from '../../surfaces/filePicker';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { freeLimits, gridSize } from '../../../shared/desktopGrid';
import { onScaleChange, uiScale } from '../../scale';
import { translate } from '../../../shared/i18n';
import { TRASH_PATH, type DesktopItem, type DesktopState, type DisplayInfo, type FileInfo, type FileResult } from '../../../shared/ipc';
import { CONFIG_DIR, debounce, ensureDir, HOME } from '../../env';
import { handle, isNum, isStr, on, topic } from '../../hub';
import { bufferUrl, fileUrl, iconUrl } from '../../icons';
import { getApp, getEntry, launchApp, launchDesktopFile } from '../apps';
import { localized, readDesktopEntry, unescapeValue } from '../apps/desktopEntry';
import { getSettings, onSettingsChange, updateSettings } from '../settings';
import { startBrowse } from './browse';
import { getPlaces, mountDrive, onPlacesChange, startDrives } from './drives';
import { mimeIconNames, mimeOf } from './mime';
import { openPath } from './open';
import { trashItem } from './trash';
import { startWallpaperExtras } from './wallpaperExtras';

/**
 * Files, M2 part: the desktop (~/Desktop) — its items, their places on the icon grid, and the
 * actions of the desktop's menu. Also the screen geometry and the wallpaper picture.
 * Renderers name items by file name; every name is checked to stay inside ~/Desktop.
 */

const LAYOUT_FILE = path.join(CONFIG_DIR, 'desktop.json');

const display = topic<DisplayInfo>('display', {
  bounds: { x: 0, y: 0, width: 1280, height: 800 },
  workArea: { x: 0, y: 0, width: 1280, height: 800 },
});
const desktop = topic<DesktopState>('desktop', { items: [], cols: 1, rows: 1 });
const wallpaper = topic<string | null>('wallpaper', null);
const recentWallpapers = topic<Record<string, string | null>>('wallpaper:recent', {});
const lockPicture = topic<string | null>('wallpaper:lock', null);

/** ~/Desktop, or the folder set in ~/.config/user-dirs.dirs (localized names, e.g. "Escritorio"). */
export function desktopDir(): string {
  try {
    const dirs = readFileSync(path.join(HOME, '.config', 'user-dirs.dirs'), 'utf8');
    const m = /^XDG_DESKTOP_DIR="(.+)"$/m.exec(dirs);
    if (m) return m[1]!.replace(/^\$HOME/, HOME);
  } catch {
    // default below
  }
  return path.join(HOME, 'Desktop');
}

const validName = (n: unknown): n is string =>
  isStr(n, 255) && n.length > 0 && n !== '.' && n !== '..' && !n.includes('/') && !n.includes('\0');

const inDesktop = (name: string) => path.join(desktopDir(), name);

// ------------------------------------------------------------------ layout

let positions: Record<string, [number, number]> = {};
try {
  positions = JSON.parse(readFileSync(LAYOUT_FILE, 'utf8')).positions ?? {};
} catch {
  positions = {};
}
let savedLayout = JSON.stringify(positions);

function saveLayout(): void {
  const text = JSON.stringify(positions);
  if (text === savedLayout) return;
  savedLayout = text;
  try {
    ensureDir(CONFIG_DIR);
    writeFileSync(`${LAYOUT_FILE}.tmp`, JSON.stringify({ positions }, null, 1));
    renameSync(`${LAYOUT_FILE}.tmp`, LAYOUT_FILE);
  } catch (e) {
    console.error('[desktop] cannot save icon positions:', e);
  }
}

const cellKey = (c: number, r: number) => `${c},${r}`;

/** A free-placement position: fractions of a cell, kept inside the work area. */
function freeSpot(col: number, row: number): [number, number] {
  const max = freeLimits(display.get().workArea, getSettings().desktop.iconSize);
  const fit = (v: number, hi: number) => Math.round(Math.min(hi, Math.max(0, v)) * 1000) / 1000;
  return [fit(col, max.col), fit(row, max.row)];
}

/** Marks the grid cells a freely placed icon covers, so new icons don't land on it. */
function occupy(col: number, row: number, taken: Set<string>): void {
  for (const c of [Math.floor(col), Math.ceil(col)]) {
    for (const r of [Math.floor(row), Math.ceil(row)]) {
      if (Math.abs(c - col) < 0.9 && Math.abs(r - row) < 0.9) taken.add(cellKey(c, r));
    }
  }
}

/** The first free cell, filling columns from the right, top to bottom. */
function firstFree(taken: Set<string>, cols: number, rows: number): [number, number] {
  for (let c = 0; c < cols; c += 1) for (let r = 0; r < rows; r += 1) if (!taken.has(cellKey(c, r))) return [c, r];
  return [cols - 1, rows - 1]; // grid full: stack in the last cell
}

// ------------------------------------------------------------------ listing

const thumbs = new Map<string, string>();

function pictureThumb(p: string, size: number, mtime: number): string | null {
  const key = `${p}\n${mtime}`;
  const cached = thumbs.get(key);
  if (cached) return cached;
  if (size > 15 * 1024 * 1024) return null;
  try {
    const img = nativeImage.createFromPath(p);
    if (img.isEmpty()) return null;
    const { width, height } = img.getSize();
    const scaled = width >= height ? img.resize({ width: Math.min(128, width) }) : img.resize({ height: Math.min(128, height) });
    const url = bufferUrl(scaled.toPNG());
    thumbs.set(key, url);
    return url;
  } catch {
    return null;
  }
}

function describe(name: string): Omit<DesktopItem, 'col' | 'row'> | null {
  const p = inDesktop(name);
  let st;
  try {
    st = statSync(p);
  } catch {
    return null;
  }
  if (st.isDirectory()) return { name, label: name, kind: 'folder', icon: iconUrl(['folder'], 64) };
  if (name.endsWith('.desktop')) {
    const entry = readDesktopEntry(p, name);
    if (entry) {
      const label = localized(entry.group, 'Name', getSettings().language) ?? name;
      const icon = entry.group.get('Icon');
      const internal = entry.group.get('X-Lithe-App');
      const appIcon = internal ? getApp(`lithe:${internal}`)?.icon ?? null : icon ? iconUrl(unescapeValue(icon)) : null;
      return { name, label, kind: 'app', icon: appIcon };
    }
  }
  const mime = mimeOf(name);
  const thumb = /^image\/(png|jpeg)$/.test(mime) ? pictureThumb(p, st.size, st.mtimeMs) : null;
  return { name, label: name, kind: 'file', icon: thumb ?? iconUrl(mimeIconNames(mime), 64) };
}

type Virtual = Omit<DesktopItem, 'col' | 'row'> & { target: string; driveId?: string };

/**
 * The home folder, the Trash and drives shown on the desktop (Personalisation → Desktop &
 * Dock). Their names start with "::" — a real file with such a name wins over them.
 */
function virtualItems(): Virtual[] {
  const s = getSettings().desktop;
  const lang = getSettings().language;
  const out: Virtual[] = [];
  if (s.showHome) out.push({ name: '::home', label: translate(lang, 'files.home'), kind: 'folder', icon: iconUrl(['user-home', 'folder'], 64), virtual: 'home', target: HOME });
  if (s.showTrash) out.push({ name: '::trash', label: translate(lang, 'files.trash'), kind: 'folder', icon: iconUrl(['user-trash', 'folder'], 64), virtual: 'trash', target: TRASH_PATH });
  if (s.showDrives) {
    for (const d of getPlaces().drives) {
      out.push({
        name: `::drive:${d.id}`,
        label: d.label,
        kind: 'folder',
        icon: iconUrl(d.removable ? ['drive-removable-media-usb', 'drive-removable-media', 'drive-harddisk'] : ['drive-harddisk'], 64),
        virtual: 'drive',
        target: d.mountPoint ?? '',
        driveId: d.id,
      });
    }
  }
  return out;
}

function relist(): void {
  const dir = desktopDir();
  const s = getSettings().desktop;
  let names: string[] = [];
  try {
    names = s.showIcons ? readdirSync(dir).filter((n) => !n.startsWith('.')) : [];
  } catch {
    names = [];
  }
  const { cols, rows } = gridSize(display.get().workArea, s.iconSize);
  const collator = new Intl.Collator(getSettings().language, { numeric: true, sensitivity: 'base' });
  names.sort(collator.compare);
  // "grid" arrangement: kept in order (places first, then folders, then the rest by name)
  const grid = s.arrange === 'grid';

  const taken = new Set<string>();
  const items: DesktopItem[] = [];
  const unplaced: Omit<DesktopItem, 'col' | 'row'>[] = [];
  const seen = new Set<string>();
  const real = new Set(names);
  const all: Omit<DesktopItem, 'col' | 'row'>[] = [
    ...(s.showIcons ? virtualItems().filter((v) => !real.has(v.name)).map(({ target: _t, driveId: _d, ...v }) => v) : []),
    ...names.map(describe).filter((d): d is Omit<DesktopItem, 'col' | 'row'> => !!d),
  ];
  const rank = (d: Omit<DesktopItem, 'col' | 'row'>) => (d.virtual ? 0 : d.kind === 'folder' ? 1 : 2);
  if (grid) all.sort((a, b) => rank(a) - rank(b));
  for (const d of all) {
    const n = d.name;
    seen.add(n);
    const pos = grid ? undefined : positions[n];
    const max = freeLimits(display.get().workArea, s.iconSize);
    // exactly where the user left it (icons may even overlap), unless the screen shrank
    if (pos && pos[0] <= max.col + 0.001 && pos[1] <= max.row + 0.001) {
      occupy(pos[0], pos[1], taken);
      items.push({ ...d, col: pos[0], row: pos[1] });
    } else unplaced.push(d);
  }
  for (const d of unplaced) {
    const [c, r] = firstFree(taken, cols, rows);
    taken.add(cellKey(c, r));
    items.push({ ...d, col: c, row: r });
    // remember it, unless it only moved because the screen got smaller
    if (!grid && !positions[d.name]) positions[d.name] = [c, r];
  }
  // keep the places of hidden items (home, Trash, drives) for when they come back
  if (s.showIcons) for (const k of Object.keys(positions)) if (!seen.has(k) && !k.startsWith('::')) delete positions[k];
  saveLayout();
  desktop.set({ items, cols, rows });
}

// ------------------------------------------------------------------ actions

function uniqueName(dir: string, wanted: string): string {
  if (!existsSync(path.join(dir, wanted))) return wanted;
  const ext = wanted.endsWith('.desktop') ? '.desktop' : path.extname(wanted);
  const stem = wanted.slice(0, wanted.length - ext.length);
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${stem} ${n}${ext}`;
    if (!existsSync(path.join(dir, candidate))) return candidate;
  }
  return `${stem} ${Date.now()}${ext}`;
}

async function open(name: string): Promise<'ok' | 'untrusted' | 'failed'> {
  const v = name.startsWith('::') ? virtualItems().find((x) => x.name === name) : undefined;
  if (v) {
    if (v.virtual === 'trash') return (await launchApp('lithe:files', [TRASH_PATH])).ok ? 'ok' : 'failed';
    let target = v.target;
    if (!target && v.driveId) {
      await mountDrive(v.driveId);
      target = getPlaces().drives.find((d) => d.id === v.driveId)?.mountPoint ?? '';
    }
    return target && (await openPath(target)) ? 'ok' : 'failed';
  }
  const p = inDesktop(name);
  let st;
  try {
    st = statSync(p);
  } catch {
    return 'failed';
  }
  if (st.isFile() && name.endsWith('.desktop')) {
    // Like other desktops: an app shortcut only runs if it is marked executable, so a
    // downloaded .desktop file can't run commands just by being double-clicked.
    if (!(st.mode & 0o100)) return 'untrusted';
    return (await launchDesktopFile(p)).ok ? 'ok' : 'failed';
  }
  return (await openPath(p)) ? 'ok' : 'failed';
}

function rename(name: string, next: string): FileResult {
  if (name.startsWith('::')) return { ok: false, error: 'invalid' };
  const dir = desktopDir();
  if (!existsSync(path.join(dir, name))) return { ok: false, error: 'failed' };
  if (name === next) return { ok: true, name };
  if (existsSync(path.join(dir, next))) return { ok: false, error: 'exists' };
  try {
    renameSync(path.join(dir, name), path.join(dir, next));
  } catch {
    return { ok: false, error: 'failed' };
  }
  if (positions[name]) {
    positions[next] = positions[name]!;
    delete positions[name];
  }
  relist();
  return { ok: true, name: next };
}

function move(moves: { name: string; col: number; row: number }[]): void {
  if (getSettings().desktop.arrange === 'grid') return relist(); // kept in order: back in place
  for (const m of moves) positions[m.name] = freeSpot(m.col, m.row);
  relist();
}

function moveInto(names: string[], folder: string): FileResult {
  if (folder.startsWith('::')) return { ok: false, error: 'invalid' };
  names = names.filter((n) => !n.startsWith('::'));
  const dir = desktopDir();
  const target = path.join(dir, folder);
  try {
    if (!statSync(target).isDirectory()) return { ok: false, error: 'invalid' };
    for (const n of names) {
      if (n === folder) continue;
      renameSync(path.join(dir, n), path.join(target, uniqueName(target, n)));
    }
  } catch {
    relist();
    return { ok: false, error: 'failed' };
  }
  relist();
  return { ok: true };
}

function newFolder(col: number, row: number): FileResult {
  const dir = ensureDir(desktopDir());
  const name = uniqueName(dir, translate(getSettings().language, 'desktop.newFolderName'));
  try {
    mkdirSync(path.join(dir, name));
  } catch {
    return { ok: false, error: 'failed' };
  }
  // (in grid mode relist() puts it in order and ignores this)
  if (getSettings().desktop.arrange === 'free') positions[name] = freeSpot(col, row);
  relist();
  return { ok: true, name };
}

function info(name: string): FileInfo | null {
  const p = inDesktop(name);
  try {
    const st = statSync(p);
    const item = desktop.get().items.find((i) => i.name === name);
    const folder = st.isDirectory();
    return {
      name,
      kind: item?.kind ?? (folder ? 'folder' : 'file'),
      mime: folder ? 'inode/directory' : mimeOf(name),
      size: folder ? readdirSync(p).length : st.size,
      path: p,
      modified: st.mtimeMs,
      icon: item?.icon ?? null,
    };
  } catch {
    return null;
  }
}

function createShortcut(appId: string): FileResult {
  const dir = ensureDir(desktopDir());
  const app = getApp(appId);
  if (!app) return { ok: false, error: 'invalid' };
  try {
    let name: string;
    if (appId.startsWith('lithe:')) {
      const id = appId.slice('lithe:'.length);
      name = uniqueName(dir, `${id}.desktop`);
      writeFileSync(
        path.join(dir, name),
        `[Desktop Entry]\nType=Application\nName=${app.name}\nExec=lithe-ctl app ${id}\nX-Lithe-App=${id}\n`
      );
    } else {
      const entry = getEntry(appId);
      if (!entry) return { ok: false, error: 'invalid' };
      name = uniqueName(dir, path.basename(entry.file));
      copyFileSync(entry.file, path.join(dir, name));
    }
    chmodSync(path.join(dir, name), 0o755); // trusted: we made it
    relist();
    return { ok: true, name };
  } catch (e) {
    console.error('[desktop] cannot create shortcut:', e);
    return { ok: false, error: 'failed' };
  }
}

async function chooseWallpaper(parent: BrowserWindow | null): Promise<void> {
  const chosen = await pickFiles(
    {
      mode: 'open',
      title: translate(getSettings().language, 'desktop.chooseWallpaper'),
      defaultPath: picturesDir(HOME),
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'],
      pictures: true,
    },
    parent
  );
  const file = chosen?.[0];
  if (file) {
    const recent = getSettings().recentWallpapers.filter((p) => p !== file);
    updateSettings({ wallpaper: file, recentWallpapers: [file, ...recent].slice(0, 8) });
  }
}

function updateWallpaper(): void {
  const s = getSettings();
  wallpaper.set(s.wallpaper.startsWith('builtin:') ? null : fileUrl(s.wallpaper));
  recentWallpapers.set(Object.fromEntries(s.recentWallpapers.map((p) => [p, fileUrl(p)])));
  lockPicture.set(s.lockscreen.picture ? fileUrl(s.lockscreen.picture) : null);
}

/** The screen in LitheOS units (÷ the UI scale): only pages (the desktop's grid) use it. */
function updateDisplay(): void {
  const d = screen.getPrimaryDisplay();
  const k = uiScale();
  const u = (r: Electron.Rectangle) => ({
    x: Math.round(r.x / k),
    y: Math.round(r.y / k),
    width: Math.round(r.width / k),
    height: Math.round(r.height / k),
  });
  const next = { bounds: u(d.bounds), workArea: u(d.workArea) };
  if (JSON.stringify(next) === JSON.stringify(display.get())) return;
  display.set(next);
  relist();
}

export function startFiles(): void {
  startBrowse();
  startWallpaperExtras();
  startDrives();
  updateDisplay();
  screen.on('display-metrics-changed', updateDisplay);
  screen.on('display-added', updateDisplay);
  screen.on('display-removed', updateDisplay);
  onScaleChange(() => updateDisplay());
  updateWallpaper();
  onSettingsChange((s, prev) => {
    if (
      s.wallpaper !== prev.wallpaper ||
      s.lockscreen.picture !== prev.lockscreen.picture ||
      s.recentWallpapers.join('\n') !== prev.recentWallpapers.join('\n')
    ) {
      updateWallpaper();
    }
    if (s.language !== prev.language || JSON.stringify(s.desktop) !== JSON.stringify(prev.desktop)) relist();
  });
  onPlacesChange(() => {
    if (getSettings().desktop.showDrives) relist();
  });

  const dir = desktopDir();
  try {
    ensureDir(dir);
  } catch {
    // read-only home
  }
  relist();
  const soon = debounce(relist, 150);
  try {
    watch(dir, soon);
  } catch (e) {
    console.error('[desktop] cannot watch the desktop folder:', e);
  }

  handle('desktop:open', (_e, name) => (validName(name) ? open(name) : 'failed'));
  on('desktop:trustAndOpen', (_e, name) => {
    if (!validName(name)) return;
    try {
      const p = inDesktop(name);
      chmodSync(p, statSync(p).mode | 0o100);
      void launchDesktopFile(p);
    } catch (e) {
      console.error('[desktop] cannot trust shortcut:', e);
    }
  });
  handle('desktop:rename', (_e, name, next) =>
    validName(name) && validName(next) ? rename(name, next) : ({ ok: false, error: 'invalid' } satisfies FileResult)
  );
  handle('desktop:trash', (_e, names) => {
    if (!Array.isArray(names) || !names.every(validName)) return { ok: false, error: 'invalid' };
    try {
      for (const n of names) if (!n.startsWith('::')) trashItem(inDesktop(n));
    } catch (e) {
      console.error('[desktop] trash failed:', e);
      relist();
      return { ok: false, error: 'failed' };
    }
    relist();
    return { ok: true };
  });
  on('desktop:move', (_e, moves) => {
    if (!Array.isArray(moves)) return;
    const ok = moves.filter(
      (m): m is { name: string; col: number; row: number } => !!m && validName(m.name) && isNum(m.col) && isNum(m.row)
    );
    if (ok.length) move(ok);
  });
  handle('desktop:moveInto', (_e, names, folder) =>
    Array.isArray(names) && names.every(validName) && validName(folder)
      ? moveInto(names, folder)
      : ({ ok: false, error: 'invalid' } satisfies FileResult)
  );
  handle('desktop:newFolder', (_e, col, row) => newFolder(isNum(col) ? col : 0, isNum(row) ? row : 0));
  handle('desktop:info', (_e, name) => (validName(name) ? info(name) : null));
  handle('desktop:createShortcut', (_e, appId) =>
    isStr(appId, 512) ? createShortcut(appId) : ({ ok: false, error: 'invalid' } satisfies FileResult)
  );
  on('desktop:chooseWallpaper', (e) => {
    // from Settings: a dialog of that window; from the desktop: a dialog on its own
    const win = BrowserWindow.fromWebContents(e.sender);
    void chooseWallpaper(win && allAppWindows().some((w) => w.win === win) ? win : null);
  });
}
