import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * Where Iris's file tools may go. Above level 0: only inside the home folder, never into
 * keys, passwords or LitheOS's own configuration (which holds Iris's permission switches and
 * its activity log: writing there would let it grant itself more).
 */

/** Never, at any level: Iris's own switches and its log. */
const OWN = ['.config/lithe', '.local/share/lithe'];
/** Not above level 0: keys, passwords, browser profiles. */
const SECRETS = ['.ssh', '.gnupg', '.local/share/keyrings', '.pki', '.mozilla', '.thunderbird', '.config/chromium', '.config/google-chrome', '.config/BraveSoftware', '.aws', '.kube', '.netrc', '.git-credentials'];
/** Files that run by themselves later, or steer other programs: writing one is always asked. */
const SENSITIVE = ['.bashrc', '.bash_profile', '.bash_login', '.bash_logout', '.profile', '.zshrc', '.zprofile', '.xinitrc', '.xsessionrc', '.xprofile', '.config/autostart', '.config/systemd', '.config/openbox', '.config/environment.d', '.local/bin', '.local/share/applications', '.continue', '.gitconfig'];

const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

const within = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);

export type Resolved = { ok: true; path: string; exists: boolean; sensitive: boolean } | { ok: false; reason: 'protected' | 'invalid' };

const XDG_NAMES = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos'];

/**
 * Models write "~/desktop" or "documents/a.txt" for the XDG folders. When that spelling isn't
 * a folder but the capitalised one is, it means that one (Linux is case-sensitive).
 */
export function xdgCase(wanted: string, home: string): string {
  const rel = path.relative(home, wanted);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return wanted;
  const [first, ...rest] = rel.split(path.sep);
  const proper = XDG_NAMES.find((n) => n.toLowerCase() === first!.toLowerCase());
  if (!proper || proper === first || existsSync(path.join(home, first!)) || !existsSync(path.join(home, proper))) return wanted;
  return path.join(home, proper, ...rest);
}

/** `given` as the real file it would touch: links followed, ".." gone. */
export function resolveTarget(given: string, home: string, level: number): Resolved {
  if (!given || given.length > 4096 || given.includes('\0')) return { ok: false, reason: 'invalid' };
  const expanded = given === '~' ? home : given.startsWith('~/') ? path.join(home, given.slice(2)) : given;
  const wanted = xdgCase(path.resolve(home, expanded), home);
  // follow links in the part that exists
  let base = wanted;
  const rest: string[] = [];
  while (!existsSync(base) && path.dirname(base) !== base) {
    try {
      // a link to nowhere: writing "to it" would create its target, wherever that is
      if (lstatSync(base).isSymbolicLink()) return { ok: false, reason: 'protected' };
    } catch {
      // nothing there
    }
    rest.unshift(path.basename(base));
    base = path.dirname(base);
  }
  const target = path.join(real(base), ...rest);
  const realHome = real(home);
  const inHome = (rel: string) => within(target, path.join(realHome, rel)) || within(target, real(path.join(realHome, rel)));
  if (OWN.some(inHome)) return { ok: false, reason: 'protected' };
  if (level > 0 && (!within(target, realHome) || target === realHome || SECRETS.some(inHome))) return { ok: false, reason: 'protected' };
  return { ok: true, path: target, exists: existsSync(target), sensitive: SENSITIVE.some(inHome) };
}

// ------------------------------------------------------------------ finding what was meant

/** Extensions tried, in this order, when a name has none and no such file exists ("~/Success" → Success.txt). */
export const COMMON_EXTENSIONS = ['.txt', '.md', '.pdf', '.csv', '.json', '.docx', '.doc', '.odt', '.rtf', '.png', '.jpg', '.jpeg'] as const;

export type Located =
  | { ok: true; path: string; via: 'exact' | 'extension' | 'name'; extension: string }
  /** `candidates`: names in the same folder that look like what was meant (maybe none). */
  | { ok: false; reason: 'missing' | 'ambiguous'; candidates: string[] };

const MAX_CANDIDATES = 8;

/**
 * Where a file that may not exist under exactly that name really is: the name with one of the
 * common extensions, or the same name in other letter case, or the one file whose name starts
 * with it. Several possible files are never guessed between: they are listed instead. Only the
 * folder the path names is looked into.
 */
export function locateExisting(wanted: string): Located {
  if (existsSync(wanted)) return { ok: true, path: wanted, via: 'exact', extension: '' };
  const dir = path.dirname(wanted);
  const base = path.basename(wanted);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return { ok: false, reason: 'missing', candidates: [] };
  }
  const lower = base.toLowerCase();
  const found = (tier: string[], via: 'extension' | 'name'): Located | null => {
    if (tier.length === 1) return { ok: true, path: path.join(dir, tier[0]!), via, extension: via === 'extension' ? path.extname(tier[0]!) : '' };
    if (tier.length > 1) return { ok: false, reason: 'ambiguous', candidates: tier.slice(0, MAX_CANDIDATES) };
    return null;
  };
  // 1. the name plus a common extension (exact case first)
  const withExt = COMMON_EXTENSIONS.flatMap((ext) => names.filter((n) => n === base + ext));
  const byExt = found(withExt, 'extension');
  if (byExt) return byExt;
  // 2. the same name in other letter case, with or without an extension
  const sameName = names.filter((n) => n.toLowerCase() === lower || COMMON_EXTENSIONS.some((e) => n.toLowerCase() === lower + e));
  const byCase = found(sameName, 'name');
  if (byCase) return byCase;
  // 3. a name that starts with it (only when that is one file)
  const starts = names.filter((n) => !n.startsWith('.') && n.toLowerCase().startsWith(lower) && lower.length >= 3);
  const byPrefix = found(starts, 'name');
  if (byPrefix) return byPrefix;
  // nothing: say what is nearby
  const near = names.filter((n) => !n.startsWith('.') && lower.length >= 2 && n.toLowerCase().includes(lower)).slice(0, MAX_CANDIDATES);
  return { ok: false, reason: 'missing', candidates: near };
}

/** The entries of a folder as lines ("Documents/", "notes.txt"), folders first. */
export function listFolder(dir: string, max = 200): { lines: string[]; total: number } {
  const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith('.'));
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  return { lines: entries.slice(0, max).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)), total: entries.length };
}
