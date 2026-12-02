import { wakePhrase, type IrisTalkResult, type IrisVoiceState, type IrisVoiceStatus } from '../../../../shared/iris';
import type { Language } from '../../../../shared/i18n';
import type { Settings } from '../../../../shared/settingsSchema';
import { RATE } from './audio';
import type { Mic, Stt, Tts } from './devices';
import { joinSamples, VoiceDetector } from './vad';
import { cleanTranscript, matchWake } from './wake';

/**
 * Listening. The microphone is open only while it has a reason to be: the wake call is on and
 * allowed (and the screen unlocked), or push-to-talk is held. What is heard without the wake
 * phrase is dropped at once: not kept, not logged.
 */

export interface VoiceDeps {
  lang: () => Language;
  settings: () => Settings['iris']['voice'];
  /** Iris is on (and this isn't LitheOS Light). */
  usable: () => boolean;
  /** The rules in force allow keeping the microphone open. */
  wakeAllowed: () => boolean;
  /** False while the rules say "Ask" and no yes was given yet. */
  wakeConsent?: () => boolean;
  locked: () => boolean;
  mic: Mic;
  stt: Stt;
  tts: Tts;
  chime: () => void;
  /** The wake phrase was heard: show that Iris is listening. */
  onWake: () => void;
  /** A spoken command: carried out like a typed one; the answer may be read aloud. */
  onCommand: (text: string) => Promise<{ text: string; waiting: boolean }>;
  /** Read for an answer that waits for a click. */
  approvalText: () => string;
  log: (action: string, target: string, result?: 'done' | 'failed') => void;
  onState: (s: IrisVoiceState) => void;
  /** How long the command may take after the phrase alone. */
  awaitMs?: number;
  retryMs?: number[];
}

const MAX_TALK = RATE * 30;

interface Talk {
  chunks: Int16Array[];
  samples: number;
  /** Development: what the pretend microphone "heard". */
  injected: string | null;
}

export class VoiceController {
  private closeMic: (() => void) | null = null;
  private detector = new VoiceDetector((s) => void this.heard(s));
  private talk: Talk | null = null;
  private phase: 'transcribing' | 'speaking' | null = null;
  private awaiting: NodeJS.Timeout | null = null;
  private failures = 0;
  private retry: NodeJS.Timeout | null = null;
  private error: string | null = null;
  private abort = new AbortController();
  private wasWanted = false;
  private disposed = false;

  constructor(private d: VoiceDeps) {}

  private ready(): boolean {
    return this.d.stt.hasRuntime() && !!this.d.stt.model() && this.d.mic.available();
  }

  private canTalk(): boolean {
    return this.d.usable() && !this.d.locked() && this.ready();
  }

  /** The wake call should be listening now. */
  private wanted(): boolean {
    return this.d.settings().wake && this.d.wakeAllowed() && (this.d.wakeConsent?.() ?? true) && this.canTalk();
  }

  private status(): IrisVoiceStatus {
    if (this.talk) return 'recording';
    if (this.phase) return this.phase;
    if (!this.d.wakeAllowed() || !this.d.usable()) return 'blocked';
    if (!this.d.settings().wake) return 'off';
    if (this.d.locked()) return 'locked';
    if (!(this.d.wakeConsent?.() ?? true)) return 'asking';
    if (!this.d.stt.model()) return 'no-model';
    if (!this.d.stt.hasRuntime()) return 'no-runtime';
    if (!this.closeMic) return 'no-mic';
    return this.awaiting ? 'awaiting' : 'listening';
  }

  state(): IrisVoiceState {
    const s = this.d.settings();
    return {
      wakeAllowed: this.d.wakeAllowed() && this.d.usable(),
      wake: s.wake,
      phrase: wakePhrase(s.phrase, this.d.lang()),
      status: this.status(),
      micOpen: !!this.closeMic,
      ready: this.ready(),
      canTalk: this.canTalk(),
      model: this.d.stt.model()?.id ?? '',
      tts: this.d.tts.name(this.d.lang()),
      error: this.error,
    };
  }

  private emit(): void {
    if (!this.disposed) this.d.onState(this.state());
  }

  /** Call after anything it depends on changes: settings, policy, lock, downloads. */
  reconcile(): void {
    const wanted = this.wanted();
    // switching it off and on is how a person retries a microphone that failed
    if (wanted !== this.wasWanted) {
      this.wasWanted = wanted;
      this.failures = 0;
      this.error = null;
      if (this.retry) clearTimeout(this.retry);
      this.retry = null;
    }
    if (this.talk && !this.canTalk()) this.talk = null;
    if (!wanted) {
      this.stopAwaiting();
      // whatever is being transcribed or said belongs to a time when listening was allowed
      if (!this.canTalk()) {
        this.abort.abort();
        this.abort = new AbortController();
      }
    }
    if (wanted || this.talk) {
      if (!this.closeMic && !this.retry && this.failures <= this.retries().length) this.openMic();
    } else this.shutMic();
    this.emit();
  }

  private retries(): number[] {
    return this.d.retryMs ?? [2000, 10_000, 60_000];
  }

  private openMic(): void {
    this.detector.reset();
    try {
      this.closeMic = this.d.mic.open(
        (samples) => this.audio(samples),
        (why) => this.micFailed(why)
      );
    } catch (e) {
      this.micFailed((e as Error).message);
    }
  }

