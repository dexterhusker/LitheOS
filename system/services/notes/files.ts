import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphEntity, NoteMeta } from '../../../shared/graph';

/**
 * Notes on disk: plain Markdown files in one folder (and one level of sub-folders). The files
 * are the truth; the Personal Graph only indexes them. Electron-free, so the tests drive it.
 */

export const MAX_NOTE = 1024 * 1024;

const within = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);

/** The real path of `p` when it is a Markdown file inside `root` (links followed), else null. */
export function notePath(root: string, p: string): string | null {
  if (!p || p.includes('\0') || !path.isAbsolute(p) || !p.toLowerCase().endsWith('.md')) return null;
  try {
    const real = existsSync(p) ? realpathSync(p) : path.join(realpathSync(path.dirname(p)), path.basename(p));
    return within(real, realpathSync(root)) ? real : null;
  } catch {
    return null;
  }
}

/** The first line with words in it, without Markdown marks, cut to 120 characters. */
export function previewOf(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const clean = line.replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s*)/, '').replace(/[*_`]/g, '').trim();
    if (clean) return clean.slice(0, 120);
  }
  return '';
}

/** A file name from a title: no slashes or control characters, not hidden, not empty. */
export function fileNameFor(title: string): string {
  // a title is not a path: "../x" is "x"; slashes and "." and ".." parts go
  const parts = title
    .split(/[\\/]/)
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  const clean = parts
    .join(' ')
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return clean || 'Untitled';
}

/** A name in `dir` that is not taken ("Idea.md", "Idea 2.md"...). */
export function freeName(dir: string, stem: string): string {
  for (let n = 1; n < 10000; n++) {
    const name = n === 1 ? `${stem}.md` : `${stem} ${n}.md`;
    if (!existsSync(path.join(dir, name))) return path.join(dir, name);
  }
  return path.join(dir, `${stem} ${Date.now()}.md`);
}

export function listNotes(root: string): NoteMeta[] {
  const out: NoteMeta[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: import('node:fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const file = path.join(dir, e.name);
      if (e.isDirectory() && depth < 1) walk(file, depth + 1);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        try {
          const st = statSync(file);
          if (st.size > MAX_NOTE) continue;
          out.push({ path: file, name: e.name.replace(/\.md$/i, ''), preview: previewOf(readFileSync(file, 'utf8').slice(0, 2000)), updated: st.mtimeMs });
        } catch {
          // gone while we looked
        }
      }
    }
  };
  mkdirSync(root, { recursive: true });
  walk(root, 0);
  return out.sort((a, b) => b.updated - a.updated);
}

/** Atomic: a crash while saving never leaves half a note. */
export function writeNote(file: string, text: string): boolean {
  if (text.length > MAX_NOTE) return false;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.lithe-save`);
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    return true;
  } catch (e) {
    console.error('[notes] cannot save:', (e as Error).message);
    return false;
  }
}

export const noteEntity = (file: string, text: string, mtime: number): GraphEntity => ({
  id: file,
  app: 'notes',
  kind: 'Note',
  title: path.basename(file).replace(/\.md$/i, ''),
  body: text,
  path: file,
  updated: mtime,
});
