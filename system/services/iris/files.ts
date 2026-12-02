import { existsSync, lstatSync, realpathSync } from 'node:fs';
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
