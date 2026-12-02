import { readFileSync } from 'node:fs';
import type { Language } from '../../../shared/i18n';
import { findExecutable } from '../../env';
import { parseIni } from '../../icons';

/**
 * .desktop files, following the freedesktop Desktop Entry spec: escapes, localized keys,
 * string lists, and the Exec field (quoting rules and field codes).
 */

export interface DesktopEntry {
  /** Desktop file id: path below applications/ with '/' turned into '-'. */
  id: string;
  file: string;
  group: Map<string, string>;
}

export function readDesktopEntry(file: string, id: string): DesktopEntry | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const group = parseIni(text).get('Desktop Entry');
  return group ? { id, file, group } : null;
}

/** Value escapes: \s \n \t \r \\ (and \; inside lists, handled by splitList). */
export function unescapeValue(v: string): string {
  return v.replace(/\\([sntr\\;])/g, (_, c: string) =>
    c === 's' ? ' ' : c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c === ';' ? ';' : '\\'
  );
}

export function splitList(v: string | undefined): string[] {
  if (!v) return [];
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < v.length; i += 1) {
    const ch = v[i]!;
    if (ch === '\\' && v[i + 1] === ';') {
      cur += ';';
      i += 1;
    } else if (ch === ';') {
      if (cur) out.push(unescapeValue(cur));
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(unescapeValue(cur));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** A localized key: Name[es], then Name[es_XX], then the plain Name (English by convention). */
export function localized(g: Map<string, string>, key: string, lang: Language): string | undefined {
  let v = g.get(`${key}[${lang}]`);
  if (v === undefined) {
    for (const [k, val] of g) {
      if (k.startsWith(`${key}[${lang}_`) || k.startsWith(`${key}[${lang}@`)) {
        v = val;
        break;
      }
    }
  }
  if (v === undefined && lang !== 'en') v = g.get(`${key}[en]`) ?? g.get(`${key}[en_US]`);
  v ??= g.get(key);
  return v === undefined ? undefined : unescapeValue(v);
}

export const isTrue = (v: string | undefined) => v === 'true' || v === '1';

/**
 * Splits an Exec value into arguments (spec: "The Exec key"). Double-quoted arguments may
 * contain spaces; inside quotes, \" \` \$ \\ stand for the character itself.
 */
export function splitExec(exec: string): string[] {
  const args: string[] = [];
  let cur = '';
  let inQuotes = false;
  let hasArg = false;
  for (let i = 0; i < exec.length; i += 1) {
    const ch = exec[i]!;
    if (inQuotes) {
      if (ch === '\\' && i + 1 < exec.length && '"`$\\'.includes(exec[i + 1]!)) {
        cur += exec[i + 1];
        i += 1;
      } else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
      hasArg = true;
    } else if (ch === ' ' || ch === '\t') {
      if (hasArg || cur) args.push(cur);
      cur = '';
      hasArg = false;
    } else cur += ch;
  }
  if (hasArg || cur) args.push(cur);
  return args;
}

/** Whether the Exec line takes one file per start (%f %u) rather than a list (%F %U). */
export const takesOneFile = (entry: DesktopEntry) => /%[fu]/.test(entry.group.get('Exec') ?? '');

/**
 * The command line to run: field codes replaced (%i icon, %c name, %k desktop file, %f/%u one
 * file, %F/%U all files; local paths are fine for the URL codes) or removed (deprecated %d %D
 * %n %N %v %m). With %f/%u only the first file is used: start once per file.
 */
export function execArgv(entry: DesktopEntry, name: string, files: string[] = []): string[] | null {
  const exec = entry.group.get('Exec');
  if (!exec) return null;
  const icon = entry.group.get('Icon');
  const out: string[] = [];
  for (const arg of splitExec(unescapeValue(exec))) {
    if (arg === '%i') {
      if (icon) out.push('--icon', icon);
      continue;
    }
    if (arg === '%f' || arg === '%u') {
      if (files[0]) out.push(files[0]);
      continue;
    }
    if (arg === '%F' || arg === '%U') {
      out.push(...files);
      continue;
    }
    if (/^%[dDnNvm]$/.test(arg)) continue;
    const replaced = arg.replace(/%(.)/g, (_, c: string) =>
      c === '%' ? '%' : c === 'c' ? name : c === 'k' ? entry.file : c === 'f' || c === 'u' ? (files[0] ?? '') : ''
    );
    if (replaced || !/%/.test(arg)) out.push(replaced);
  }
  return out.length ? out : null;
}

/** TryExec: the app is only usable if this program exists. */
export function tryExecOk(entry: DesktopEntry): boolean {
  const tryExec = entry.group.get('TryExec');
  return !tryExec || !!findExecutable(unescapeValue(tryExec));
}

/** The program name of an Exec line, for matching windows to apps ("env FOO=1 firefox" -> firefox). */
export function execName(argv: string[] | null): string {
  if (!argv) return '';
  let i = 0;
  if (argv[0] === 'env' || argv[0]?.endsWith('/env')) {
    i = 1;
    while (argv[i]?.includes('=') || argv[i]?.startsWith('-')) i += 1;
  }
  if (argv[i] === 'flatpak') {
    // flatpak run [options] org.example.App
    const appId = argv.slice(i + 1).find((a) => a !== 'run' && !a.startsWith('-'));
    return appId ?? 'flatpak';
  }
  const prog = argv[i] ?? '';
  return prog.slice(prog.lastIndexOf('/') + 1);
}
