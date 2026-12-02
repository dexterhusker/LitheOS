/**
 * Iris AI: what the pages and the system share (docs/... Iris AI Desktop & System
 * Architecture Specification V3). Model tiers, the pinned inference runtime, which tier suits
 * a computer, and the types of the `window.lithe.iris` contract. No Node or DOM here.
 */

import type { GraphApp, IntentVerb } from './graph';
import type { PackageSource } from './store';

// ------------------------------------------------------------------ the local endpoint

export const IRIS_PORT = 11434;
export const IRIS_ENDPOINT = `http://127.0.0.1:${IRIS_PORT}/v1`;
/** Not a secret: it only keeps web pages and stray programs from using the endpoint by accident. */
export const IRIS_API_KEY = 'lithe-local';
/** The alias that always means "the tier selected in LitheOS". */
export const IRIS_ACTIVE = 'iris-active';
/** Models installed by the installer (and by Settings, when this user may write there). */
export const IRIS_SYSTEM_DIR = '/var/lib/lithe/iris';

// ------------------------------------------------------------------ tiers

export const IRIS_TIER_IDS = ['iris-1b', 'iris-5b', 'iris-13b', 'iris-27b'] as const;
export type IrisTierId = (typeof IRIS_TIER_IDS)[number];
export const isIrisTier = (v: unknown): v is IrisTierId => (IRIS_TIER_IDS as readonly unknown[]).includes(v);

export interface IrisTierInfo {
  id: IrisTierId;
  /** Branded name; not translated. */
  name: string;
  /** The open-weight model behind it, and its licence. */
  base: string;
  licence: string;
  /** File name in the models folder. */
  file: string;
  /** Pinned to one revision, so the size and checksum below stay true. */
  url: string;
  size: number;
  sha256: string;
  /** The hardware floor, in the GB written on the box: enough of either is enough. */
  minVram: number | null;
  minRam: number;
  /**
   * Calls tools (move a file, open an app...) dependably. Iris Spark is too small for that: it
   * answers questions and runs Iris Pulse's commands, but file work goes to a larger tier.
   */
  reliableTools: boolean;
}

const hf = (repo: string, revision: string, file: string) => `https://huggingface.co/${repo}/resolve/${revision}/${file}`;

/** Sizes and SHA-256 sums as Hugging Face lists them for these revisions (read 2026-12-01). */
export const IRIS_TIERS: IrisTierInfo[] = [
  {
    id: 'iris-1b',
    name: 'Iris Spark',
    base: 'Qwen2.5 1.5B Instruct (Q4_K_M)',
    licence: 'Apache-2.0',
    file: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    url: hf('Qwen/Qwen2.5-1.5B-Instruct-GGUF', '91cad51170dc346986eccefdc2dd33a9da36ead9', 'qwen2.5-1.5b-instruct-q4_k_m.gguf'),
    size: 1117320736,
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e',
    minVram: null,
    minRam: 8,
    reliableTools: false,
  },
  {
    id: 'iris-5b',
    name: 'Iris Core',
    base: 'Qwen3 8B (Q4_K_M)',
    licence: 'Apache-2.0',
    file: 'Qwen3-8B-Q4_K_M.gguf',
    url: hf('Qwen/Qwen3-8B-GGUF', '7c41481f57cb95916b40956ab2f0b139b296d974', 'Qwen3-8B-Q4_K_M.gguf'),
    size: 5027783488,
    sha256: 'd98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785',
    minVram: 6,
    minRam: 12,
    reliableTools: true,
  },
  {
    id: 'iris-13b',
    name: 'Iris Prism',
    base: 'Qwen3 14B (Q4_K_M)',
    licence: 'Apache-2.0',
    file: 'Qwen3-14B-Q4_K_M.gguf',
    url: hf('Qwen/Qwen3-14B-GGUF', '530227a7d994db8eca5ab5ced2fb692b614357fd', 'Qwen3-14B-Q4_K_M.gguf'),
    size: 9001752960,
    sha256: '500a8806e85ee9c83f3ae08420295592451379b4f8cf2d0f41c15dffeb6b81f0',
    minVram: 10,
    minRam: 16,
    reliableTools: true,
  },
  {
    id: 'iris-27b',
    name: 'Iris Nova',
    base: 'Qwen3 32B (Q4_K_M)',
    licence: 'Apache-2.0',
    file: 'Qwen3-32B-Q4_K_M.gguf',
    url: hf('Qwen/Qwen3-32B-GGUF', '938a7432affaec9157f883a87164e2646ae17555', 'Qwen3-32B-Q4_K_M.gguf'),
    size: 19762149024,
    sha256: 'efd971561896866f0e910cce52761ca77b1b138090c7f15fe284676d57d1f689',
    minVram: 20,
    minRam: 32,
    reliableTools: true,
  },
];

