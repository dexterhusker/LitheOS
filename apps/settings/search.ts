import { t } from '@shared/i18n';
import { PAGE_LABEL, parentOf, type PageId, type SearchEntry } from './registry';

/**
 * Settings search: every page and every row a page lists, matched against what the user types
 * in the sidebar. Case and accents don't matter ("pantalla" finds "Pantalla", "teclat" finds
 * "Teclat"), and each entry has extra words people might use ("hz", "fps" → Refresh rate).
 */

/** Lower case, no accents, single spaces. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export interface SearchResult {
  entry: SearchEntry;
  title: string;
  /** Where it is: "System › Display". */
  path: string;
  score: number;
}

export function pathOf(page: PageId): string {
  const parent = parentOf(page);
  return parent ? `${t(PAGE_LABEL[parent])} › ${t(PAGE_LABEL[page])}` : t(PAGE_LABEL[page]);
}

/** The best matches for `query`, best first. */
export function search(entries: SearchEntry[], query: string, limit = 12): SearchResult[] {
  const q = fold(query);
  if (!q) return [];
  const words = q.split(' ');
  const out: SearchResult[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = `${entry.page}#${entry.anchor ?? ''}`;
    if (seen.has(key)) continue;
    const title = t(entry.label);
    const label = fold(title);
    const page = fold(t(PAGE_LABEL[entry.page]));
    const desc = entry.desc ? fold(t(entry.desc)) : '';
    const kw = entry.kw ? fold(t(entry.kw)).split(',').map((k) => k.trim()) : [];
    let score = 0;
    for (const w of words) {
      let s = 0;
      if (label.startsWith(w)) s = 10;
      else if (label.split(' ').some((x) => x.startsWith(w))) s = 8;
      else if (kw.some((k) => k === w)) s = 7;
      else if (kw.some((k) => k.startsWith(w))) s = 6;
      else if (label.includes(w)) s = 5;
      else if (page.includes(w)) s = 3;
      else if (desc.includes(w)) s = 2;
      if (!s) {
        score = 0;
        break; // every word has to match somewhere
      }
      score += s;
    }
    if (!score) continue;
    if (!entry.anchor) score += 1; // the page itself before its rows, on a tie
    seen.add(key);
    out.push({ entry, title, path: pathOf(entry.page), score });
  }
  return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit);
}
