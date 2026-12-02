import { RATE } from './audio';

/**
 * Voice activity detection by loudness, over the room's own noise level: it cuts the
 * microphone's stream into utterances, so speech to text only runs when somebody speaks.
 */

const FRAME = RATE * 0.03; // 30 ms
const START_FRAMES = 3;
const END_FRAMES = 23; // 0.7 s of quiet ends it
const PRE_ROLL = 10; // 0.3 s from before it was noticed
const MIN_VOICED = 8; // shorter than a quarter of a second is a click or a knock
const MAX_FRAMES = 333; // 10 s
const MIN_LEVEL = 350; // of 32767

export const rms = (s: Int16Array): number => {
  let sum = 0;
  for (let i = 0; i < s.length; i += 1) sum += s[i]! * s[i]!;
  return s.length ? Math.sqrt(sum / s.length) : 0;
};

export function joinSamples(parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export class VoiceDetector {
  private noise = 150;
  private rest = new Int16Array(0);
  private before: Int16Array[] = [];
  private speech: Int16Array[] | null = null;
  private loud = 0;
  private quiet = 0;
  private voiced = 0;

  constructor(private onUtterance: (samples: Int16Array) => void) {}

  reset(): void {
    this.rest = new Int16Array(0);
    this.before = [];
    this.speech = null;
    this.loud = 0;
    this.quiet = 0;
    this.voiced = 0;
  }

  feed(chunk: Int16Array): void {
    const all = this.rest.length ? joinSamples([this.rest, chunk]) : chunk;
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) this.frame(all.slice(at, at + FRAME));
    this.rest = all.slice(at);
  }

  private frame(f: Int16Array): void {
    const level = rms(f);
    const threshold = Math.max(this.noise * 3, MIN_LEVEL);
    if (!this.speech) {
      this.before.push(f);
      if (this.before.length > PRE_ROLL) this.before.shift();
      if (level > threshold) this.loud += 1;
      else {
        this.loud = 0;
        this.noise = Math.min(2000, Math.max(50, this.noise * 0.95 + level * 0.05));
      }
      if (this.loud >= START_FRAMES) {
        this.speech = [...this.before];
        this.before = [];
        this.voiced = this.loud;
        this.quiet = 0;
        this.loud = 0;
      }
      return;
    }
    this.speech.push(f);
    if (level > threshold * 0.7) {
      this.voiced += 1;
      this.quiet = 0;
    } else this.quiet += 1;
    const tooLong = this.speech.length >= MAX_FRAMES;
    if (this.quiet < END_FRAMES && !tooLong) return;
    const samples = this.voiced >= MIN_VOICED ? joinSamples(this.speech) : null;
    // never quiet for ten seconds: that's the room (a fan, music), not somebody talking
    if (tooLong) this.noise = Math.min(2000, rms(samples ?? f) * 0.7);
    this.speech = null;
    this.voiced = 0;
    if (samples) this.onUtterance(samples);
  }
}