export const irisTierInfo = (id: IrisTierId): IrisTierInfo => IRIS_TIERS.find((t) => t.id === id)!;

/**
 * llama.cpp's own build (Debian trixie packages neither llama.cpp nor Ollama). The Vulkan
 * build also runs on the processor alone. The archive unpacks to `llama-<version>/`.
 */
export const IRIS_RUNTIME = {
  version: 'b12833',
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12833/llama-b12833-bin-ubuntu-vulkan-x64.tar.gz',
  size: 37322005,
  sha256: 'd2792e7cd7c3f2df02194e45479709bb893b91da56fed5de678a81e2cc1b3aba',
};

// ------------------------------------------------------------------ hardware

export interface IrisHardware {
  /** Bytes of main memory. */
  ram: number;
  /** Bytes of a dedicated card's own memory; 0 without one (or when it can't be read). */
  vram: number;
  /** The dedicated card's name. */
  gpu: string | null;
}

const GIB = 1024 ** 3;
// a "16 GB" computer reports about 15.5 GiB, an "8 GB" card 7.99 GiB: allow for that
const hasGb = (bytes: number, nominal: number) => bytes >= nominal * GIB * 0.92;

// ------------------------------------------------------------------ voice: local speech to text

export const IRIS_VOICE_MODEL_IDS = ['whisper-tiny', 'whisper-base'] as const;
export type IrisVoiceModelId = (typeof IRIS_VOICE_MODEL_IDS)[number];
export const isVoiceModel = (v: unknown): v is IrisVoiceModelId => (IRIS_VOICE_MODEL_IDS as readonly unknown[]).includes(v);

export interface IrisVoiceModelInfo {
  id: IrisVoiceModelId;
  /** Not translated. */
  name: string;
  file: string;
  url: string;
  size: number;
  sha256: string;
}

const whisperModel = (file: string) => hf('ggerganov/whisper.cpp', '5359861c739e955e79d9a303bcbc70fb988958b1', file);

/** OpenAI's Whisper (MIT) in whisper.cpp's format. Sizes and sums as Hugging Face lists them (read 2026-12-01). */
export const IRIS_VOICE_MODELS: IrisVoiceModelInfo[] = [
  {
    id: 'whisper-tiny',
    name: 'Whisper tiny',
    file: 'ggml-tiny.bin',
    url: whisperModel('ggml-tiny.bin'),
    size: 77691713,
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
  },
  {
    id: 'whisper-base',
    name: 'Whisper base',
    file: 'ggml-base.bin',
    url: whisperModel('ggml-base.bin'),
    size: 147951465,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
  },
];

export const irisVoiceModelInfo = (id: IrisVoiceModelId): IrisVoiceModelInfo => IRIS_VOICE_MODELS.find((m) => m.id === id)!;

/**
 * whisper.cpp's own Linux build (Debian trixie doesn't package it). Its releases attach the
 * binaries to the "b<number>" builds; the archive unpacks to `folder/`.
 */
