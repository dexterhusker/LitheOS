import { app, BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  IRIS_ACCESS,
  IRIS_ATTACHMENT_KINDS,
  IRIS_CUSTOM_CAPS,
  IRIS_PORT,
  IRIS_SYSTEM_DIR,
  isIrisSource,
  isIrisTier,
  type IrisApproval,
  type IrisAttachmentKind,
  type IrisAttachResult,
  type IrisChatState,
  type IrisEngine,
  type IrisHardware,
  type IrisPermissions,
  type IrisPermissionsPatch,
  type IrisQuickState,
  type IrisState,
  type IrisVoiceState,
} from '../../../shared/iris';
import { translate, type TranslationKey } from '../../../shared/i18n';
import type { AdminResult } from '../../../shared/ipc';
import { appWindows, setAppLifecycle } from '../../apps/appWindow';
import { childEnv, DATA_HOME, debounce, findExecutable, HOME, run, useFakes } from '../../env';
import { handle, topic, type TopicHandle } from '../../hub';
import { pickFiles } from '../../surfaces/filePicker';
import { isLocked, onLockChange } from '../../surfaces/lock';
import { showDialog, showSpotlight, spotlightWindow } from '../../surfaces/popups';
import { launchApp, onAppsChange } from '../apps';
import { getEdition } from '../edition';
import { probeGraphics } from '../installer';
import { recentTerminalOutput } from '../pty';
import { getSecurity, onSecurityChange, setIrisCustom } from '../security';
import { ROOT, simulated, standInIrisCustom } from '../security/run';
import { getSettings, onSettingsChange, updateSettings } from '../settings';
import { sendToVsCode } from './artifacts';
import { cleanTerminal, collectFile, collectFolder } from './attachments';
import { AuditLedger } from './audit';
import { IrisChat } from './chat';
import { IrisCore } from './core';
import { download, type DownloadOptions } from './download';
import { appsBridge } from './appsbridge';
import { registryItems, systemHost } from './host';
import { ModelStore, VoiceStore } from './models';
import { customPolicy, loadPolicy, widens, type LoadedPolicy } from './policy';
import { extractRuntime, extractWhisper, fakeBackend, findRuntime, findWhisper, killAllModels, killLeftovers, llamaBackend } from './runtime';
import { chimeSamples } from './voice/audio';
import { VoiceController } from './voice/controller';
import { commandMic, commandTts, playSamples, whisperTranscribe, type Mic, type Stt, type Tts } from './voice/devices';

/**
 * Iris AI's system service: connects IrisCore (core.ts) to LitheOS — settings, the security
 * level's policy file (watched), the apps registry, dialogs and IPC (shared/ipc.ts, iris).
 *
 * Fake mode (LITHE_FAKE=1, always on Windows): downloads are acted out, models are pretend
 * servers in this process, shell commands aren't run, and nothing outside the user's own
 * folders is touched. The policy comes from the simulated security level.
 */

let core: IrisCore | null = null;
let chat: IrisChat | null = null;
let voice: VoiceController | null = null;

// ------------------------------------------------------------------ the policy

const policyDir = `${ROOT}/etc/lithe`;
const POLICY_FILES = ['iris-policy.json', 'iris-custom-policy.json'];
const [policyFile, customFile] = POLICY_FILES.map((f) => `${policyDir}/${f}`) as [string, string];

/** null: no such file; undefined: there, but unreadable. */
function readOptional(file: string): string | null | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
}

/** The user's own permissions file (development on Windows keeps it in memory). */
const readCustom = () => (useFakes && !simulated ? standInIrisCustom() : readOptional(customFile));

const levelNow = () => {
  const s = getSecurity();
  // no level was ever applied (the live USB: Standard) or development on Windows
  return s.level ?? s.saved ?? 2;
};

const readPolicy = (): LoadedPolicy => loadPolicy(readOptional(policyFile), levelNow(), readCustom());

