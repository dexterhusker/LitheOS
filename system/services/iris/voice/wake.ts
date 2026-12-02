import { distance } from '../pulse/registry';

/** Finding the wake phrase in what was heard. */

/** What whisper writes for sounds that aren't speech: "[BLANK_AUDIO]", "(music)", "*coughs*". */
export function cleanTranscript(raw: string): string {
  const text = raw
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(text) ? text : '';
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

const words = (s: string) => [...s.matchAll(/[\p{L}\p{N}]+(?:['’·][\p{L}\p{N}]+)*/gu)].map((m) => ({ word: fold(m[0]), end: m.index + m[0].length }));

/**
 * `heard` starts with `phrase` → what was said after it ('' if nothing), else null. A little
 * mishearing is forgiven ("Hey, Irish"), one letter in five. Only at the start: the phrase
 * said in passing, mid-sentence, doesn't count.
 */
export function matchWake(heard: string, phrase: string): { command: string } | null {
  const wanted = words(phrase);
  const target = wanted.map((w) => w.word).join('');
  if (target.length < 4) return null;
  const said = words(heard);
  const slack = Math.max(1, Math.floor(target.length / 5));
  let best: { off: number; count: number } | null = null;
  // speech to text may join or split words: "heyiris", "hey i ris"
  for (const count of [wanted.length, wanted.length - 1, wanted.length + 1]) {
    if (count < 1 || count > said.length) continue;
    const off = distance(
      said
        .slice(0, count)
        .map((w) => w.word)
        .join(''),
      target
    );
    if (off <= slack && (!best || off < best.off)) best = { off, count };
  }
  if (!best) return null;
  const command = heard.slice(said[best.count - 1]!.end).replace(/^[\s,.:;!?…–—-]+/, '').trim();
  return { command: /[\p{L}\p{N}]/u.test(command) ? command : '' };
}