export const IRIS_WHISPER = {
  version: 'b5907',
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz',
  size: 10413708,
  sha256: 'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd',
  folder: 'whisper-bin-ubuntu-x64',
  binary: 'whisper-cli',
};

// ------------------------------------------------------------------ voice: the wake call

export const WAKE_PHRASES = { en: 'Hey Iris', es: 'Oye Iris', ca: 'Ei Iris' } as const;
export const WAKE_PHRASE_MAX = 40;

/** A phrase worth listening for: letters, digits, spaces and apostrophes; not too short (it would wake by accident). */
export function validWakePhrase(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return s.length <= WAKE_PHRASE_MAX && /^[\p{L}\p{N} '’-]+$/u.test(s) && s.replace(/[^\p{L}\p{N}]/gu, '').length >= 4;
}

/** '' (the default) follows the interface's language. */
export const wakePhrase = (stored: string, lang: keyof typeof WAKE_PHRASES): string => (validWakePhrase(stored) ? stored.trim() : WAKE_PHRASES[lang]);

export type IrisVoiceStatus =
  /** The wake call is switched off (push-to-talk may still be used). */
  | 'off'
  /** The security level, or Iris being off, forbids it. */
  | 'blocked'
  | 'locked'
  | 'no-model'
  | 'no-runtime'
  | 'no-mic'
  /** The user's permissions say "Ask": the microphone stays closed until they have said yes. */
  | 'asking'
  /** Waiting for the wake phrase: the microphone is open. */
  | 'listening'
  /** Heard the phrase alone: the next thing said is the command. */
  | 'awaiting'
  /** Push-to-talk is recording. */
  | 'recording'
  | 'transcribing'
  | 'speaking';

export interface IrisVoiceState {
  /** The security level allows listening for the wake phrase. */
  wakeAllowed: boolean;
  /** The user's switch. */
  wake: boolean;
  /** The phrase in use. */
  phrase: string;
  status: IrisVoiceStatus;
  /** The microphone is open right now. */
  micOpen: boolean;
  /** Speech can be turned into text: the program, a model and a recorder are there. */
  ready: boolean;
  /** Push-to-talk may be used (Iris on, a model downloaded, the screen unlocked). */
  canTalk: boolean;
  /** The speech model in use. */
  model: IrisVoiceModelId | '';
  /** What would read replies aloud; null: nothing installed. */
  tts: 'piper' | 'espeak-ng' | null;
  error: string | null;
}

export type IrisTalkResult = { ok: true; text: string } | { ok: false; error: 'disabled' | 'not-ready' | 'no-mic' | 'busy' | 'nothing' | 'failed' };

/** The tier fits on the graphics card. */
export const fitsGpu = (t: IrisTierInfo, hw: IrisHardware): boolean => t.minVram !== null && hasGb(hw.vram, t.minVram);
export const meetsFloor = (t: IrisTierInfo, hw: IrisHardware): boolean => fitsGpu(t, hw) || hasGb(hw.ram, t.minRam);

/**
 * The tier to suggest: by video memory first (6-8 GB: Iris Core). Without a suitable card the
 * processor does the work, so nothing bigger than Iris Core is suggested however much RAM there
 * is. Null: this computer is below every floor.
 */
export function recommendTier(hw: IrisHardware): IrisTierId | null {
  for (const id of ['iris-27b', 'iris-13b', 'iris-5b'] as const) if (fitsGpu(irisTierInfo(id), hw)) return id;
  if (hasGb(hw.ram, 16)) return 'iris-5b';
  return hasGb(hw.ram, 8) ? 'iris-1b' : null;
}

export type IrisCompat = 'instant' | 'balanced' | 'heavy' | 'exceeds';

export function compatOf(id: IrisTierId, hw: IrisHardware): IrisCompat {
  if (!meetsFloor(irisTierInfo(id), hw)) return 'exceeds';
  return id === 'iris-1b' ? 'instant' : id === 'iris-5b' ? 'balanced' : 'heavy';
}

/** Spec: with 16 GB+ of RAM and a dedicated card, Iris Spark can stay in RAM beside a big tier. */
export const canSplitResidency = (hw: IrisHardware): boolean => hw.vram > 0 && hasGb(hw.ram, 16);

// ------------------------------------------------------------------ policy and tools

/** /etc/lithe/iris-policy.json, written by lithe-security for the level in force. */
export interface IrisPolicy {
  securityLevel: number;
  enabled: boolean;
  allowNetworkAccess: boolean;
  /** ["*"] = every category. */
  allowedToolCategories: string[];
  requireUserConfirmation: string[];
  /** Whether the microphone may stay open for the wake phrase (never at levels 4 and 5). */
  allowVoiceWake: boolean;
  /** The rest only exist in the policy made from the user's own permissions. */
  origin?: IrisPolicySource;
  /** Ask before each download. */
  askDownload?: boolean;
  /** Ask before opening the microphone for the wake call. */
  askWake?: boolean;
}

// ------------------------------------------------------------------ the user's own permissions

/**
 * "Iris follows security level" switched off: the level's limits on Iris are replaced by
 * these, kept in /etc/lithe/iris-custom-policy.json. Only lithe-security writes that file
 * (as root; anything that gives Iris more asks for the password), and changing the security
 * level never touches it. It lifts Iris's own limits only: the system's protections stay.
 */
export const IRIS_CUSTOM_CAPS = ['read_files', 'write_files', 'run_commands', 'network_access', 'ui_toggles', 'system_settings', 'voice_wake', 'model_downloads'] as const;
export type IrisCustomCap = (typeof IRIS_CUSTOM_CAPS)[number];

/** From least to most: a change upwards gives Iris more. */
export const IRIS_ACCESS = ['block', 'ask', 'allow'] as const;
export type IrisAccess = (typeof IRIS_ACCESS)[number];
export type IrisPermissions = Record<IrisCustomCap, IrisAccess>;

export interface IrisCustomPolicy {
  followSecurityLevel: boolean;
  capabilities: IrisPermissions;
}

export interface IrisPermissionsPatch {
  followSecurityLevel?: boolean;
  capabilities?: Partial<IrisPermissions>;
}

/** Whose rules decided. */
export type IrisPolicySource = 'security-level' | 'custom-policy';

export type IrisCategory =
  | 'info'
  | 'media'
  | 'volume'
  | 'brightness'
  | 'app_launch'
  | 'ui_toggle'
  | 'system_setting'
  | 'file_read'
  | 'file_write'
  | 'file_delete'
  | 'shell_exec'
  /** Reading or writing an app's records (Notes, Tasks...), and installing or removing software: decided by the level and the app's own Allow / Ask / Block. */
  | 'app_read'
  | 'app_write'
  | 'app_install';

/** Settings → Iris AI → what Iris may do. The security level caps each of them. */
export const IRIS_CAPABILITIES = ['settings', 'readFiles', 'writeFiles', 'terminal'] as const;
export type IrisCapability = (typeof IRIS_CAPABILITIES)[number];
export type IrisCapState = 'allowed' | 'confirm' | 'blocked';

export const IRIS_SWITCHES = ['wifi', 'bluetooth', 'dark', 'nightlight', 'dnd', 'gaming', 'mute'] as const;
export type IrisSwitch = (typeof IRIS_SWITCHES)[number];

export const IRIS_METRICS = ['cpuTemp', 'gpuTemp', 'vram', 'battery', 'ram', 'disk'] as const;
export type IrisMetric = (typeof IRIS_METRICS)[number];

/** The services lithe-admin may restart that make sense to ask Iris for. */
export const IRIS_SERVICES = ['bluetooth', 'cups', 'ssh'] as const;
export type IrisService = (typeof IRIS_SERVICES)[number];

/**
 * Desktop settings Iris may change by name, each through the service that owns it (no commands,
 * no root). Colour names are GNOME's; 'slate' is our graphite and 'teal' a fixed colour.
 */
export const IRIS_DESKTOP_SETTINGS = ['accent', 'keyboard', 'text_scale', 'power_profile'] as const;
export type IrisDesktopSetting = (typeof IRIS_DESKTOP_SETTINGS)[number];
export const IRIS_ACCENT_NAMES = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'slate'] as const;
export const IRIS_TEXT_SCALES = ['0.9', '1', '1.15', '1.3'] as const;
export const IRIS_POWER_PROFILES = ['power-saver', 'balanced', 'performance'] as const;
/** A keyboard layout as xkb names it ("es", "us", "gb"), with an optional variant ("es:cat"). */
export const KEYBOARD_VALUE = /^[a-z]{2,3}(:[a-z0-9_]{1,20})?$/;