/** "Iris follows security level" and the eight Allow / Ask / Block choices. */
async function setPermissions(raw: unknown): Promise<AdminResult> {
  if (!core) return { ok: false, error: 'failed' };
  const patch = (raw && typeof raw === 'object' ? raw : {}) as IrisPermissionsPatch;
  const saved = core.savedCustom;
  const follow = typeof patch.followSecurityLevel === 'boolean' ? patch.followSecurityLevel : (saved?.followSecurityLevel ?? true);
  const capabilities: IrisPermissions = { ...core.permissions() };
  const changes: string[] = [];
  for (const cap of IRIS_CUSTOM_CAPS) {
    const v = patch.capabilities?.[cap];
    if (v !== undefined && (IRIS_ACCESS as readonly string[]).includes(v) && v !== capabilities[cap]) {
      capabilities[cap] = v;
      changes.push(`${cap}=${v}`);
    }
  }
  if (follow !== (saved?.followSecurityLevel ?? true)) changes.unshift(`followSecurityLevel=${follow}`);
  if (!changes.length) return { ok: true };
  const after = follow
    ? loadPolicy(readOptional(policyFile), levelNow(), JSON.stringify({ followSecurityLevel: true, capabilities })).policy
    : customPolicy(capabilities, levelNow());
  const more = widens(core.policyNow(), after, getSettings().iris.perms);
  const r = await setIrisCustom([follow ? 'follow' : 'custom', ...IRIS_CUSTOM_CAPS.map((cap) => `${cap}=${capabilities[cap]}`)], more);
  policyChanged();
  await core.reconcile();
  core.logEvent('permissions.change', changes.join(' '), undefined, r.ok ? 'done' : r.error === 'failed' ? 'failed' : 'denied');
  return r;
}

/** Set by startIris: look for the policy files again. */
let policyChanged: () => void = () => undefined;

// ------------------------------------------------------------------ the computer

let hardware: IrisHardware = { ram: os.totalmem(), vram: 0, gpu: null };

async function probeHardware(): Promise<void> {
  const gpus = await probeGraphics();
  const best = gpus.filter((g) => g.vram).sort((a, b) => b.vram! - a.vram!)[0];
  hardware = { ram: useFakes ? 16 * 1024 ** 3 : os.totalmem(), vram: best?.vram ?? 0, gpu: best?.name ?? null };
}

let lastProbe = 0;
let probing: Promise<void> | null = null;
/**
 * The first look happens at start, often before the NVIDIA driver (nvidia-smi) is installed;
 * a "no card" answer must not stick. While none is found, look again, at most every 30 s
 * (nothing signals that a driver arrived: justified polling, and only on reconcile).
 */
function refreshHardware(force: boolean): Promise<void> {
  if (probing) return probing;
  if (!force && (hardware.vram > 0 || Date.now() - lastProbe < 30_000)) return Promise.resolve();
  lastProbe = Date.now();
  probing = probeHardware()
    .catch((e) => console.error('[iris] hardware probe:', (e as Error).message))
    .finally(() => (probing = null));
  return probing;
}

// ------------------------------------------------------------------ development fakes

/** A download acted out in about three seconds; pausing and resuming work. */
function fakeFetch() {
  const arrived = new Map<string, number>();
  return async (o: DownloadOptions): Promise<'done' | 'aborted'> => {
    for (let got = arrived.get(o.dest) ?? 0; got < o.size; ) {
      await new Promise((r) => setTimeout(r, 300));
      if (o.signal?.aborted) return 'aborted';
      got = Math.min(o.size, got + o.size / 10);
      arrived.set(o.dest, got);
      o.onProgress?.(Math.round(got));
    }
    o.onVerify?.();
    await new Promise((r) => setTimeout(r, 300));
    if (o.signal?.aborted) return 'aborted';
    arrived.delete(o.dest);
    return 'done';
  };
}

// ------------------------------------------------------------------ the confirmation

async function confirm(req: { title: string; message: string }): Promise<'once' | 'session' | 'deny'> {
  const lang = getSettings().language;
  const label = (key: TranslationKey) => translate(lang, key);
  const answer = await showDialog({
    kind: 'choice',
    title: req.title,
    message: req.message,
    // the last one is what Enter does: refusing
    buttons: [
      { id: 'once', label: label('iris.ask.once') },
      { id: 'session', label: label('iris.ask.session') },
      { id: 'deny', label: label('iris.ask.deny') },
    ],
    timeoutMs: 120_000,
  });
  return answer === 'once' || answer === 'session' ? answer : 'deny';
}

// ------------------------------------------------------------------ Gaming Mode

