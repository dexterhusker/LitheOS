import { spawn, type ChildProcess } from 'node:child_process';
import type { AudioState } from '../../../shared/ipc';
import { childEnv, findExecutable, run, useFakes } from '../../env';
import { clamp, isBool, isNum, isStr, on, topic } from '../../hub';
import { getSettings } from '../settings';
import { playAlert, startMixer } from './mixer';

/** The highest volume: 100 %, or 150 % with Sound → Allow above 100 %. */
const maxVolume = () => (getSettings().sound.boost ? 1.5 : 1);
let clickTimer: NodeJS.Timeout | null = null;
/** The volume-change click (Sound → Feedback), once a change settles. */
function clickSoon(): void {
  if (clickTimer) clearTimeout(clickTimer);
  clickTimer = setTimeout(() => playAlert('audio-volume-change'), 250);
}

/**
 * Sound: volume and mute of the default output, through PipeWire/WirePlumber (`wpctl`).
 * Changes made elsewhere (keyboard keys, other apps) arrive through `pactl subscribe`
 * (PipeWire's PulseAudio server sends an event per change), so nothing is polled.
 */

const SINK = '@DEFAULT_AUDIO_SINK@';
/** After our own change, PipeWire's echo of it is ignored this long. */
const OWN_CHANGE_QUIET_MS = 600;
const state = topic<AudioState>('audio', { available: false, volume: 0, muted: false, outputs: [] });

/**
 * Outputs from `wpctl status`: the lines under "Sinks:" in the Audio section, e.g.
 * " │  *   46. Built-in Audio Analog Stereo   [vol: 0.40]" (* = the default one).
 */
