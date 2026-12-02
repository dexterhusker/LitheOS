import type { IrisDiffLine } from '../../../shared/iris';

/** Above this many lines on either side the new content is shown whole instead. */
const MAX_LINES = 1500;
const CONTEXT = 3;

/**
 * What changes between two texts, line by line: the removed and added lines with a little of
 * what surrounds them ("…" where lines are left out). Every changed line is there. Null: too
 * long to compare.
 */
export function lineDiff(before: string, after: string): IrisDiffLine[] | null {
  const a = before.split('\n');
  const b = after.split('\n');
  if (a.length > MAX_LINES || b.length > MAX_LINES) return null;
  // the longest common subsequence, from the end
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  const all: IrisDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      all.push({ sign: ' ', text: a[i]! });
      i += 1;
      j += 1;
    } else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) all.push({ sign: '-', text: a[i++]! });
    else all.push({ sign: '+', text: b[j++]! });
  }
  const near = new Array<boolean>(all.length).fill(false);
  all.forEach((line, n) => {
    if (line.sign !== ' ') for (let k = Math.max(0, n - CONTEXT); k <= Math.min(all.length - 1, n + CONTEXT); k += 1) near[k] = true;
  });
  const out: IrisDiffLine[] = [];
  all.forEach((line, n) => {
    if (near[n]) out.push(line);
    else if (n === 0 || near[n - 1]) out.push({ sign: ' ', text: '…' });
  });
  return out;
}
