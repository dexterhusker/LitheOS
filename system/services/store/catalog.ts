import { gunzipSync } from 'node:zlib';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Reading what the system knows about software, as plain text parsers (the Store's service
 * runs the commands and hands the output here; scripts/test-iris.sh feeds them samples):
 *   - AppStream catalogues (/var/lib/swcatalog/xml/*.xml[.gz]) → Debian applications;
 *   - `apt list --upgradable`, `dpkg-query -W` → what is installed and what has updates;
 *   - `flatpak list` / `flatpak remote-ls` → Flatpak applications.
 */

export interface RawApp {
  /** AppStream id ("org.gimp.GIMP") or the package name. */
  id: string;
  /** Debian package, when the catalogue names one. */
  pkg: string | null;
  name: string;
  summary: string;
  categories: string[];
  keywords: string[];
  /** The file or name of the icon, if the catalogue gives one. */
  icon: string | null;
}

const decode = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();

/** The first element `<tag>text</tag>` without an xml:lang attribute (the untranslated one). */
function plainTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  for (const m of block.matchAll(re)) if (!/xml:lang=/.test(m[1] ?? '')) return decode(m[2]!.replace(/<[^>]+>/g, ''));
  return '';
}

/** Desktop applications in an AppStream collection (the XML Debian's catalogue packages ship). */
export function parseAppstream(xml: string): RawApp[] {
  const out: RawApp[] = [];
  for (const m of xml.matchAll(/<component\b([^>]*)>([\s\S]*?)<\/component>/g)) {
    const attrs = m[1] ?? '';
    const body = m[2] ?? '';
    if (!/type="(desktop-application|desktop|console-application)"/.test(attrs)) continue;
    const id = plainTag(body, 'id');
    const name = plainTag(body, 'name');
    if (!id || !name) continue;
    const cats = [...(/<categories>([\s\S]*?)<\/categories>/.exec(body)?.[1]?.matchAll(/<category>([^<]*)<\/category>/g) ?? [])].map((c) => c[1]!.trim());
    const keywords = [...(/<keywords>([\s\S]*?)<\/keywords>/.exec(body)?.[1]?.matchAll(/<keyword(?:\s[^>]*)?>([^<]*)<\/keyword>/g) ?? [])].map((c) => decode(c[1]!)).filter(Boolean);
    const icon = /<icon\s+type="(?:stock|cached|remote)"[^>]*>([^<]+)<\/icon>/.exec(body)?.[1]?.trim() ?? null;
    out.push({ id, pkg: plainTag(body, 'pkgname') || null, name, summary: plainTag(body, 'summary'), categories: cats, keywords, icon });
  }
  return out;
}

/** Every AppStream file below the catalogue folders, read and merged (a package listed twice keeps its first entry). */
export function readAppstream(dirs: string[]): RawApp[] {
  const seen = new Set<string>();
  const out: RawApp[] = [];
  for (const dir of dirs) {
    let files: string[];
    try {
      files = readdirSync(dir).filter((f) => /\.xml(\.gz)?$/.test(f));
    } catch {
      continue;
    }
    for (const f of files) {
      try {
        const raw = readFileSync(path.join(dir, f));
        const xml = f.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
        for (const app of parseAppstream(xml)) {
          const key = app.pkg ?? app.id;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(app);
          }
        }
      } catch (e) {
        console.error('[store] cannot read the catalogue', f, (e as Error).message);
      }
    }
  }
  return out;
}

/** `dpkg-query -W -f '${Package}\t${Version}\t${db:Status-Abbrev}\n'`: the installed packages and their versions. */
export function parseDpkgInstalled(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const [pkg, version, status] = line.split('\t');
    if (pkg && version && (status ?? '').startsWith('ii')) out.set(pkg, version);
  }
  return out;
}

/** `apt list --upgradable`: "name/suite new-version arch [upgradable from: old]". */
export function parseUpgradable(text: string): Map<string, { version: string; from: string }> {
  const out = new Map<string, { version: string; from: string }>();
  for (const line of text.split('\n')) {
    const m = /^([a-z0-9][a-z0-9.+-]*)\/\S+\s+(\S+)\s+\S+\s+\[upgradable from: ([^\]]+)\]/.exec(line);
    if (m) out.set(m[1]!, { version: m[2]!, from: m[3]! });
  }
  return out;
}

export interface RawFlatpak {
  id: string;
  name: string;
  summary: string;
  version: string;
}

/** `flatpak list --app --columns=application,name,version` or `remote-ls --columns=application,name,summary,version` (tab separated). */
export function parseFlatpak(text: string, withSummary: boolean): RawFlatpak[] {
  const out: RawFlatpak[] = [];
  for (const line of text.split('\n')) {
    const f = line.split('\t');
    if (!f[0] || !/^[A-Za-z0-9_][A-Za-z0-9_.-]+$/.test(f[0].trim())) continue;
    out.push({ id: f[0].trim(), name: (f[1] ?? f[0]).trim(), summary: withSummary ? (f[2] ?? '').trim() : '', version: (withSummary ? f[3] : f[2])?.trim() ?? '' });
  }
  return out;
}

/** Download sizes in bytes from `apt-get -s install pkg`'s "Need to get 1,234 kB" line; null when it says nothing. */
export function parseDownloadSize(text: string): number | null {
  const m = /Need to get ([\d.,]+)\s*([kMG]?B)/.exec(text);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ''));
  const unit = { B: 1, kB: 1000, MB: 1000 ** 2, GB: 1000 ** 3 }[m[2] as 'B'] ?? 1;
  return Number.isFinite(n) ? Math.round(n * unit) : null;
}