/** services/gaming: a game started (true) or ended. Iris Pulse stays either way. */
export function irisGameRunning(on: boolean): void {
  if (!core) return;
  if (on && !getSettings().iris.gamingHandoff) return;
  void core.vramHandoff(on ? 'enter' : 'exit');
}

/**
 * `lithe-ctl iris vram enter|exit`, for a game launcher's own hook. With development fakes
 * only, `lithe-ctl iris voice say <words>` stands for speaking into the pretend microphone.
 */
export async function irisCommand(args: string[]): Promise<string | void> {
  if (useFakes && voice && args[0] === 'voice' && args[1] === 'say') {
    return (await voice.inject(args.slice(2).join(' '))) ? undefined : 'Iris is not listening';
  }
  if (!core || args[0] !== 'vram' || (args[1] !== 'enter' && args[1] !== 'exit')) return 'usage: lithe-ctl iris vram enter|exit';
  // "enter" answers once the memory is free; "exit" at once (reloading a model takes longer
  // than lithe-ctl waits)
  if (args[1] === 'enter') await core.vramHandoff('enter');
  else void core.vramHandoff('exit');
}

// ------------------------------------------------------------------ attachments

/** @file, @folder, @terminal: the user chooses; the text stays here until it is sent. */
async function attach(kind: IrisAttachmentKind, parent: BrowserWindow | null): Promise<IrisAttachResult> {
  if (!core || !chat || !core.enabled) return { ok: false, error: 'disabled' };
  const budget = chat.attachmentBudget();
  const add = (label: string, detail: string, text: string, truncated: boolean): IrisAttachResult => {
    if (!chat!.addAttachment({ kind, label, detail, truncated }, text)) return { ok: false, error: 'limit' };
    core!.logEvent('chat.attach', kind === 'terminal' ? detail : detail, 'chat');
    return { ok: true };
  };
  if (kind === 'terminal') {
    const output = recentTerminalOutput();
    let found = output ? cleanTerminal(output, budget) : null;
    if (found?.text) return add('', 'terminal', found.text, found.truncated);
    // no terminal open: the system's recent log (what this user may read of it)
    const journal = useFakes
      ? 'Dec 01 10:00:00 lithe NetworkManager[600]: (test mode) wlan0: connected\nDec 01 10:00:02 lithe systemd[1]: (test mode) Started a service.'
      : await run('journalctl', ['-n', '150', '--no-pager', '-o', 'short-iso'], 8000);
    found = journal ? cleanTerminal(journal, budget) : null;
    return found?.text ? add('', 'journal', found.text, found.truncated) : { ok: false, error: 'empty' };
  }
  const paths = await pickFiles(
    {
      mode: kind === 'file' ? 'open' : 'folder',
      title: translate(getSettings().language, kind === 'file' ? 'iris.attach.pickFile' : 'iris.attach.pickFolder'),
      defaultPath: HOME,
      multiple: kind === 'file',
    },
    parent
  );
  if (!paths) return { ok: false, error: 'cancelled' };
  let result: IrisAttachResult = { ok: true };
  for (const p of paths) {
    // the level may have changed while the dialog was open
    if (!core.enabled) return { ok: false, error: 'disabled' };
    const got = kind === 'file' ? collectFile(p, HOME, core.confinement, budget) : collectFolder(p, HOME, core.confinement, budget);
    const added = got.ok ? add(path.basename(p), p, got.text, got.truncated) : { ok: false as const, error: got.error };
    if (!added.ok) result = added;
  }
  return result;
}

// ------------------------------------------------------------------ voice