export function parseSinks(status: string): AudioState['outputs'] {
  const out: AudioState['outputs'] = [];
  let inSinks = false;
  for (const line of status.split('\n')) {
    if (/Sinks:/.test(line)) {
      inSinks = true;
      continue;
    }
    if (!inSinks) continue;
    if (/[├└]─|^\S/.test(line) || !line.replace(/[│\s]/g, '')) break; // next heading or blank
    const m = /(\*)?\s*(\d+)\.\s+(.+?)\s*(\[vol:.*)?$/.exec(line.replace(/│/g, ' '));
    if (m) out.push({ id: m[2]!, name: m[3]!.trim(), active: !!m[1] });
  }
  return out;
}

interface AudioBackend {
  start(): Promise<void>;
  setVolume(v: number): void;
  setMuted(m: boolean): void;
  setOutput(id: string): void;
}

class WpctlAudio implements AudioBackend {
  private pending: number | null = null;
  private busy = false;
  private lastOwnChange = 0;
  private watcher: ChildProcess | null = null;
  private restarts = 0;

  async start(): Promise<void> {
    await this.read();
    this.watch();
  }

  /** Our own changes are still being applied (or just were): a re-read would be stale. */
  private settling(): boolean {
    return this.busy || this.pending !== null || Date.now() - this.lastOwnChange < OWN_CHANGE_QUIET_MS;
  }

  /** "Volume: 0.40" or "Volume: 0.40 [MUTED]" */
  private async read(): Promise<void> {
    const out = await run('wpctl', ['get-volume', SINK], 2000);
    // wpctl can be slow (VMs): if the user moved the slider meanwhile, this value is old
    if (out && this.settling()) return;
    const m = out ? /Volume:\s*([\d.]+)/.exec(out) : null;
    if (!m) {
      state.set({ available: false, volume: 0, muted: false, outputs: [] });
      return;
    }
    const status = await run('wpctl', ['status'], 3000);
    state.set({
      available: true,
      volume: clamp(Number(m[1]), 0, 1.5),
      muted: /MUTED/.test(out!),
      outputs: status ? parseSinks(status) : state.get().outputs,
    });
  }

  private watch(): void {
    if (!findExecutable('pactl')) {
      console.error('[audio] pactl not found: volume changes made outside LitheOS will not show');
      return;
    }
    let timer: NodeJS.Timeout | null = null;
    const p = spawn('pactl', ['subscribe'], { env: childEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
    this.watcher = p;
    p.stdout!.setEncoding('utf8');
    p.stdout!.on('data', (chunk: string) => {
      if (!/on (sink|server)/.test(chunk)) return;
      // our own slider moves also come back here; don't fight the user's drag
      if (this.settling() || timer) return;
      timer = setTimeout(() => {
        timer = null;
        void this.read();
      }, 80);
    });
    p.on('exit', () => {
      this.watcher = null;
      // PipeWire restarted (or isn't up yet at login): try again a few times
      if (this.restarts++ < 20) {
        setTimeout(() => {
          void this.read();
          this.watch();
        }, 3000);
      }
    });
    p.on('error', () => undefined);
  }

  setVolume(v: number): void {
    const volume = clamp(v, 0, maxVolume());
    this.lastOwnChange = Date.now();
    // moving the slider unmutes, like macOS
    if (state.get().muted) void run('wpctl', ['set-mute', SINK, '0'], 2000);
    state.set({ ...state.get(), volume, muted: false });
    this.pending = volume;
    if (this.busy) return;
    this.busy = true;
    void (async () => {
      // one wpctl at a time, always with the newest value (a slider drag sends many)
      while (this.pending !== null) {
        const next = this.pending;
        this.pending = null;
        await run('wpctl', ['set-volume', '-l', String(maxVolume()), SINK, next.toFixed(3)], 2000);
        this.lastOwnChange = Date.now();
      }
      this.busy = false;
    })();
  }

  setOutput(id: string): void {
    if (!/^\d+$/.test(id)) return;
    // the volume shown changes to the new output's; re-read once it is the default
    void run('wpctl', ['set-default', id], 2000).then(() => {
      this.lastOwnChange = 0;
      void this.read();
    });
  }

  setMuted(m: boolean): void {
    this.lastOwnChange = Date.now();
    state.set({ ...state.get(), muted: m });
    void run('wpctl', ['set-mute', SINK, m ? '1' : '0'], 2000);
  }

  stop(): void {
    this.watcher?.kill();
  }
}

/**
 * Development stand-in. Like the real system it answers each change late (an "echo" of the
 * value 250 ms later), so the UI is tested against stale values arriving mid-drag.
 */
class FakeAudio implements AudioBackend {
  async start(): Promise<void> {
    state.set({
      available: true,
      volume: 0.55,
      muted: false,
      outputs: [
        { id: '46', name: 'Built-in Audio Analog Stereo', active: true },
        { id: '51', name: 'HDMI / DisplayPort', active: false },
      ],
    });
  }
  setOutput(id: string): void {
    state.set({ ...state.get(), outputs: state.get().outputs.map((o) => ({ ...o, active: o.id === id })) });
  }
  setVolume(v: number): void {
    const volume = clamp(v, 0, maxVolume());
    state.set({ ...state.get(), volume, muted: false });
    setTimeout(() => state.set({ ...state.get(), volume }), 250);
  }
  setMuted(m: boolean): void {
    state.set({ ...state.get(), muted: m });
  }
}

let backendRef: AudioBackend | null = null;
export const getAudioState = (): AudioState => state.get();
/** Sets the default output's volume; returns the value actually used. */
export function setOutputVolume(v: number): number {
  const volume = clamp(v, 0, maxVolume());
  backendRef?.setVolume(volume);
  clickSoon();
  return volume;
}
export const setOutputMuted = (m: boolean): void => backendRef?.setMuted(m);

export function startAudio(): void {
  const backend: AudioBackend = useFakes ? new FakeAudio() : new WpctlAudio();
  backendRef = backend;
  void backend.start().catch((e) => console.error('[audio] failed to start:', e));
  on('audio:setVolume', (_e, v) => {
    if (!isNum(v)) return;
    backend.setVolume(v);
    clickSoon();
  });
  startMixer();
  on('audio:setMuted', (_e, m) => {
    if (isBool(m)) backend.setMuted(m);
  });
  on('audio:setOutput', (_e, id) => {
    if (isStr(id, 20)) backend.setOutput(id);
  });
}