  private micFailed(why: string): void {
    console.error('[iris] microphone:', why);
    this.closeMic = null;
    this.error = why.split('\n').at(-1)!.slice(0, 200);
    this.talk = null;
    const wait = this.retries()[this.failures];
    this.failures += 1;
    if (wait !== undefined && this.wanted()) {
      this.retry = setTimeout(() => {
        this.retry = null;
        this.reconcile();
      }, wait);
    }
    this.emit();
  }

  private shutMic(): void {
    this.closeMic?.();
    this.closeMic = null;
    this.detector.reset();
  }

  private audio(samples: Int16Array): void {
    if (this.talk) {
      if (this.talk.samples < MAX_TALK) {
        this.talk.chunks.push(samples);
        this.talk.samples += samples.length;
      }
      return;
    }
    // while thinking or speaking, don't listen (it would hear its own voice)
    if (!this.phase && this.wanted()) this.detector.feed(samples);
  }

  private async transcribe(samples: Int16Array): Promise<string> {
    const model = this.d.stt.model();
    if (!model) return '';
    return cleanTranscript(await this.d.stt.transcribe(samples, this.d.lang(), model.path, this.abort.signal));
  }

  private async heard(samples: Int16Array): Promise<void> {
    if (this.phase || this.talk) return;
    this.phase = 'transcribing';
    // quiet about it unless it turns out to be for Iris: the badge shouldn't flicker at every noise
    let text = '';
    const signal = this.abort.signal;
    try {
      text = await this.transcribe(samples);
    } catch (e) {
      if (!signal.aborted) {
        console.error('[iris] speech to text:', (e as Error).message);
        this.error = (e as Error).message.slice(0, 200);
      }
    }
    this.phase = null;
    if (text && !signal.aborted) await this.handle(text);
    else this.emit();
  }

  private stopAwaiting(): void {
    if (this.awaiting) clearTimeout(this.awaiting);
    this.awaiting = null;
  }

  /** Something was said while the wake call listens. */
  async handle(text: string): Promise<void> {
    // it may have been switched off, or the screen locked, while it was being transcribed
    if (!this.wanted()) return;
    if (this.awaiting) {
      this.stopAwaiting();
      const again = matchWake(text, this.state().phrase);
      await this.command(again ? again.command || text : text);
      return;
    }
    const woke = matchWake(text, this.state().phrase);
    if (!woke) {
      this.emit();
      return;
    }
    this.d.log('voice.wake', this.state().phrase);
    this.d.chime();
    this.d.onWake();
    if (woke.command) await this.command(woke.command);
    else {
      this.awaiting = setTimeout(() => {
        this.awaiting = null;
        this.emit();
      }, this.d.awaitMs ?? 8000);
      this.emit();
    }
  }

  private async command(text: string): Promise<void> {
    this.phase = 'transcribing';
    this.emit();
    try {
      const answer = await this.d.onCommand(text);
      const say = answer.waiting ? this.d.approvalText() : answer.text;
      if (say && this.d.settings().replies && this.d.tts.name(this.d.lang()) && this.wanted()) {
        this.phase = 'speaking';
        this.emit();
        await this.d.tts.speak(say, this.d.lang(), this.abort.signal);
      }
    } catch (e) {
      console.error('[iris] voice command:', (e as Error).message);
    } finally {
      this.phase = null;
      this.detector.reset();
      this.emit();
    }
  }

  // ------------------------------------------------------------------ push to talk

  startTalking(): IrisTalkResult {
    if (!this.d.usable() || this.d.locked()) return { ok: false, error: 'disabled' };
    if (!this.ready()) return { ok: false, error: this.d.mic.available() ? 'not-ready' : 'no-mic' };
    if (this.talk || this.phase) return { ok: false, error: 'busy' };
    this.stopAwaiting();
    this.error = null;
    this.talk = { chunks: [], samples: 0, injected: null };
    if (!this.closeMic) this.openMic();
    if (!this.closeMic) {
      this.talk = null;
      this.emit();
      return { ok: false, error: 'no-mic' };
    }
    this.emit();
    return { ok: true, text: '' };
  }

  cancelTalking(): void {
    this.talk = null;
    this.reconcile();
  }

  /** Ends the recording and gives the words back, for the message box. */
  async stopTalking(): Promise<IrisTalkResult> {
    const talk = this.talk;
    if (!talk) return { ok: false, error: this.error ? 'no-mic' : 'failed' };
    this.talk = null;
    this.phase = 'transcribing';
    this.reconcile(); // closes the microphone if only the button had opened it
    const signal = this.abort.signal;
    try {
      const text = talk.injected ?? (talk.samples >= RATE / 4 ? await this.transcribe(joinSamples(talk.chunks)) : '');
      if (signal.aborted) return { ok: false, error: 'disabled' };
      if (!text) return { ok: false, error: 'nothing' };
      this.d.log('voice.talk', '');
      return { ok: true, text };
    } catch (e) {
      console.error('[iris] speech to text:', (e as Error).message);
      return { ok: false, error: 'failed' };
    } finally {
      this.phase = null;
      this.detector.reset();
      this.emit();
    }
  }

  /** Development only (the pretend microphone): as if `text` had been said. */
  async inject(text: string): Promise<boolean> {
    if (this.talk) {
      this.talk.injected = text;
      return true;
    }
    if (!this.wanted() || this.phase) return false;
    await this.handle(text);
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.stopAwaiting();
    if (this.retry) clearTimeout(this.retry);
    this.abort.abort();
    this.talk = null;
    this.shutMic();
  }
}