function voiceParts(voiceStore: VoiceStore, roots: () => string[], runtimeInstalled: () => boolean, tmpDir: string): { mic: Mic; stt: Stt; tts: Tts; chime: () => void } {
  const model = () => voiceStore.pick(getSettings().iris.voice.model);
  if (useFakes) {
    // a microphone that hears nothing by itself: `lithe-ctl iris voice say ...` speaks into it
    return {
      mic: { available: () => process.env.LITHE_FAKE_MIC !== 'none', open: () => () => undefined },
      stt: { hasRuntime: runtimeInstalled, model, transcribe: async () => '' },
      tts: { name: () => 'espeak-ng', speak: async (text) => console.log('[iris] (test mode) would say:', text) },
      chime: () => console.log('[iris] (test mode) chime'),
    };
  }
  const whisper = () => {
    const p = process.env.LITHE_WHISPER || findWhisper(roots()) || findExecutable('whisper-cli');
    return p ? [p] : null;
  };
  const player = () => findExecutable('pacat');
  return {
    mic: commandMic(() => {
      const p = findExecutable('parec') ?? findExecutable('pw-record');
      return p ? [p] : null;
    }, childEnv),
    stt: { hasRuntime: () => !!whisper(), model, transcribe: whisperTranscribe(whisper, childEnv, tmpDir) },
    tts: commandTts({
      env: childEnv,
      espeak: () => findExecutable('espeak-ng'),
      piper: () => process.env.LITHE_PIPER || findExecutable('piper-tts'),
      voiceDirs: () => roots().map((r) => path.join(r, 'voice')),
      player,
    }),
    chime: () => {
      const p = player();
      if (p) playSamples(p, chimeSamples(), childEnv());
    },
  };
}

/** IrisAI's window, if it is on screen. */
const irisWindow = () => appWindows('iris').filter((w) => w.isVisible() && !w.isMinimized()).at(-1) ?? null;

/** Only IrisAI and the quick search may talk, attach and answer approval cards. */
function fromIris(e: IpcMainInvokeEvent): boolean {
  const win = BrowserWindow.fromWebContents(e.sender);
  return !!win && (win === spotlightWindow() || appWindows('iris').includes(win));
}

// ------------------------------------------------------------------ start

