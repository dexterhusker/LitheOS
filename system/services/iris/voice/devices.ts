import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Language } from '../../../../shared/i18n';
import { RATE, toWav } from './audio';

/**
 * The programs of the voice pipeline, all on this computer: a recorder (parec, or pw-record),
 * whisper.cpp for speech to text, and piper or espeak-ng to speak. No audio leaves the
 * machine, and a recording only exists as a private temporary file while it is transcribed.
 * No Electron here: scripts/test-iris.sh runs these with stand-in programs.
 */

type Env = () => NodeJS.ProcessEnv;

/** A program and its leading arguments (tests run stand-in scripts with node), or null. */
export type Command = () => string[] | null;

// ------------------------------------------------------------------ the microphone

export interface Mic {
  available(): boolean;
  /** Sound as it arrives, until the returned function is called. `onFail`: it ended by itself. */
  open(onData: (samples: Int16Array) => void, onFail: (why: string) => void): () => void;
}

export function recorderArgs(program: string): string[] {
  return path.basename(program) === 'pw-record'
    ? ['--raw', '--rate', String(RATE), '--channels', '1', '--format', 's16', '-']
    : ['--raw', `--rate=${RATE}`, '--channels=1', '--format=s16le', '--latency-msec=60', '--client-name=Iris'];
}

export function commandMic(command: Command, env: Env): Mic {
  return {
    available: () => !!command(),
    open(onData, onFail) {
      const [program, ...lead] = command()!;
      const name = lead.length ? lead[0]! : program!;
      const child = spawn(program!, [...lead, ...recorderArgs(name)], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
      let closed = false;
      let odd: Buffer = Buffer.alloc(0);
      let errors = '';
      child.stdout.on('data', (d: Buffer) => {
        if (closed) return;
        const all = odd.length ? Buffer.concat([odd, d]) : d;
        const whole = all.length - (all.length % 2);
        odd = all.subarray(whole);
        // a copy: the samples must start at an even address
        const copy = new Uint8Array(whole);
        copy.set(all.subarray(0, whole));
        onData(new Int16Array(copy.buffer));
      });
      child.stderr.on('data', (d: Buffer) => (errors = (errors + d.toString()).slice(-500)));
      const ended = (why: string) => {
        if (closed) return;
        closed = true;
        onFail(why);
      };
      child.on('error', (e) => ended(e.message));
      child.on('close', (code) => ended(errors.trim() || `the recorder ended (${code})`));
      return () => {
        closed = true;
        child.kill('SIGKILL');
      };
    },
  };
}

// ------------------------------------------------------------------ speech to text

export interface Stt {
  hasRuntime(): boolean;
  /** The speech model to use. */
  model(): { id: 'whisper-tiny' | 'whisper-base'; path: string } | null;
  transcribe(samples: Int16Array, lang: Language, modelPath: string, signal: AbortSignal): Promise<string>;
}

export const whisperArgs = (model: string, wav: string, lang: Language): string[] => ['-m', model, '-f', wav, '-l', lang, '-nt', '-np'];

export function whisperTranscribe(command: Command, env: Env, tmpDir: string, timeoutMs = 60_000): Stt['transcribe'] {
  return (samples, lang, model, signal) => {
    const c = command();
    if (!c) return Promise.reject(new Error('whisper.cpp is not installed'));
    const [program, ...lead] = c;
    // in the session's private runtime folder (in memory), and gone as soon as it has been read
    const wav = path.join(tmpDir, `iris-voice-${randomUUID()}.wav`);
    writeFileSync(wav, toWav(samples), { mode: 0o600 });
    const childEnv = env();
    // its libraries sit next to it
    childEnv.LD_LIBRARY_PATH = path.dirname(lead[0] ?? program!);
    delete childEnv.LD_PRELOAD;
    return new Promise<string>((resolve, reject) => {
      const child = spawn(program!, [...lead, ...whisperArgs(model, wav, lang)], { env: childEnv, signal, timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (d: Buffer) => (out = (out + d.toString()).slice(0, 10_000)));
      child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-1000)));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim().split('\n').at(-1) || `whisper.cpp ended with ${code}`))));
    }).finally(() => rmSync(wav, { force: true }));
  };
}

// ------------------------------------------------------------------ speaking

export interface Tts {
  name(lang: Language): 'piper' | 'espeak-ng' | null;
  speak(text: string, lang: Language, signal: AbortSignal): Promise<void>;
}

export interface TtsOptions {
  env: Env;
  espeak: () => string | null;
  /**
   * Piper, the neural voice. Debian's package called "piper" is a mouse settings program,
   * so only "piper-tts" (or LITHE_PIPER) counts.
   */
  piper: () => string | null;
  /** Where piper voices are looked for (piper-<language>.onnx). */
  voiceDirs: () => string[];
  /** pacat, to play piper's raw sound. */
  player: () => string | null;
}

const finished = (child: ChildProcess) =>
  new Promise<void>((resolve) => {
    child.on('error', () => resolve());
    child.on('close', () => resolve());
  });

export function commandTts(o: TtsOptions): Tts {
  const voiceOf = (lang: Language) => o.voiceDirs().map((d) => path.join(d, `piper-${lang}.onnx`)).find((f) => existsSync(f)) ?? null;
  const name: Tts['name'] = (lang) => (o.piper() && o.player() && voiceOf(lang) ? 'piper' : o.espeak() ? 'espeak-ng' : null);
  return {
    name,
    async speak(text, lang, signal) {
      const which = name(lang);
      if (!which || signal.aborted) return;
      if (which === 'espeak-ng') {
        // the text goes on stdin: it can never be read as an option
        const child = spawn(o.espeak()!, ['-v', lang, '-s', '165', '--stdin'], { env: o.env(), signal, stdio: ['pipe', 'ignore', 'ignore'] });
        child.stdin!.on('error', () => undefined);
        child.stdin!.end(text);
        await finished(child);
        return;
      }
      const voice = voiceOf(lang)!;
      let rate = 22050;
      try {
        rate = (JSON.parse(readFileSync(`${voice}.json`, 'utf8')) as { audio?: { sample_rate?: number } }).audio?.sample_rate ?? rate;
      } catch {
        // the usual rate
      }
      const piper = spawn(o.piper()!, ['--model', voice, '--output-raw'], { env: o.env(), signal, stdio: ['pipe', 'pipe', 'ignore'] });
      const play = spawn(o.player()!, ['--playback', '--raw', `--rate=${rate}`, '--channels=1', '--format=s16le'], { env: o.env(), signal, stdio: ['pipe', 'ignore', 'ignore'] });
      piper.stdin!.on('error', () => undefined);
      play.stdin!.on('error', () => undefined);
      piper.stdout!.pipe(play.stdin!);
      piper.stdin!.end(`${text.replace(/\s+/g, ' ')}\n`);
      await Promise.all([finished(piper), finished(play)]);
    },
  };
}

/** Plays raw samples (the chime). */
export function playSamples(player: string, samples: Int16Array, env: NodeJS.ProcessEnv): void {
  const child = spawn(player, ['--playback', '--raw', `--rate=${RATE}`, '--channels=1', '--format=s16le'], { env, stdio: ['pipe', 'ignore', 'ignore'] });
  child.on('error', () => undefined);
  child.stdin!.on('error', () => undefined);
  child.stdin!.end(Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength));
}
