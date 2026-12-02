// A stand-in for the voice programs (scripts/test-iris.sh): `parec` writes raw sound until
// killed, `whisper` reads the WAV it is given and prints a transcript, `espeak` reads text
// from stdin. Each notes how it was run in $FAKE_VOICE_LOG.
import { appendFileSync, readFileSync, statSync } from 'node:fs';

const [name, ...args] = process.argv.slice(2);
const note = (extra) => appendFileSync(process.env.FAKE_VOICE_LOG, `${JSON.stringify({ name, args, ...extra, preload: process.env.LD_PRELOAD ?? null })}\n`);

if (name === 'parec') {
  // odd-sized pieces: the reader must keep samples whole
  setInterval(() => process.stdout.write(Buffer.alloc(641, 1)), 10);
} else if (name === 'whisper') {
  const wavFile = args[args.indexOf('-f') + 1];
  const wav = readFileSync(wavFile);
  note({ wav: { bytes: wav.length, mode: statSync(wavFile).mode & 0o777, rate: wav.readUInt32LE(24) } });
  if (args.includes('broken')) {
    console.error('failed to load the model');
    process.exit(1);
  }
  console.log(' Hey Iris, dark mode.\n');
} else if (name === 'espeak') {
  let stdin = '';
  process.stdin.on('data', (d) => (stdin += d));
  process.stdin.on('end', () => note({ stdin }));
}
