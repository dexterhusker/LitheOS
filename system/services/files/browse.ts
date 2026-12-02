import { clipboard, type WebContents } from 'electron';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  watch,
  type FSWatcher,
} from 'node:fs';
import { cp, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { translate } from '../../../shared/i18n';
import { TRASH_PATH, type FileEntry, type FileInfo, type FilesResult, type FolderListing } from '../../../shared/ipc';
import { fold } from '../../../shared/search';
import { DATA_HOME, debounce } from '../../env';
import { handle, isBool, isStr, on } from '../../hub';
import { iconUrl } from '../../icons';
import { launchApp } from '../apps';
import { getSettings } from '../settings';
import { mimeIconNames, mimeOf } from './mime';
import { appsForPath, openPath } from './open';
import { isProtectedPath } from './drives';
import { trashItem } from './trash';

/**
 * Files (the app): folders, copy/move/rename, the freedesktop Trash, search, the clipboard.
 * The Files window may browse anything the user can read; every path is checked to be absolute
 * and every name to be a plain name, and nothing is deleted outside the Trash except by
 * "Delete Immediately" from inside the Trash.
 */

const TRASH = path.join(DATA_HOME, 'Trash');
const TRASH_FILES = path.join(TRASH, 'files');
const TRASH_INFO = path.join(TRASH, 'info');

export const validPath = (p: unknown): p is string => isStr(p, 4096) && path.isAbsolute(p) && !p.includes('\0');
const validName = (n: unknown): n is string =>
  isStr(n, 255) && n.length > 0 && n !== '.' && n !== '..' && !n.includes('/') && !n.includes('\0');

const iconCache = new Map<string, string | null>();
export function iconForMime(mime: string): string | null {
  if (!iconCache.has(mime)) iconCache.set(mime, iconUrl(mime === 'inode/directory' ? ['folder'] : mimeIconNames(mime), 64));
  return iconCache.get(mime) ?? null;
}

async function entryFor(dir: string, name: string): Promise<FileEntry | null> {
  const p = path.join(dir, name);
  try {
    const st = await stat(p);
    const folder = st.isDirectory();
    const mime = folder ? 'inode/directory' : mimeOf(name);
    return {
      name,
      path: p,
      kind: folder ? 'folder' : name.endsWith('.desktop') ? 'app' : 'file',
      mime,
      size: folder ? -1 : st.size,
      modified: st.mtimeMs,
      icon: iconForMime(mime),
      hidden: name.startsWith('.'),
    };
  } catch {
    return null; // broken link or gone
  }
}

/** "name.txt" taken -> "name 2.txt". */
export function uniqueIn(dir: string, wanted: string): string {
  if (!existsSync(path.join(dir, wanted))) return wanted;
  const ext = path.extname(wanted);
  const stem = ext && ext !== wanted ? wanted.slice(0, -ext.length) : wanted;
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${stem} ${n}${ext}`;
    if (!existsSync(path.join(dir, candidate))) return candidate;
  }
  return `${stem} ${Date.now()}${ext}`;
}

// ------------------------------------------------------------------ the Trash

function parseTrashInfo(name: string): { originalPath: string; deleted: number } | null {
  try {
    const text = readFileSync(path.join(TRASH_INFO, `${name}.trashinfo`), 'utf8');
    const p = /^Path=(.*)$/m.exec(text)?.[1];
    const d = /^DeletionDate=(.*)$/m.exec(text)?.[1];
    if (!p) return null;
    return { originalPath: decodeURIComponent(p), deleted: d ? new Date(d).getTime() : 0 };
  } catch {
    return null;
  }
}

async function listTrash(): Promise<FolderListing> {
  let names: string[] = [];
  try {
    names = readdirSync(TRASH_FILES);
  } catch {
    names = [];
  }
  const entries: FileEntry[] = [];
  for (const name of names) {
    const e = await entryFor(TRASH_FILES, name);
    if (!e) continue;
    const info = parseTrashInfo(name);
    entries.push({ ...e, hidden: false, trash: info ?? { originalPath: '', deleted: 0 } });
  }
  return { path: TRASH_PATH, entries };
}

const inTrash = (p: string) => path.dirname(p) === TRASH_FILES;

async function restore(paths: string[]): Promise<FilesResult> {
  for (const p of paths) {
    if (!inTrash(p)) return { ok: false, error: 'invalid' };
    const name = path.basename(p);
    const info = parseTrashInfo(name);
    if (!info?.originalPath) return { ok: false, error: 'failed' };
    const dir = path.dirname(info.originalPath);
    try {
      mkdirSync(dir, { recursive: true });
      await rename(p, path.join(dir, uniqueIn(dir, path.basename(info.originalPath))));
      unlinkSync(path.join(TRASH_INFO, `${name}.trashinfo`));
    } catch (e) {
      return { ok: false, error: 'failed', message: (e as Error).message };
    }
  }
  return { ok: true };
}

async function deleteForever(paths: string[]): Promise<FilesResult> {
  for (const p of paths) {
    if (!inTrash(p)) return { ok: false, error: 'invalid' }; // only from inside the Trash
    try {
      await rm(p, { recursive: true, force: true });
      await rm(path.join(TRASH_INFO, `${path.basename(p)}.trashinfo`), { force: true });
    } catch (e) {
      return { ok: false, error: 'failed', message: (e as Error).message };
    }
  }
  return { ok: true };
}

// ------------------------------------------------------------------ copy, move

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep);

async function transfer(paths: string[], destDir: string, mode: 'copy' | 'move'): Promise<FilesResult> {
  const names: string[] = [];
  try {
    if (!statSync(destDir).isDirectory()) return { ok: false, error: 'invalid' };
  } catch {
    return { ok: false, error: 'invalid' };
  }
  for (const src of paths) {
    if (inside(destDir, src)) return { ok: false, error: 'invalid' }; // a folder into itself
    if (mode === 'move' && path.dirname(src) === destDir) continue; // already there
    const name = uniqueIn(destDir, path.basename(src));
    const dest = path.join(destDir, name);
    try {
      if (mode === 'move') {
        try {
          await rename(src, dest);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
          // another drive: copy, then remove the original
          await cp(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
          await rm(src, { recursive: true, force: true });
        }
      } else {
        await cp(src, dest, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
      }
      names.push(name);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return { ok: false, error: code === 'EACCES' || code === 'EPERM' ? 'denied' : 'failed', message: (e as Error).message };
    }
  }
  return { ok: true, names };
}

// ------------------------------------------------------------------ search

async function search(dir: string, query: string): Promise<FileEntry[]> {
  const q = fold(query);
  if (!q) return [];
  const results: FileEntry[] = [];
  const until = Date.now() + 4000;
  const queue: { d: string; depth: number }[] = [{ d: dir, depth: 0 }];
  while (queue.length && results.length < 400 && Date.now() < until) {
    const { d, depth } = queue.shift()!;
    let names: import('node:fs').Dirent[];
    try {
      names = await readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const n of names) {
      if (n.name.startsWith('.')) continue;
      if (fold(n.name).includes(q)) {
        const e = await entryFor(d, n.name);
        if (e) results.push(e);
      }
      if (n.isDirectory() && depth < 8) queue.push({ d: path.join(d, n.name), depth: depth + 1 });
    }
  }
  return results;
}

// ------------------------------------------------------------------ watching

const watchers = new Map<WebContents, Map<string, FSWatcher>>();

function watchFor(wc: WebContents, dir: string): void {
  let mine = watchers.get(wc);
  if (!mine) {
    mine = new Map();
    watchers.set(wc, mine);
    wc.once('destroyed', () => {
      for (const w of watchers.get(wc)?.values() ?? []) w.close();
      watchers.delete(wc);
    });
  }
  if (mine.has(dir)) return;
  const target = dir === TRASH_PATH ? TRASH_FILES : dir;
  const notify = debounce(() => {
    if (!wc.isDestroyed()) wc.send('lithe:files:changed', dir);
  }, 150);
  try {
    mine.set(dir, watch(target, notify));
  } catch {
    // unreadable or gone: nothing to watch
  }
}

function unwatchFor(wc: WebContents, dir: string): void {
  const w = watchers.get(wc)?.get(dir);
  w?.close();
  watchers.get(wc)?.delete(dir);
}

// ------------------------------------------------------------------ the clipboard

/**
 * Copied/cut files, shared by Files windows and the desktop. The paths also go on the system
 * clipboard as text (paste into a terminal or editor). Electron 45's clipboard has no raw
 * formats, so files copied in other file managers can't be pasted here (yet).
 */
let copied: { paths: string[]; cut: boolean } = { paths: [], cut: false };

function writeFiles(paths: string[], cut: boolean): void {
  copied = { paths, cut };
  void Promise.resolve(clipboard.writeText(paths.join('\n'))).catch(() => undefined);
}

const readFiles = () => copied;

// ------------------------------------------------------------------ IPC

export function startBrowse(): void {
  handle('files:list', async (_e, dir, showHidden) => {
    if (dir === TRASH_PATH) return listTrash();
    if (!validPath(dir)) return { error: 'missing' };
    let names: string[];
    try {
      if (!statSync(dir).isDirectory()) return { error: 'missing' };
      names = await readdir(dir);
    } catch (e) {
      return { error: (e as NodeJS.ErrnoException).code === 'EACCES' ? 'denied' : 'missing' };
    }
    const entries = (await Promise.all(names.map((n) => entryFor(dir, n)))).filter(
      (x): x is FileEntry => !!x && (isBool(showHidden) && showHidden ? true : !x.hidden)
    );
    return { path: dir, entries } satisfies FolderListing;
  });

  on('files:watch', (e, dir) => {
    if (dir === TRASH_PATH || validPath(dir)) watchFor(e.sender, dir);
  });
  on('files:unwatch', (e, dir) => {
    if (isStr(dir, 4096)) unwatchFor(e.sender, dir);
  });

  handle('files:open', (_e, p) => (validPath(p) ? openPath(p) : false));
  handle('files:openWith', async (_e, p, appId) => {
    if (!validPath(p) || !isStr(appId, 512)) return false;
    return (await launchApp(appId, [p])).ok;
  });
  handle('files:appsFor', (_e, p) => (validPath(p) ? appsForPath(p) : []));

  const paths = (v: unknown): string[] | null => (Array.isArray(v) && v.length && v.every(validPath) ? v : null);
  const PROTECTED: FilesResult = { ok: false, error: 'protected' };
  const anyProtected = (ps: string[]) => ps.some((p) => isProtectedPath(p, TRASH));
  handle('files:copy', (_e, list, dest) => {
    const ps = paths(list);
    return ps && validPath(dest) ? transfer(ps, dest, 'copy') : { ok: false, error: 'invalid' };
  });
  handle('files:move', (_e, list, dest) => {
    const ps = paths(list);
    if (!ps || !validPath(dest)) return { ok: false, error: 'invalid' };
    return anyProtected(ps) ? PROTECTED : transfer(ps, dest, 'move');
  });
  handle('files:rename', async (_e, p, name): Promise<FilesResult> => {
    if (!validPath(p) || !validName(name)) return { ok: false, error: 'invalid' };
    if (isProtectedPath(p, TRASH)) return PROTECTED;
    const dest = path.join(path.dirname(p), name);
    if (dest === p) return { ok: true, names: [name] };
    if (existsSync(dest)) return { ok: false, error: 'exists' };
    try {
      await rename(p, dest);
      return { ok: true, names: [name] };
    } catch (e) {
      return { ok: false, error: 'failed', message: (e as Error).message };
    }
  });
  handle('files:newFolder', (_e, dir): FilesResult => {
    if (!validPath(dir)) return { ok: false, error: 'invalid' };
    const name = uniqueIn(dir, translate(getSettings().language, 'desktop.newFolderName'));
    try {
      mkdirSync(path.join(dir, name));
      return { ok: true, names: [name] };
    } catch (e) {
      return { ok: false, error: (e as NodeJS.ErrnoException).code === 'EACCES' ? 'denied' : 'failed' };
    }
  });
  handle('files:trash', (_e, list): FilesResult => {
    const ps = paths(list);
    if (!ps) return { ok: false, error: 'invalid' };
    if (anyProtected(ps)) return PROTECTED;
    try {
      for (const p of ps) trashItem(p);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: 'failed', message: (e as Error).message };
    }
  });
  handle('files:restore', (_e, list) => {
    const ps = paths(list);
    return ps ? restore(ps) : { ok: false, error: 'invalid' };
  });
  handle('files:deleteForever', (_e, list) => {
    const ps = paths(list);
    return ps ? deleteForever(ps) : { ok: false, error: 'invalid' };
  });
  handle('files:emptyTrash', async () => {
    let names: string[] = [];
    try {
      names = readdirSync(TRASH_FILES);
    } catch {
      return { ok: true };
    }
    return deleteForever(names.map((n) => path.join(TRASH_FILES, n)));
  });
  handle('files:info', (_e, p): FileInfo | null => {
    if (!validPath(p)) return null;
    try {
      const st = statSync(p);
      const folder = st.isDirectory();
      const mime = folder ? 'inode/directory' : mimeOf(p);
      return {
        name: path.basename(p),
        kind: folder ? 'folder' : p.endsWith('.desktop') ? 'app' : 'file',
        mime,
        size: folder ? readdirSync(p).length : st.size,
        path: p,
        modified: st.mtimeMs,
        icon: iconForMime(mime),
      };
    } catch {
      return null;
    }
  });
  handle('files:search', (_e, dir, q) => (validPath(dir) && isStr(q, 200) ? search(dir, q) : []));

  handle('clipboard:readFiles', () => readFiles());
  on('clipboard:writeFiles', (_e, list, cut) => {
    const ps = Array.isArray(list) ? list.filter(validPath) : [];
    writeFiles(ps, cut === true);
  });
  handle('clipboard:readText', () => clipboard.readText());
  on('clipboard:writeText', (_e, text) => {
    if (isStr(text, 10_000_000)) clipboard.writeText(text);
  });
}
