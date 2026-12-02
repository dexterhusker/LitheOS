import Fuse from 'fuse.js';

/**
 * Iris Pulse, stage 2: the installed apps and Settings' panels, found by name or by the words
 * people use for them, forgiving typos. Rebuilt when the apps service sees the .desktop
 * folders change (it watches them) or the language changes.
 */

/** Above this Fuse score a match isn't trusted (spec: 0.30). */
export const THRESHOLD = 0.3;

export interface RegistryItem {
  kind: 'app' | 'panel';
  /** The name shown in the reply. */
  name: string;
  /** App id, or the Settings page. */
  id: string;
  anchor?: string;
  /** Every name it has (the shown one, and others such as the English one). */
  names: string[];
  keywords: string[];
}

export interface RegistryMatch {
  item: RegistryItem;
  score: number;
}

interface Term {
  term: string;
  item: RegistryItem;
  /** Lower wins a tie: app names, panel names, app keywords, panel keywords. */
  rank: number;
}

export const fold = (s: string) =>
  s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Edits to turn `a` into `b` (swapping two neighbours counts as one). */
export function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) d[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/**
 * Fuse finds `q` anywhere inside a long text, so "hi" would "match" History. A candidate is
 * only believed when `q` is a good part of a word or of the whole name.
 */
function plausible(q: string, term: string, bare: boolean): boolean {
  if (q.length < (bare ? 4 : 3) || q.length > term.length + 2) return false;
  if (Math.abs(q.length - term.length) <= 2 && distance(q, term) <= 2) return true;
  return term.split(/[ -]/).some((w) => w.startsWith(q) || (w.length >= 4 && distance(q, w) <= 1 + Number(q.length >= 7)));
}

const OPTIONS = { keys: ['term'], threshold: THRESHOLD, includeScore: true, ignoreLocation: true, ignoreFieldNorm: true };

const pairs = (s: string): string[] => [...new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)))];

/**
 * Terms by their pairs of letters. Fuse reads every term it is given, which takes several
 * milliseconds over all of them: it is only given those that share enough pairs with the
 * query. A typo or two leaves most pairs as they were.
 */
class TermIndex {
  private byPair = new Map<string, number[]>();

  constructor(readonly terms: Term[]) {
    terms.forEach((t, i) => {
      for (const p of pairs(t.term)) {
        const list = this.byPair.get(p);
        if (list) list.push(i);
        else this.byPair.set(p, [i]);
      }
    });
  }

  near(q: string): Term[] {
    const wanted = pairs(q);
    const hits = new Map<number, number>();
    for (const p of wanted) for (const i of this.byPair.get(p) ?? []) hits.set(i, (hits.get(i) ?? 0) + 1);
    const need = Math.max(1, Math.floor(wanted.length * 0.4));
    return [...hits].filter(([, n]) => n >= need).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([i]) => this.terms[i]!);
  }
}

export class PulseRegistry {
  readonly items: RegistryItem[];
  private exact = new Map<string, Term>();
  private nameTerms: Term[] = [];
  private names: TermIndex;
  private keywords: TermIndex;
  /** Every word an item goes by, for words said in any order ("display refresh"). */
  private bags: { item: RegistryItem; words: string[]; named: string[] }[];

  constructor(items: RegistryItem[]) {
    this.items = items;
    const keywords: Term[] = [];
    for (const item of items) {
      const base = item.kind === 'app' ? 0 : 1;
      const add = (text: string, rank: number, into: Term[]) => {
        const term = fold(text);
        if (term.length < 2) return;
        const t = { term, item, rank };
        into.push(t);
        const held = this.exact.get(term);
        if (!held || rank < held.rank) this.exact.set(term, t);
      };
      for (const n of item.names) add(n, base, this.nameTerms);
      for (const k of item.keywords) add(k, base + 2, keywords);
    }
    this.names = new TermIndex(this.nameTerms);
    this.keywords = new TermIndex(keywords);
    const split = (list: string[]) => list.flatMap((t) => fold(t).split(/[^\p{L}\p{N}]+/u)).filter(Boolean);
    this.bags = items.map((item) => {
      // a Settings row also goes by the page it is on
      const named = split([...item.names, ...(item.kind === 'panel' ? [item.id] : [])]);
      return { item, named, words: [...named, ...split(item.keywords)] };
    });
  }

  /** Each word said starts a word of the item, and at least one of its own name. */
  private byWords(q: string): RegistryItem | null {
    const said = q.split(' ');
    if (said.length < 2 || said.some((w) => w.length < 3)) return null;
    let best: { item: RegistryItem; rank: number } | null = null;
    for (const b of this.bags) {
      if (!said.every((w) => b.words.some((x) => x.startsWith(w)))) continue;
      const inName = said.filter((w) => b.named.some((x) => x.startsWith(w))).length;
      if (!inName) continue;
      const rank = inName * 100 - b.named.length;
      if (!best || rank > best.rank) best = { item: b.item, rank };
    }
    return best?.item ?? null;
  }

  count(kind: RegistryItem['kind']): number {
    return this.items.filter((i) => i.kind === kind).length;
  }

  /**
   * The best match for a folded query. `bare`: no "open" in front, so more must agree.
   * `prefer`: which kind wins when asked for settings.
   */
  find(q: string, bare: boolean, prefer?: RegistryItem['kind']): RegistryMatch | null {
    if (q.length < 2 || q.length > 40) return null;
    const hit = this.exact.get(q);
    if (hit && (!prefer || hit.item.kind === prefer)) return { item: hit.item, score: 0 };
    const order = (a: { t: Term; score: number }, b: { t: Term; score: number }) =>
      Number(!!prefer && a.t.item.kind !== prefer) - Number(!!prefer && b.t.item.kind !== prefer) ||
      a.score - b.score ||
      a.t.rank - b.t.rank ||
      a.t.term.length - b.t.term.length;
    // the start of a name or of one of its words ("term" → Terminal)
    if (q.length >= 3) {
      const starts = this.nameTerms
        .filter((t) => t.term.startsWith(q) || (q.length >= 4 && t.term.includes(` ${q}`)))
        .map((t) => ({ t, score: 0.01 }))
        .sort(order)[0];
      if (starts && (!prefer || starts.t.item.kind === prefer)) return { item: starts.t.item, score: starts.score };
    }
    const worded = this.byWords(q);
    if (worded && (!prefer || worded.kind === prefer)) return { item: worded, score: 0.02 };
    // names first; the much longer keyword list only when no name is close
    for (const index of [this.names, this.keywords]) {
      const near = index.near(q);
      if (!near.length) continue;
      const found = new Fuse(near, OPTIONS)
        .search(q, { limit: 12 })
        .map((r) => ({ t: r.item, score: r.score ?? 1 }))
        .filter((r) => r.score <= THRESHOLD && plausible(q, r.t.term, bare))
        // typos: the term closest in spelling wins over Fuse's substring score
        .map((r) => ({ t: r.t, score: r.score + Math.min(distance(q, r.t.term), 9) / 100 }))
        .sort(order);
      if (found[0]) return { item: found[0].t.item, score: Math.min(found[0].score, THRESHOLD) };
    }
    return hit ? { item: hit.item, score: 0 } : null;
  }
}