export const IRIS_MEDIA = ['play', 'pause', 'next', 'previous'] as const;
export type IrisMediaCommand = (typeof IRIS_MEDIA)[number];

export type IrisToolCall =
  | { tool: 'switch'; target: IrisSwitch; value: boolean | 'toggle' }
  | { tool: 'volume' | 'brightness'; percent: number; relative: boolean }
  | { tool: 'media'; command: IrisMediaCommand }
  | { tool: 'app.launch'; appId: string; name?: string }
  | { tool: 'settings.open'; page: string; anchor?: string; name?: string }
  | { tool: 'security.status' }
  | { tool: 'telemetry'; metric: IrisMetric }
  | { tool: 'math'; expression: string }
  | { tool: 'convert'; value: number; from: string; to: string }
  | { tool: 'timer.set'; seconds: number; alarm?: string }
  | { tool: 'timer.cancel' }
  | { tool: 'file.read'; path: string }
  | { tool: 'file.write'; path: string; content: string }
  | { tool: 'file.delete'; path: string }
  | { tool: 'file.list'; path: string }
  /** Moves or renames; never overwrites. */
  | { tool: 'file.move'; from: string; to: string }
  /** An app's open / search / create / summarize (shared/graph.ts). */
  | { tool: 'app.intent'; app: GraphApp; verb: IntentVerb; target?: string; content?: string; options?: Record<string, string> }
  /** What the window the user was working in shows. */
  | { tool: 'screen.context' }
  | { tool: 'store.search'; query: string }
  | { tool: 'store.install'; packageName: string; source: PackageSource; name?: string }
  | { tool: 'store.remove'; packageName: string; source: PackageSource; purgeData: boolean; name?: string }
  | { tool: 'shell.exec'; command: string }
  | { tool: 'service.restart'; service: IrisService }
  | { tool: 'desktop.set'; setting: IrisDesktopSetting; value: string }
  | { tool: 'desktop.get' };

