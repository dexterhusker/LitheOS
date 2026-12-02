import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { PdfAnnotation, PreviewFile, PreviewKind } from '../../../shared/graph';

/**
 * What Preview can show, by file name: images, PDF, text, Markdown, audio and video (as far as
 * Chromium plays them). Electron-free, so the tests drive it.
 */

const BY_EXT: Record<string, { kind: PreviewKind; mime: string }> = {
  png: { kind: 'image', mime: 'image/png' },
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  gif: { kind: 'image', mime: 'image/gif' },
  webp: { kind: 'image', mime: 'image/webp' },
  bmp: { kind: 'image', mime: 'image/bmp' },
  svg: { kind: 'image', mime: 'image/svg+xml' },
  avif: { kind: 'image', mime: 'image/avif' },
  ico: { kind: 'image', mime: 'image/x-icon' },
  pdf: { kind: 'pdf', mime: 'application/pdf' },
  md: { kind: 'markdown', mime: 'text/markdown' },
  markdown: { kind: 'markdown', mime: 'text/markdown' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  oga: { kind: 'audio', mime: 'audio/ogg' },
  opus: { kind: 'audio', mime: 'audio/ogg' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  flac: { kind: 'audio', mime: 'audio/flac' },
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  mp4: { kind: 'video', mime: 'video/mp4' },
  webm: { kind: 'video', mime: 'video/webm' },
  ogv: { kind: 'video', mime: 'video/ogg' },
  mkv: { kind: 'video', mime: 'video/x-matroska' },
};
const TEXT_EXT = new Set(['txt', 'log', 'csv', 'tsv', 'json', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx', 'py', 'sh', 'c', 'h', 'cpp', 'rs', 'go', 'java', 'ini', 'conf', 'cfg', 'yml', 'yaml', 'toml', 'desktop', 'service', 'rc', 'sql', 'tex']);

export const MAX_TEXT = 512 * 1024;
export const MAX_BINARY = 150 * 1024 * 1024;

export function kindOf(file: string): { kind: PreviewKind; mime: string } {
  const ext = path.extname(file).slice(1).toLowerCase();
  const known = BY_EXT[ext];
  if (known) return known;
  if (TEXT_EXT.has(ext) || !ext) return { kind: 'text', mime: 'text/plain' };
  return { kind: 'other', mime: 'application/octet-stream' };
}

/** The files next to this one that Preview can show, in name order: what the arrow keys walk through. */
export function neighbours(file: string): { prev: string | null; next: string | null } {
  try {
    const dir = path.dirname(file);
    const names = readdirSync(dir)
      .filter((n) => !n.startsWith('.') && kindOf(n).kind !== 'other')
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const i = names.indexOf(path.basename(file));
    if (i < 0) return { prev: null, next: null };
    return { prev: i > 0 ? path.join(dir, names[i - 1]!) : null, next: i < names.length - 1 ? path.join(dir, names[i + 1]!) : null };
  } catch {
    return { prev: null, next: null };
  }
}

/** The facts about a file, with its text for text kinds. Null: not a readable file. */
export function describeFile(file: string): PreviewFile | null {
  try {
    const st = statSync(file);
    if (!st.isFile()) return null;
    const { kind, mime } = kindOf(file);
    const out: PreviewFile = { path: file, name: path.basename(file), kind, size: st.size, mime, neighbours: neighbours(file) };
    if (kind === 'text' || kind === 'markdown') {
      const buf = readFileSync(file).subarray(0, MAX_TEXT);
      // a NUL byte near the start: not text after all
      if (buf.subarray(0, 8192).includes(0)) return { ...out, kind: 'other', mime: 'application/octet-stream' };
      out.text = new TextDecoder('utf-8').decode(buf);
    }
    return out;
  } catch {
    return null;
  }
}

const MAX_ANNOTATIONS = 500;
const frac = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Annotations as they may be stored: only the known fields, in range. */
export function cleanAnnotations(raw: unknown): PdfAnnotation[] {
  if (!Array.isArray(raw)) return [];
  const out: PdfAnnotation[] = [];
  for (const a of raw.slice(0, MAX_ANNOTATIONS)) {
    const r = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
    if (!Number.isInteger(r.page) || (r.page as number) < 1 || (r.page as number) > 100000) continue;
    if (r.kind !== 'highlight' && r.kind !== 'note') continue;
    if (![r.x, r.y, r.w, r.h].every(frac)) continue;
    const color = typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color : '#ffd60a';
    out.push({ page: r.page as number, kind: r.kind, x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number, text: typeof r.text === 'string' ? r.text.slice(0, 1000) : '', color });
  }
  return out;
}
