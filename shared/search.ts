/**
 * Search matching used by the launcher: case, accent and space insensitive
 * ("cafe" finds "Café", "textedit" finds "Text Edit").
 */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

/** Score of `query` against an app (higher is better, 0 = no match). */
export function matchScore(query: string, name: string, extra: string[]): number {
  const q = fold(query);
  if (!q) return 1;
  const n = fold(name);
  if (n.startsWith(q)) return 100;
  // start of a word in the name ("Visual Studio Code" for "stu")
  const words = name.split(/[\s\-_.]+/).map(fold);
  if (words.some((w) => w.startsWith(q))) return 80;
  if (n.includes(q)) return 60;
  const others = extra.map(fold);
  if (others.some((o) => o.startsWith(q))) return 40;
  if (others.some((o) => o.includes(q))) return 20;
  return 0;
}
