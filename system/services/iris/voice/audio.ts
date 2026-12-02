/** The sound format of the voice pipeline: 16 kHz, one channel, signed 16-bit (what Whisper takes). */

export const RATE = 16000;

export function toWav(samples: Int16Array): Buffer {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Two soft rising notes: "I'm listening". */
export function chimeSamples(): Int16Array {
  const notes: [number, number][] = [
    [660, 0.09],
    [990, 0.14],
  ];
  const out = new Int16Array(notes.reduce((n, [, s]) => n + Math.round(RATE * s), 0));
  let at = 0;
  for (const [hz, seconds] of notes) {
    const n = Math.round(RATE * seconds);
    for (let i = 0; i < n; i += 1) {
      // fade in and out, so it doesn't click
      const gain = Math.min(1, i / (RATE * 0.01), (n - i) / (RATE * 0.04));
      out[at + i] = Math.round(Math.sin((2 * Math.PI * hz * i) / RATE) * gain * 7000);
    }
    at += n;
  }
  return out;
}