/** Who asked: Iris Pulse, or an LLM tier. */
export type IrisEngine = 'iris-pulse' | IrisTierId;

export type IrisDenyReason = 'disabled' | 'level' | 'custom' | 'capability' | 'protected' | 'invalid' | 'locked' | 'app' | 'noapp' | 'missing' | 'ambiguous' | 'exists';

export interface IrisToolResult {
  status: 'done' | 'denied' | 'cancelled' | 'failed' | 'disabled';
  /** A short sentence for the user, in the interface's language. */
  reply: string;
  reason?: IrisDenyReason;
  /** What a tool printed or read (shell, file.read). */
  output?: string;
}

/** Where a request came from, noted in the activity log. */
export const IRIS_SOURCES = ['chat', 'spotlight', 'voice'] as const;
export type IrisSource = (typeof IRIS_SOURCES)[number];
export const isIrisSource = (v: unknown): v is IrisSource => (IRIS_SOURCES as readonly unknown[]).includes(v);

export interface IrisRouteResult {
  /** matched: a dry run; escalate: nothing deterministic matched (an LLM's job). */
  status: IrisToolResult['status'] | 'matched' | 'escalate';
  reply: string;
  reason?: IrisDenyReason;
  output?: string;
  /** What Pulse understood; null when it didn't. */
  call: IrisToolCall | null;
  /** How long deciding took (not carrying it out), in milliseconds. */
  routeMs: number;
  /** For "escalate": the tier that would answer, if the LLM runtime is ready to. */
  escalateTo?: IrisTierId | null;
  /** For "matched" (a dry run): running it would first ask for approval. */
  asks?: boolean;
}

