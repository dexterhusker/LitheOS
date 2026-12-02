import { closeSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveTarget } from './files';

/**
 * What @file, @folder and @terminal put in front of a model. The user picks them (our file
 * dialog), so they don't need the "read your files" switch, which is about what a model may
 * fetch by itself. Keys, passwords and LitheOS's own settings stay out all the same.
 */

export type Collected = { ok: true; text: string; truncated: boolean } | { ok: false; error: 'protected' | 'unreadable' | 'empty' };

const MAX_FILE = 4 * 1024 * 1024;
const MAX_LISTED = 200;
const MAX_DEPTH = 3;
const SKIP = new Set(['node_modules', 'dist', 'build', 'target', '__pycache__', 'venv']);

/** The file's text, or null if it isn't text. */
function readText(file: string, max: number): { text: string; truncated: boolean } | null {
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > MAX_FILE) return null;
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(st.size, max * 4));
      const n = readSync(fd, buf, 0, buf.length, 0);
      const part = buf.subarray(0, n);
      if (part.includes(0)) return null;
      const text = part.toString('utf8');
      return { text: text.slice(0, max), truncated: text.length > max || n < st.size };
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function collectFile(file: string, home: string, level: number, max: number): Collected {
  const r = resolveTarget(file, home, level);
  if (!r.ok) return { ok: false, error: 'protected' };
  const read = readText(r.path, max);
  if (!read) return { ok: false, error: 'unreadable' };
  return read.text.trim() ? { ok: true, ...read } : { ok: false, error: 'empty' };
}

/** The folder's files by name, then the contents of the text files that fit. */
export function collectFolder(dir: string, home: string, level: number, max: number): Collected {
  const root = resolveTarget(dir, home, level);
  if (!root.ok) return { ok: false, error: 'protected' };
  const files: string[] = [];
  const listing: string[] = [];
  let cut = false;
  const walk = (d: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      // links could lead anywhere; hidden files are where secrets live
      if (e.name.startsWith('.') || e.isSymbolicLink() || SKIP.has(e.name)) continue;
      if (listing.length >= MAX_LISTED) {
        cut = true;
        return;
      }
      const full = path.join(d, e.name);
      const rel = path.relative(root.path, full);
      if (e.isDirectory()) {
        listing.push(`${rel}/`);
        if (depth < MAX_DEPTH) walk(full, depth + 1);
      } else if (e.isFile()) {
        listing.push(rel);
        files.push(full);
      }
    }
  };
  walk(root.path, 1);
  if (!listing.length) return { ok: false, error: 'empty' };
  let text = listing.join('\n').slice(0, max);
  for (const file of files) {
    const room = max - text.length - 200;
    if (room < 200) {
      cut = true;
      break;
    }
    const checked = resolveTarget(file, home, level);
    const read = checked.ok ? readText(checked.path, Math.min(room, Math.floor(max / 3))) : null;
    if (!read) continue;
    cut ||= read.truncated;
    text += `\n\n----- ${path.relative(root.path, file)} -----\n${read.text}`;
  }
  return { ok: true, text, truncated: cut };
}

/** Terminal output as plain text: no colours or cursor movements, the last `max` characters. */
export function cleanTerminal(raw: string, max: number): { text: string; truncated: boolean } {
  const plain = raw
    // window titles and other "operating system commands", then every other escape sequence
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[\[\(][0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b./g, '')
    .replace(/\r+\n/g, '\n')
    // what a carriage return overwrote (progress bars)
    .split('\n')
    .map((line) => line.split('\r').filter(Boolean).at(-1) ?? '')
    .join('\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim();
  return { text: plain.slice(-max), truncated: plain.length > max };
}
