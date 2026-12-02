import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * File types from the shared-mime-info database (/usr/share/mime/globs2), and the icon names
 * the icon themes use for them. Falls back to a small built-in table (Windows development).
 */

let byExt: Map<string, string> | null = null;
let genericIcons: Map<string, string> | null = null;

const BUILTIN: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', mp3: 'audio/mpeg',
  ogg: 'audio/ogg', wav: 'audio/x-wav', mp4: 'video/mp4', mkv: 'video/x-matroska', webm: 'video/webm',
  zip: 'application/zip', gz: 'application/gzip', tar: 'application/x-tar', deb: 'application/vnd.debian.binary-package',
  html: 'text/html', json: 'application/json', sh: 'application/x-shellscript', odt: 'application/vnd.oasis.opendocument.text',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', iso: 'application/x-cd-image',
  desktop: 'application/x-desktop',
};

function load(): void {
  byExt = new Map(Object.entries(BUILTIN));
  genericIcons = new Map();
  try {
    // "weight:mime/type:*.ext[:flags]", highest weights first
    const weights = new Map<string, number>();
    for (const line of readFileSync('/usr/share/mime/globs2', 'utf8').split('\n')) {
      if (!line || line.startsWith('#')) continue;
      const [w, mime, glob] = line.split(':');
      const m = glob ? /^\*\.([^*?[\]]+)$/.exec(glob) : null;
      if (!m || !mime) continue;
      const ext = m[1]!.toLowerCase();
      if ((weights.get(ext) ?? -1) < Number(w)) {
        weights.set(ext, Number(w));
        byExt.set(ext, mime);
      }
    }
  } catch {
    // no shared-mime-info: built-in table only
  }
  try {
    for (const line of readFileSync('/usr/share/mime/generic-icons', 'utf8').split('\n')) {
      const [mime, icon] = line.split(':');
      if (mime && icon) genericIcons.set(mime, icon);
    }
  } catch {
    // fine
  }
}

export function mimeOf(file: string): string {
  if (!byExt) load();
  const ext = path.extname(file).slice(1).toLowerCase();
  return byExt!.get(ext) ?? 'application/octet-stream';
}

/** Icon names for a type, most specific first ("image/png" -> image-png, image-x-generic). */
export function mimeIconNames(mime: string): string[] {
  if (!genericIcons) load();
  const major = mime.split('/')[0] ?? 'application';
  return [
    mime.replace('/', '-'),
    genericIcons!.get(mime) ?? '',
    `${major}-x-generic`,
    'text-x-generic',
    'application-x-generic',
  ].filter(Boolean);
}