// ------------------------------------------------------------------ state

export type IrisResult =
  | { ok: true }
  | { ok: false; error: 'disabled' | 'blocked' | 'declined' | 'offline' | 'space' | 'busy' | 'not-installed' | 'unknown-tier' | 'failed'; message?: string };

export interface IrisModel {
  id: IrisTierId;
  installed: boolean;
  size: number;
  compat: IrisCompat;
  recommended: boolean;
  residency: 'unloaded' | 'loading' | 'loaded';
}

export type IrisDownloadId = IrisTierId | IrisVoiceModelId;

export interface IrisDownload {
  tier: IrisDownloadId;
  phase: 'runtime' | 'model' | 'verifying' | 'paused' | 'failed';
  received: number;
  total: number;
  error: 'checksum' | 'space' | 'network' | 'blocked' | 'runtime' | null;
}

export interface IrisModelList {
  pulse: {
    /** The user's switch. */
    enabled: boolean;
    /** Enabled and allowed by the security level. */
    active: boolean;
    apps: number;
    panels: number;
  };
  models: IrisModel[];
  /** The selected tier, if installed; '' = Iris Pulse only. With Iris Auto: the tier it last chose (the lightest downloaded one before the first answer). */
  selected: IrisTierId | '';
  /** Iris Auto is the choice: each message goes to the tier that suits it. */
  auto: boolean;
  recommended: IrisTierId | null;
  hardware: IrisHardware;
}

export interface IrisState extends IrisModelList {
  policy: {
    level: number;
    enabled: boolean;
    network: boolean;
    /** 'invalid': the policy file can't be read, so Iris stays off. */
    source: 'file' | 'default' | 'invalid';
    /** "Iris follows security level". */
    followSecurityLevel: boolean;
    origin: IrisPolicySource;
    /** The user's own choices; while following the level, what they would start from. */
    custom: IrisPermissions;
  };
  llm: {
    enabled: boolean;
    /** False on Lithe Light, or when the level turns Iris off. */
    allowed: boolean;
    light: boolean;
    status: 'off' | 'listening' | 'port-busy';
    endpoint: string;
    runtime: boolean;
    loaded: IrisTierId[];
    loading: IrisTierId | null;
    /** A game is running: models are out of memory until it ends. */
    suspended: boolean;
    split: boolean;
    /** A graphics card with memory of its own was found. */
    gpuAvailable: boolean;
    /** Where models run now (the CPU / GPU switch, or what was found). */
    compute: 'cpu' | 'gpu';
    error: string | null;
  };
  download: IrisDownload | null;
  /** Speech-to-text models (whisper.cpp). */
  voiceModels: { id: IrisVoiceModelId; installed: boolean; size: number }[];
  storage: { dir: string; used: number; free: number };
  capabilities: Record<IrisCapability, IrisCapState>;
}

export interface IrisAuditEntry {
  time: string;
  engine: IrisEngine | 'user' | 'system';
  /** A tool's name, or a model action ('model.switch', 'model.download'...). */
  action: string;
  /** What it acted on: a path, an app, a setting. Never file contents. */
  target: string;
  approval: 'not-needed' | 'approved' | 'approved-session' | 'declined' | 'blocked';
  result: 'done' | 'failed' | 'denied' | 'cancelled';
  level: number;
  /** Asked from the chat, the quick search, or by voice (absent: Settings and the system). */
  source?: IrisSource;
  /** Whose rules were in force when it was decided. */
  policy?: IrisPolicySource;
}