export function startIris(): void {
  const data = path.join(DATA_HOME, 'lithe', useFakes ? 'iris-sim' : 'iris');
  const system = useFakes ? null : (process.env.LITHE_IRIS_DIR ?? IRIS_SYSTEM_DIR);
  const home = process.env.LITHE_IRIS_DIR && useFakes ? process.env.LITHE_IRIS_DIR : data;
  const store = new ModelStore(system, home, useFakes);
  const roots = () => [...new Set([store.root(), ...(system ? [system] : []), home])];
  const llamaServer = () => process.env.LITHE_LLAMA_SERVER || findRuntime(roots()) || findExecutable('llama-server');
  const runtimeDirectory = process.env.XDG_RUNTIME_DIR && existsSync(process.env.XDG_RUNTIME_DIR) ? process.env.XDG_RUNTIME_DIR : os.tmpdir();
  const pidFile = path.join(runtimeDirectory, 'lithe-iris.pids');
  if (!useFakes) killLeftovers(pidFile);
  let fakeRuntime = false;

  const voiceStore = new VoiceStore(store);
  let fakeWhisper = false;
  const whisperInstalled = () =>
    useFakes ? fakeWhisper || voiceStore.installed().length > 0 : !!(process.env.LITHE_WHISPER || findWhisper(roots()) || findExecutable('whisper-cli'));

  let published: TopicHandle<IrisState> | null = null;
  let followUp: () => void = () => undefined;
  const iris = new IrisCore({
    host: systemHost,
    apps: appsBridge,
    home: HOME,
    lang: () => getSettings().language,
    locked: () => isLocked(),
    confirm,
    settings: () => getSettings().iris,
    updateSettings: (patch) => updateSettings({ iris: patch }),
    loadPolicy: readPolicy,
    edition: () => getEdition().edition,
    hardware: () => hardware,
    refreshHardware,
    ledger: new AuditLedger(path.join(data, 'audit.jsonl')),
    store,
    backend: useFakes
      ? fakeBackend()
      : llamaBackend({
          command: () => {
            const p = llamaServer();
            return p ? [p] : null;
          },
          env: childEnv,
          pidFile,
        }),
    port: Number(process.env.LITHE_IRIS_PORT) || IRIS_PORT,
    runtime: useFakes
      ? { installed: () => fakeRuntime || store.installed().length > 0, extract: async () => (fakeRuntime = true) }
      : { installed: () => !!llamaServer(), extract: extractRuntime },
    voiceStore,
    voiceRuntime: {
      installed: whisperInstalled,
      extract: useFakes ? async () => (fakeWhisper = true) : extractWhisper,
    },
    fetch: useFakes ? fakeFetch() : (o) => download({ ...o, env: childEnv() }),
    ...(useFakes ? { freeSpace: () => 500 * 1024 ** 3 } : {}),
    registry: registryItems,
    onState: (s) => {
      published?.set(s);
      followUp();
    },
  });
  core = iris;
  published = topic<IrisState>('iris', iris.state());

  // ---------------------------------------------------------------- conversations and voice

  let chatTopic: TopicHandle<IrisChatState> | null = null;
  let quickTopic: TopicHandle<IrisQuickState> | null = null;
  const conversations = new IrisChat({
    core: iris,
    file: path.join(data, 'chats.json'),
    home: HOME,
    lang: () => getSettings().language,
    settings: () => getSettings().iris,
    onChat: (s) => chatTopic?.set(s),
    onQuick: (s) => quickTopic?.set(s),
  });
  chat = conversations;
  chatTopic = topic<IrisChatState>('iris:chat', conversations.state());
  quickTopic = topic<IrisQuickState>('iris:quick', conversations.quickState());

  let voiceTopic: TopicHandle<IrisVoiceState> | null = null;
  /** Where the spoken command goes: IrisAI if it is open, else the quick search. */
  let spokenToQuick = true;
  const listener = new VoiceController({
    lang: () => getSettings().language,
    settings: () => getSettings().iris.voice,
    usable: () => iris.voiceUsable,
    wakeAllowed: () => iris.wakeAllowed,
    wakeConsent: () => iris.wakeConsented,
    locked: () => isLocked(),
    ...voiceParts(voiceStore, roots, whisperInstalled, runtimeDirectory),
    onWake: () => {
      const win = irisWindow();
      spokenToQuick = !win;
      if (win) {
        win.show();
        win.focus();
      } else {
        conversations.clearQuick();
        showSpotlight('voice');
      }
    },
    onCommand: (text) => conversations.send(text, { quick: spokenToQuick, source: 'voice' }),
    approvalText: () => translate(getSettings().language, 'iris.voice.needsApproval'),
    log: (action, target, result) => iris.logEvent(action, target, 'voice', result),
    onState: (s) => voiceTopic?.set(s),
  });
  voice = listener;
  voiceTopic = topic<IrisVoiceState>('iris:voice', listener.state());

  followUp = debounce(() => {
    if (!iris.enabled) conversations.stopAll();
    listener.reconcile();
  }, 100);
  onLockChange(() => {
    // a question that couldn't be asked while locked is asked now
    void iris.reconcile();
    listener.reconcile();
  });

  handle('iris:route-fast', (_e, text, dryRun, source) =>
    iris.routeFast(typeof text === 'string' ? text : '', dryRun === true, isIrisSource(source) && source !== 'voice' ? source : undefined)
  );
  handle('iris:list-models', () => iris.models());
  handle('iris:switch-model', (_e, tier) => iris.switchModel(tier));
  // only the IrisAI window (and Settings) may free the models by hand
  handle('iris:unload', (e) => (fromIris(e) ? iris.unload() : { ok: false, error: 'disabled' }));
  // closing IrisAI frees the memory (an answer being written finishes first); opening it loads the chosen model again
  setAppLifecycle('iris', { opened: () => iris.reopen(), closed: () => void iris.unload(true) });
  handle('iris:download-tier', (_e, tier, action) => iris.downloadTier(tier, action));
  handle('iris:delete-tier', (_e, tier) => iris.deleteTier(tier));
  // with `approval`: the answer to a card. The call is the one kept here, whatever a page sends.
  handle('iris:execute-tool', (e, call, engine, approval) => {
    const a = approval as Partial<IrisApproval> | null | undefined;
    if (a && typeof a.card === 'string') {
      const decision = a.decision === 'once' || a.decision === 'session' ? a.decision : 'deny';
      return conversations.answerCard(fromIris(e) ? a.card : '', decision);
    }
    return iris.executeTool(call, isIrisTier(engine) ? (engine as IrisEngine) : 'iris-pulse');
  });
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  handle('iris:chat-send', (e, message) => {
    if (fromIris(e)) void conversations.send(text(message), { source: 'chat' });
  });
  handle('iris:chat-stop', (e) => fromIris(e) && conversations.stop());
  handle('iris:chat-new', (e) => fromIris(e) && conversations.newConversation());
  handle('iris:chat-open', (e, id) => fromIris(e) && conversations.open(text(id)));
  handle('iris:chat-remove', (e, id) => fromIris(e) && conversations.remove(text(id)));
  handle('iris:attach', (e, kind) =>
    fromIris(e) && (IRIS_ATTACHMENT_KINDS as readonly unknown[]).includes(kind)
      ? attach(kind as IrisAttachmentKind, BrowserWindow.fromWebContents(e.sender))
      : { ok: false, error: 'disabled' }
  );
  handle('iris:detach', (e, id) => fromIris(e) && conversations.detach(text(id)));
  handle('iris:quick-ask', (e, message) => {
    if (fromIris(e)) void conversations.send(text(message), { quick: true, source: 'spotlight' });
  });
  handle('iris:quick-stop', (e) => fromIris(e) && conversations.stopQuick());
  handle('iris:quick-clear', (e) => fromIris(e) && conversations.clearQuick());
  handle('iris:quick-promote', async (e) => {
    if (!fromIris(e) || !conversations.promote()) return false;
    return (await launchApp('lithe:iris', ['chat'])).ok;
  });
  handle('iris:talk', (e, action) => {
    if (!fromIris(e)) return { ok: false, error: 'disabled' };
    if (action === 'start') return listener.startTalking();
    if (action === 'stop') return listener.stopTalking();
    listener.cancelTalking();
    return { ok: true, text: '' };
  });
  handle('iris:artifact', async (e, language, content) => {
    if (!fromIris(e)) return { ok: false, error: 'invalid' };
    const r = await sendToVsCode(language, content);
    if (r.ok) iris.logEvent('artifact.send', r.path, 'chat');
    return r;
  });
  handle('iris:vram-handoff', (_e, action) => (action === 'enter' || action === 'exit' ? iris.vramHandoff(action) : { suspended: iris.router.isSuspended }));
  // only the pages that show these choices may change them (and more asks for the password)
  handle('iris:set-permissions', (e, patch) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win && [...appWindows('iris'), ...appWindows('settings')].includes(win) ? setPermissions(patch) : { ok: false, error: 'denied' };
  });
  handle('iris:audit', (_e, limit) => new AuditLedger(path.join(data, 'audit.jsonl')).read(typeof limit === 'number' ? Math.min(200, Math.max(1, limit)) : 50));
  handle('iris:continue-config', (_e, overwrite) => iris.continueConfig(overwrite === true));

  // the policy changes with the security level: lithe-security rewrites the file, and the
  // security service tells when a level has been applied
  let watcher: FSWatcher | null = null;
  const changed = debounce(() => void iris.reconcile(), 300);
  const watchPolicy = () => {
    if (watcher || !existsSync(policyDir)) return;
    try {
      watcher = watch(policyDir, (_ev, file) => {
        if (file && POLICY_FILES.includes(file.toString())) changed();
      });
    } catch (e) {
      console.error('[iris] cannot watch', policyDir, (e as Error).message);
    }
  };
  watchPolicy();
  policyChanged = watchPolicy;
  onSecurityChange(() => {
    watchPolicy();
    changed();
  });
  // the apps service watches the .desktop folders (inotify): Pulse follows it
  onAppsChange(() => iris.invalidateRegistry());
  onSettingsChange((s, prev) => {
    if (s.language !== prev.language) iris.invalidateRegistry();
    // (where the rules forbid it, the core turns it off and writes that itself)
    if (s.iris.voice.wake !== prev.iris.voice.wake && iris.wakeAllowed) iris.logEvent(s.iris.voice.wake ? 'voice.wake-on' : 'voice.wake-off', '');
    if (JSON.stringify(s.iris) !== JSON.stringify(prev.iris)) {
      if (!s.iris.gamingHandoff && prev.iris.gamingHandoff && iris.router.isSuspended) void iris.vramHandoff('exit');
      void iris.reconcile();
    }
  });
  // the recorder and the models must not outlive LitheOS
  app.on('will-quit', () => {
    listener.dispose();
    conversations.dispose();
    killAllModels();
  });
  process.on('exit', () => {
    listener.dispose();
    killAllModels();
  });

  void refreshHardware(true).then(() => iris.reconcile());
}
