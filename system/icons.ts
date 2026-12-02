import { protocol } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_HOME, HOME } from './env';

/**
 * Icons and pictures for the windows.
 *
 * Renderers never get file paths to load: system/ resolves a file (an app icon, the wallpaper)
 * and hands out an opaque URL `lithe://f/<token>`; only files registered here can be served.
 * Icon names are resolved through the freedesktop icon themes (Adwaita, then hicolor, then
 * /usr/share/pixmaps), choosing the best size; png and svg only (browsers can't show xpm).
 */

// ------------------------------------------------------------------ the lithe:// protocol

const files = new Map<string, string>();
const buffers = new Map<string, { data: Buffer; mime: string }>();

/** Must run before the app is ready. */
export function registerLitheScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'lithe', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};
export const isPicture = (p: string) => path.extname(p).toLowerCase() in MIME;

export function startLitheProtocol(): void {
  protocol.handle('lithe', async (req) => {
    const u = new URL(req.url);
    const token = u.pathname.slice(1);
    const headers = { 'cache-control': 'max-age=31536000, immutable' };
    if (u.hostname === 'b') {
      const b = buffers.get(token);
      if (b) return new Response(new Uint8Array(b.data), { headers: { ...headers, 'content-type': b.mime } });
    } else if (u.hostname === 'f') {
      const p = files.get(token);
      if (p) {
        try {
          const data = await readFile(p);
          const type = MIME[path.extname(p).toLowerCase()] ?? 'application/octet-stream';
          return new Response(new Uint8Array(data), { headers: { ...headers, 'content-type': type } });
        } catch {
          // gone since it was registered
        }
      }
    }
    return new Response(null, { status: 404 });
  });
}

const hash = (s: string | Buffer) => createHash('sha1').update(s).digest('hex').slice(0, 24);

/** A URL for a picture file (the token changes when the file changes, so caches refresh). */
export function fileUrl(p: string): string | null {
  if (!isPicture(p)) return null;
  let stamp = '';
  try {
    stamp = String(statSync(p).mtimeMs);
  } catch {
    return null;
  }
  const token = hash(`${p}\n${stamp}`);
  files.set(token, p);
  return `lithe://f/${token}`;
}

/** A URL for an in-memory picture (PNG made from raw pixels). */
export function bufferUrl(data: Buffer, mime = 'image/png'): string {
  const token = hash(data);
  buffers.set(token, { data, mime });
  return `lithe://b/${token}`;
}

export function releaseBufferUrl(url: string | null): void {
  if (url?.startsWith('lithe://b/')) buffers.delete(url.slice('lithe://b/'.length));
}

// ------------------------------------------------------------------ icon themes

interface DirInfo {
  size: number;
  scale: number;
  type: 'Fixed' | 'Scalable' | 'Threshold';
  min: number;
  max: number;
  threshold: number;
}
interface Candidate {
  file: string;
  dir: DirInfo;
}
interface Theme {
  name: string;
  inherits: string[];
  index: Map<string, Candidate[]>;
}

/** XDG data dirs, most important first, plus flatpak exports. */
export function dataDirs(): string[] {
  const sys = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
  const all = [
    DATA_HOME,
    ...sys,
    path.join(DATA_HOME, 'flatpak/exports/share'),
    '/var/lib/flatpak/exports/share',
  ];
  return [...new Set(all.map((d) => path.resolve(d)))];
}

const iconBases = () => [path.join(HOME, '.icons'), ...dataDirs().map((d) => path.join(d, 'icons'))];

/** Parses an ini-style file (index.theme, .desktop) into groups of key/value pairs. */
export function parseIni(text: string): Map<string, Map<string, string>> {
  const groups = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      const name = line.slice(1, -1);
      current = groups.get(name) ?? new Map();
      groups.set(name, current);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0 || !current) continue;
    const key = line.slice(0, eq).trim();
    if (!current.has(key)) current.set(key, line.slice(eq + 1).trim());
  }
  return groups;
}