export interface IrisAudit {
  entries: IrisAuditEntry[];
  /** False: an earlier line was changed or removed (each line carries the one before's hash). */
  intact: boolean;
}

// ------------------------------------------------------------------ chat

export const IRIS_ATTACHMENT_KINDS = ['file', 'folder', 'terminal'] as const;
export type IrisAttachmentKind = (typeof IRIS_ATTACHMENT_KINDS)[number];

/** Something the user put in front of the model. Its text stays in the system process. */
export interface IrisAttachment {
  id: string;
  kind: IrisAttachmentKind;
  /** A file or folder name; for 'terminal' the page names it. */
  label: string;
  /** Its path; for 'terminal', 'terminal' (a Terminal tab) or 'journal' (the system's log). */
  detail: string;
  chars: number;
  truncated: boolean;
}

export type IrisAttachResult = { ok: true } | { ok: false; error: 'disabled' | 'protected' | 'unreadable' | 'empty' | 'cancelled' | 'limit' };

export interface IrisDiffLine {
  sign: ' ' | '+' | '-';
  text: string;
}

/** 'queued': the model asked for several steps; this one waits for the steps before it. */
export type IrisCardState = 'queued' | 'pending' | 'running' | 'done' | 'denied' | 'failed' | 'cancelled';

/** One action a model (or Iris Pulse) proposed, shown in the conversation. */
export interface IrisCard {
  id: string;
  tool: IrisToolCall['tool'] | 'unknown';
  /** What it does, in a sentence. */
  title: string;
  /** The exact command, or the file's path. */
  detail: string;
  /** For a file about to be written: what would be written, or how it would change. */
  content?: string;
  diff?: IrisDiffLine[];
  state: IrisCardState;
  reply?: string;
  /** What the tool printed or read. */
  output?: string;
  /** The function call the model made (kept to send earlier tool use back as real tool calls, never as text). */
  fn?: { name: string; args: string };
}

export type IrisMessageError = 'no-model' | 'off' | 'disabled' | 'gaming' | 'failed' | 'empty' | 'timeout';

export interface IrisMessage {
  id: string;
  role: 'user' | 'assistant';
  time: string;
  text: string;
  /** Who answered. */
  engine?: IrisEngine;
  /** Iris Auto chose the engine. */
  auto?: boolean;
  attachments?: IrisAttachment[];
  cards?: IrisCard[];
  status?: 'streaming' | 'done' | 'error' | 'stopped';
  error?: IrisMessageError;
  /** Said, not typed. */
  voice?: boolean;
}

export interface IrisConversation {
  id: string;
  /** The first thing asked, shortened. */
  title: string;
  updated: string;
  messages: IrisMessage[];
}

export interface IrisChatState {
  list: { id: string; title: string; updated: string }[];
  current: IrisConversation | null;
  /** An answer is being written, or waits for an approval. */
  busy: boolean;
  /** Attachments waiting to go with the next message. */
  pending: IrisAttachment[];
  /** The last answer's speed. */
  tokensPerSecond: number | null;
}

/** The quick search's conversation (not in IrisAI's list until promoted). */
export interface IrisQuickState {
  conversation: IrisConversation | null;
  busy: boolean;
}

export type IrisCardDecision = 'once' | 'session' | 'deny';
export interface IrisApproval {
  card: string;
  decision: IrisCardDecision;
}

export type IrisArtifactResult = { ok: true; path: string; editor: string } | { ok: false; error: 'no-editor' | 'invalid' | 'failed'; path?: string };

/** What the system asks the quick search window to do when it opens. */
export interface SpotlightRequest {
  /** Changes at every opening. */
  n: number;
  /** 'type': an empty field. 'voice': show the quick conversation (something was said). */
  mode: 'type' | 'voice';
}

export type IrisContinueResult = { ok: true; path: string; backup: string | null } | { ok: false; error: 'exists' | 'no-model' | 'blocked' | 'failed'; path?: string };
