import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SoundState } from '../../../shared/ipc';
import { childEnv, debounce, findExecutable, run, useFakes } from '../../env';
import { clamp, handle, isBool, isNum, isStr, on, topic } from '../../hub';
import { getSettings, onSettingsChange } from '../settings';

/**
 * Settings → System → Sound, beyond the volume (services/audio): microphones (choice, gain,
 * mute, live level), left/right balance, each app's own volume and output, test tones,
 * system sounds, noise suppression and mono audio. Through PipeWire's PulseAudio server
 * (`pactl`, JSON output); changes made elsewhere arrive through `pactl subscribe`.
 */

const EMPTY: SoundState = { available: false, inputs: [], streams: [], sinks: [], balance: 0, level: 0 };
const state = topic<SoundState>('sound', EMPTY);
const set = (patch: Partial<SoundState>) => state.set({ ...state.get(), ...patch });

interface PaVolume {
  [channel: string]: { value_percent?: string; value: number };
}
interface PaDevice {
  index: number;
  name: string;
  description: string;
  mute: boolean;
  volume: PaVolume;
  properties?: Record<string, string>;
  monitor_source?: string;
}
interface PaStream {
  index: number;
  sink: number;
  mute: boolean;
  volume: PaVolume;
  properties?: Record<string, string>;
}

const pct = (v: PaVolume): number[] => Object.values(v).map((c) => Number(String(c.value_percent ?? '0').replace('%', '')) / 100);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