function loadTheme(name: string): Theme | null {
  const bases = iconBases().filter((b) => existsSync(path.join(b, name)));
  const indexFile = bases.map((b) => path.join(b, name, 'index.theme')).find((f) => existsSync(f));
  if (!indexFile) return null;
  let ini: Map<string, Map<string, string>>;
  try {
    ini = parseIni(readFileSync(indexFile, 'utf8'));
  } catch {
    return null;
  }
  const head = ini.get('Icon Theme');
  const dirNames = [
    ...(head?.get('Directories') ?? '').split(','),
    ...(head?.get('ScaledDirectories') ?? '').split(','),
  ]
    .map((d) => d.trim())
    .filter(Boolean);
  const index = new Map<string, Candidate[]>();
  for (const dirName of new Set(dirNames)) {
    const g = ini.get(dirName);
    const size = Number(g?.get('Size') ?? 0);
    if (!g || !size) continue;
    const type = (g.get('Type') ?? 'Threshold') as DirInfo['type'];
    const dir: DirInfo = {
      size,
      scale: Number(g.get('Scale') ?? 1) || 1,
      type: type === 'Fixed' || type === 'Scalable' ? type : 'Threshold',
      min: Number(g.get('MinSize') ?? size),
      max: Number(g.get('MaxSize') ?? size),
      threshold: Number(g.get('Threshold') ?? 2),
    };
    for (const base of bases) {
      let entries: string[];
      try {
        entries = readdirSync(path.join(base, name, dirName));
      } catch {
        continue;
      }
      for (const f of entries) {
        const ext = path.extname(f);
        if (ext !== '.png' && ext !== '.svg') continue;
        const icon = f.slice(0, -ext.length);
        const list = index.get(icon) ?? [];
        list.push({ file: path.join(base, name, dirName, f), dir });
        index.set(icon, list);
      }
    }
  }
  const inherits = (head?.get('Inherits') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return { name, inherits, index };
}

let themes: Theme[] | null = null;
/** The user's icon theme (Settings → Theme); '' = Adwaita. */
let chosenTheme = '';

/** Use another icon theme (the app icons are looked up again). */
export function setIconTheme(name: string): void {
  if (name === chosenTheme) return;
  chosenTheme = name;
  themes = null;
}

/** The theme chain: Adwaita and what it inherits, hicolor last (as the spec requires). */
function themeChain(): Theme[] {
  if (themes) return themes;
  const out: Theme[] = [];
  const seen = new Set<string>();
  const add = (name: string) => {
    if (seen.has(name) || name === 'hicolor') return;
    seen.add(name);
    const theme = loadTheme(name);
    if (!theme) return;
    out.push(theme);
    theme.inherits.forEach(add);
  };
  add(process.env.LITHE_ICON_THEME || chosenTheme || 'Adwaita');
  add('Adwaita'); // a theme that lacks an icon falls back to Adwaita's
  const hicolor = loadTheme('hicolor');
  if (hicolor) out.push(hicolor);
  themes = out;
  return out;
}

/** Forget the icon index (icons were installed or removed); rebuilt on next use. */
export function invalidateIcons(): void {
  themes = null;
}

function distance(dir: DirInfo, size: number): number {
  const s = dir.size * dir.scale;
  if (dir.type === 'Scalable') return size < dir.min ? dir.min - size : size > dir.max ? size - dir.max : 0;
  if (dir.type === 'Threshold') return Math.abs(s - size) <= dir.threshold ? 0 : Math.abs(s - size);
  return Math.abs(s - size);
}

function best(list: Candidate[], size: number): string {
  let pick = list[0]!;
  let pickScore = Number.POSITIVE_INFINITY;
  for (const c of list) {
    // smaller is better: size distance, then prefer svg, then prefer larger bitmaps (scaling down)
    const score =
      distance(c.dir, size) * 1000 + (c.file.endsWith('.svg') ? 0 : 1) * 10 + (c.dir.size >= size ? 0 : 1);
    if (score < pickScore) {
      pick = c;
      pickScore = score;
    }
  }
  return pick.file;
}

/** The file of an icon by name (or absolute path), or null. */
export function findIcon(name: string, size = 128): string | null {
  if (!name) return null;
  if (path.isAbsolute(name)) {
    if (isPicture(name) && existsSync(name)) return name;
    // e.g. /usr/share/pixmaps/foo.xpm: try a png/svg next to it, then the theme by base name
    const stem = path.basename(name, path.extname(name));
    for (const ext of ['.svg', '.png']) {
      const sibling = path.join(path.dirname(name), stem + ext);
      if (existsSync(sibling)) return sibling;
    }
    name = stem;
  }
  // "Icon=foo.png" is wrong per spec but common
  const clean = /\.(png|svg|xpm)$/i.test(name) ? name.slice(0, -4) : name;
  for (const theme of themeChain()) {
    const list = theme.index.get(clean);
    if (list?.length) return best(list, size);
  }
  for (const d of dataDirs()) {
    for (const ext of ['.svg', '.png']) {
      const p = path.join(d, 'pixmaps', clean + ext);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

/** URL of an icon by name, trying each name in turn. */
export function iconUrl(names: string | string[], size = 128): string | null {
  for (const n of Array.isArray(names) ? names : [names]) {
    const file = findIcon(n, size);
    if (file) return fileUrl(file);
  }
  return null;
}