async function pactlJson<T>(...args: string[]): Promise<T | null> {
  const out = await run('pactl', ['-f', 'json', ...args], 4000);
  try {
    return out ? (JSON.parse(out) as T) : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ reading

async function read(): Promise<void> {
  if (useFakes) return;
  const [sinks, sources, inputs, info] = await Promise.all([
    pactlJson<PaDevice[]>('list', 'sinks'),
    pactlJson<PaDevice[]>('list', 'sources'),
    pactlJson<PaStream[]>('list', 'sink-inputs'),
    pactlJson<{ default_sink_name: string; default_source_name: string }>('info'),
  ]);
  if (!sinks || !sources || !info) {
    set({ available: false });
    return;
  }
  const def = sinks.find((s) => s.name === info.default_sink_name);
  const ch = def ? pct(def.volume) : [];
  // balance: how much louder the right channel is than the left (stereo outputs)
  const balance = ch.length === 2 && Math.max(ch[0]!, ch[1]!) > 0 ? (ch[1]! - ch[0]!) / Math.max(ch[0]!, ch[1]!) : 0;
  set({
    available: true,
    balance: clamp(balance, -1, 1),
    sinks: sinks.filter((s) => !s.name.startsWith('lithe_')).map((s) => ({ name: s.name, label: s.description, index: s.index })),
    inputs: sources
      // a speaker's "monitor" is not a microphone
      .filter((s) => !s.name.endsWith('.monitor') && s.properties?.['device.class'] !== 'monitor')
      .map((s) => ({ name: s.name, label: s.description, volume: avg(pct(s.volume)), muted: s.mute, active: s.name === info.default_source_name })),
    streams: (inputs ?? [])
      .filter((i) => i.properties?.['application.name'] || i.properties?.['media.name'])
      .map((i) => ({
        index: i.index,
        app: i.properties?.['application.name'] ?? i.properties?.['media.name'] ?? '',
        title: i.properties?.['media.name'] ?? '',
        icon: i.properties?.['application.icon_name'] ?? null,
        volume: avg(pct(i.volume)),
        muted: i.mute,
        sink: sinks.find((s) => s.index === i.sink)?.name ?? '',
      })),
  });
}

let watcher: ChildProcess | null = null;
function watch(): void {
  if (!findExecutable('pactl')) return;
  const soon = debounce(() => void read(), 150);
  const p = spawn('pactl', ['subscribe'], { env: childEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
  watcher = p;
  p.stdout!.setEncoding('utf8');
  p.stdout!.on('data', (chunk: string) => {
    if (/on (sink|source|sink-input|server|card)/.test(chunk)) soon();
  });
  p.on('exit', () => {
    watcher = null;
    setTimeout(watch, 3000);
  });
  p.on('error', () => undefined);
}

// ------------------------------------------------------------------ fake

function fakeState(): SoundState {
  return {
    available: true,
    balance: 0,
    level: 0,
    sinks: [
      { name: 'alsa_output.pci-0000_00_1f.3.analog-stereo', label: 'Built-in Audio Analog Stereo', index: 46 },
      { name: 'alsa_output.pci-0000_01_00.1.hdmi-stereo', label: 'HDMI / DisplayPort', index: 51 },
    ],
    inputs: [
      { name: 'alsa_input.pci-0000_00_1f.3.analog-stereo', label: 'Built-in Microphone', volume: 0.7, muted: false, active: true },
      { name: 'alsa_input.usb-headset', label: 'USB Headset Microphone', volume: 0.9, muted: false, active: false },
    ],
    streams: [
      { index: 101, app: 'Firefox', title: 'Lo-fi beats', icon: 'firefox-esr', volume: 0.8, muted: false, sink: 'alsa_output.pci-0000_00_1f.3.analog-stereo' },
      { index: 102, app: 'Vesktop', title: 'Voice', icon: null, volume: 1, muted: false, sink: 'alsa_output.pci-0000_00_1f.3.analog-stereo' },
    ],
  };
}

/** Development: changes show a moment later, like the real system. */
function fakeChange(fn: (s: SoundState) => SoundState): boolean {
  setTimeout(() => state.set(fn(structuredClone(state.get()))), 150);
  return true;
}

// ------------------------------------------------------------------ actions

const DEF_SINK = '@DEFAULT_SINK@';
const DEF_SOURCE = '@DEFAULT_SOURCE@';
const p100 = (v: number) => `${Math.round(clamp(v, 0, 1.5) * 100)}%`;

async function setInput(name: string): Promise<boolean> {
  if (useFakes) return fakeChange((s) => ({ ...s, inputs: s.inputs.map((i) => ({ ...i, active: i.name === name })) }));
  return (await run('pactl', ['set-default-source', name], 3000)) !== null;
}

async function setInputVolume(v: number): Promise<boolean> {
  if (useFakes) return fakeChange((s) => ({ ...s, inputs: s.inputs.map((i) => (i.active ? { ...i, volume: v } : i)) }));
  return (await run('pactl', ['set-source-volume', DEF_SOURCE, p100(v)], 3000)) !== null;
}

async function setInputMuted(m: boolean): Promise<boolean> {
  if (useFakes) return fakeChange((s) => ({ ...s, inputs: s.inputs.map((i) => (i.active ? { ...i, muted: m } : i)) }));
  return (await run('pactl', ['set-source-mute', DEF_SOURCE, m ? '1' : '0'], 3000)) !== null;
}

/** -1 (left only) .. 0 (centre) .. 1 (right only), keeping the loudest channel's volume. */
async function setBalance(b: number): Promise<boolean> {
  if (useFakes) return fakeChange((s) => ({ ...s, balance: b }));
  const sinks = await pactlJson<PaDevice[]>('list', 'sinks');
  const info = await pactlJson<{ default_sink_name: string }>('info');
  const def = sinks?.find((s) => s.name === info?.default_sink_name);
  if (!def) return false;
  const ch = pct(def.volume);
  if (ch.length !== 2) return false;
  const top = Math.max(...ch);
  const left = top * (b > 0 ? 1 - b : 1);
  const right = top * (b < 0 ? 1 + b : 1);
  return (await run('pactl', ['set-sink-volume', DEF_SINK, p100(left), p100(right)], 3000)) !== null;
}

async function setStream(index: number, patch: { volume?: number; muted?: boolean; sink?: string }): Promise<boolean> {
  if (useFakes) return fakeChange((s) => ({ ...s, streams: s.streams.map((x) => (x.index === index ? { ...x, ...patch } : x)) }));
  const id = String(index);
  if (patch.volume !== undefined) await run('pactl', ['set-sink-input-volume', id, p100(patch.volume)], 3000);
  if (patch.muted !== undefined) await run('pactl', ['set-sink-input-mute', id, patch.muted ? '1' : '0'], 3000);
  if (patch.sink) await run('pactl', ['move-sink-input', id, patch.sink], 3000);
  return true;
}

// ------------------------------------------------------------------ sounds

/** A short tone in one channel (16-bit stereo WAV), written once to a temporary file. */
function toneFile(channel: 'left' | 'right'): string {
  const file = path.join(os.tmpdir(), `lithe-tone-${channel}.wav`);
  if (existsSync(file)) return file;
  const rate = 44100;
  const frames = Math.round(rate * 0.7);
  const data = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i += 1) {
    const t = i / rate;
    const env = Math.min(1, t * 30) * Math.min(1, (0.7 - t) * 12); // soft start and end
    const v = Math.round(Math.sin(2 * Math.PI * (t < 0.35 ? 660 : 880) * t) * env * 12000);
    data.writeInt16LE(channel === 'left' ? v : 0, i * 4);
    data.writeInt16LE(channel === 'right' ? v : 0, i * 4 + 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(2, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4, 28);
  h.writeUInt16LE(4, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([h, data]));
  return file;
}

const player = () => (findExecutable('pw-play') ? 'pw-play' : findExecutable('paplay') ? 'paplay' : null);

export async function playFile(file: string): Promise<boolean> {
  const p = player();
  if (useFakes || !p || !existsSync(file)) return false;
  return (await run(p, [file], 10_000)) !== null;
}

const SOUNDS = '/usr/share/sounds/freedesktop/stereo';
/** A system sound (freedesktop theme), if system sounds are on. */
export function playAlert(name: 'message-new-instant' | 'audio-volume-change' | 'dialog-warning' | 'complete' | 'bell'): void {
  const s = getSettings().sound;
  if (name === 'audio-volume-change' ? !s.feedback : !s.alerts) return;
  void playFile(path.join(SOUNDS, `${name}.oga`));
}

// ------------------------------------------------------------------ the microphone level

let meter: ChildProcess | null = null;
const holders = new Set<number>();
function meterOn(on: boolean): void {
  if (on && !meter) {
    if (useFakes) {
      const id = setInterval(() => set({ level: Math.abs(Math.sin(Date.now() / 300)) * 0.6 }), 100);
      meter = { kill: () => clearInterval(id) } as unknown as ChildProcess;
      return;
    }
    if (!findExecutable('parec')) return;
    // 8 kHz mono 16-bit from the microphone; the loudest sample of each 100 ms is the level
    const p = spawn('parec', ['--format=s16le', '--channels=1', '--rate=8000', '--latency-msec=50', '-d', DEF_SOURCE], {
      env: childEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    meter = p;
    let peak = 0;
    let last = Date.now();
    p.stdout!.on('data', (buf: Buffer) => {
      for (let i = 0; i + 1 < buf.length; i += 2) peak = Math.max(peak, Math.abs(buf.readInt16LE(i)));
      if (Date.now() - last >= 100) {
        set({ level: Math.min(1, peak / 20000) });
        peak = 0;
        last = Date.now();
      }
    });
    p.on('exit', () => {
      if (meter === p) meter = null;
    });
    p.on('error', () => undefined);
  } else if (!on && meter) {
    meter.kill();
    meter = null;
    set({ level: 0 });
  }
}

// ------------------------------------------------------------------ noise suppression, mono

/** Loaded PulseAudio modules of ours (index), so they can be unloaded again. */
const modules: Record<'denoise' | 'mono', string | null> = { denoise: null, mono: null };

async function unload(which: 'denoise' | 'mono'): Promise<void> {
  const idx = modules[which];
  modules[which] = null;
  if (idx) await run('pactl', ['unload-module', idx], 3000);
}

/** PipeWire's echo canceller (WebRTC) also removes steady background noise: a clean microphone. */
async function applyDenoise(on: boolean): Promise<void> {
  if (useFakes || !findExecutable('pactl')) return;
  await unload('denoise');
  if (!on) return;
  const out = await run('pactl', ['load-module', 'module-echo-cancel', 'aec_method=webrtc', 'source_name=lithe_clean_mic', 'sink_name=lithe_clean_out', 'source_properties=device.description=LitheOS-Clean-Microphone'], 6000);
  if (!out) return console.error('[audio] noise suppression module did not load');
  modules.denoise = out.trim();
  await run('pactl', ['set-default-source', 'lithe_clean_mic'], 3000);
}

/** Both ears hear both channels: a mono copy of the output becomes the default. */
async function applyMono(on: boolean): Promise<void> {
  if (useFakes || !findExecutable('pactl')) return;
  const info = await pactlJson<{ default_sink_name: string }>('info');
  const master = info?.default_sink_name?.startsWith('lithe_') ? null : info?.default_sink_name;
  await unload('mono');
  if (!on || !master) return;
  const out = await run('pactl', ['load-module', 'module-remap-sink', 'sink_name=lithe_mono', `master=${master}`, 'channels=2', 'channel_map=mono,mono', 'sink_properties=device.description=LitheOS-Mono'], 6000);
  if (!out) return console.error('[audio] mono module did not load');
  modules.mono = out.trim();
  await run('pactl', ['set-default-sink', 'lithe_mono'], 3000);
}

// ------------------------------------------------------------------ start

export function startMixer(): void {
  if (useFakes) state.set(fakeState());
  else {
    void read();
    watch();
    const s = getSettings();
    if (s.sound.noiseSuppression) void applyDenoise(true);
    if (s.accessibility.monoAudio) void applyMono(true);
  }
  onSettingsChange((s, p) => {
    if (s.sound.noiseSuppression !== p.sound.noiseSuppression) void applyDenoise(s.sound.noiseSuppression);
    if (s.accessibility.monoAudio !== p.accessibility.monoAudio) void applyMono(s.accessibility.monoAudio);
  });

  handle('sound:setInput', (_e, name) => (isStr(name, 300) ? setInput(name) : false));
  handle('sound:setInputVolume', (_e, v) => (isNum(v) ? setInputVolume(clamp(v, 0, 1.5)) : false));
  handle('sound:setInputMuted', (_e, m) => (isBool(m) ? setInputMuted(m) : false));
  handle('sound:setBalance', (_e, b) => (isNum(b) ? setBalance(clamp(b, -1, 1)) : false));
  handle('sound:setStream', (_e, index, patch) => {
    if (!isNum(index) || !patch || typeof patch !== 'object') return false;
    const p = patch as Record<string, unknown>;
    return setStream(index, {
      volume: isNum(p.volume) ? clamp(p.volume, 0, 1.5) : undefined,
      muted: isBool(p.muted) ? p.muted : undefined,
      sink: isStr(p.sink, 300) && /^[\w.:-]+$/.test(p.sink) ? p.sink : undefined,
    });
  });
  handle('sound:test', (_e, ch) => (ch === 'left' || ch === 'right' ? playFile(toneFile(ch)) : false));
  // the Sound page shows the microphone's level while it is open
  on('sound:meter', (e, v) => {
    const id = e.sender.id;
    if (v === true && !holders.has(id)) {
      holders.add(id);
      e.sender.once('destroyed', () => {
        holders.delete(id);
        meterOn(holders.size > 0);
      });
    } else if (v === false) holders.delete(id);
    meterOn(holders.size > 0);
  });
}

export function stopMixer(): void {
  watcher?.kill();
  meterOn(false);
}
