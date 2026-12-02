/**
 * The settings, declared once. Their type, their defaults and their validation all come from
 * this declaration (system/services/settings uses `SETTINGS.merge` to accept a patch: only valid
 * values get through, everything else keeps its current value).
 *
 *   int(32, 72, 48)            a whole number, clamped, default 48
 *   oneOf(['a', 'b'], 'a')     one of these values
 *   group({ ... })             nested settings (patches merge into them)
 *
 * Adding a setting = one line here (plus whatever applies it). Never rename a key: settings.json
 * files out there have it; migrate in system/services/settings instead.
 */
import { isLanguage, type Language } from './i18n';
import { APP_ACCESS, DEFAULT_APP_ACCESS } from './graph';
import { IRIS_TIER_IDS, IRIS_VOICE_MODEL_IDS, validWakePhrase } from './iris';

export interface Spec<T> {
  /** A fresh default value. */
  readonly def: () => T;
  /** `base` with whatever is valid in `patch` applied to it. */
  readonly merge: (base: T, patch: unknown) => T;
}

export type Infer<S> = S extends Spec<infer T> ? T : never;

/** A value replaced as a whole: `check` returns the accepted value or undefined (keep base). */
export function leaf<T>(def: T | (() => T), check: (v: unknown) => T | undefined): Spec<T> {
  const d = typeof def === 'function' ? (def as () => T) : () => structuredClone(def);
  return { def: d, merge: (base, patch) => (patch === undefined ? base : (check(patch) ?? base)) };
}

export const bool = (def: boolean) => leaf<boolean>(def, (v) => (typeof v === 'boolean' ? v : undefined));

export function oneOf<const V extends readonly (string | number)[]>(values: V, def: V[number]): Spec<V[number]> {
  return leaf<V[number]>(def, (v) => ((values as readonly unknown[]).includes(v) ? (v as V[number]) : undefined));
}

/** A whole number in [min, max]; out-of-range values are clamped. */
export function int(min: number, max: number, def: number): Spec<number> {
  return leaf<number>(def, (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : undefined));
}

/** A number in [min, max], rounded to `step`. */
export function num(min: number, max: number, step: number, def: number): Spec<number> {
  return leaf<number>(def, (v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    const r = Math.round(Math.min(max, Math.max(min, v)) / step) * step;
    return Number(r.toFixed(4));
  });
}

export const str = (re: RegExp, def: string) => leaf<string>(def, (v) => (typeof v === 'string' && re.test(v) ? v : undefined));

/** `null`, or a value of `spec`'s kind. */
export function nullable<T>(spec: Spec<T>, def: T | null = null): Spec<T | null> {
  return {
    def: () => (def === null ? null : structuredClone(def)),
    merge: (base, patch) => {
      if (patch === undefined) return base;
      if (patch === null) return null;
      return spec.merge(base ?? spec.def(), patch);
    },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Spec<T> is invariant in T
type Specs = Record<string, Spec<any>>;
type GroupOf<S extends Specs> = { [K in keyof S]: Infer<S[K]> };

export function group<S extends Specs>(specs: S): Spec<GroupOf<S>> {
  const keys = Object.keys(specs) as (keyof S & string)[];
  return {
    def: () => Object.fromEntries(keys.map((k) => [k, specs[k]!.def()])) as GroupOf<S>,
    merge: (base, patch) => {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base;
      const p = patch as Record<string, unknown>;
      const out = { ...base } as Record<string, unknown>;
      for (const k of keys) if (k in p) out[k] = specs[k]!.merge(base[k] as never, p[k]);
      return out as GroupOf<S>;
    },
  };
}

// ---------------------------------------------------------------- values used by several parts

export const ACCENTS = ['blue', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'graphite'] as const;
export type Accent = (typeof ACCENTS)[number];
/** A preset accent, or any colour as #rrggbb (the colour picker). */
export type AccentChoice = Accent | `#${string}`;

export const DOCK_POSITIONS = ['bottom', 'left', 'right'] as const;
export type DockPosition = (typeof DOCK_POSITIONS)[number];

/** Built-in wallpapers (drawn in CSS, see tokens.css). 'matte' is one flat colour (appearance.matte). */
export const BUILTIN_WALLPAPERS = ['default', 'dusk', 'meadow', 'graphite', 'matte'] as const;

/** Patterns drawn over the wallpaper (shared/app/pattern.ts). */
export const PATTERNS = ['none', 'dots', 'grid', 'matrix', 'radial', 'grain'] as const;
export type PatternKind = (typeof PATTERNS)[number];

export const CORNERS = ['sharp', 'soft', 'round'] as const;
export type Corners = (typeof CORNERS)[number];

/** Window buttons of our app headers (and openbox's title bars). */
export const WINDOW_CONTROLS = ['pills', 'minimal', 'dots', 'hairline'] as const;
export type WindowControls = (typeof WINDOW_CONTROLS)[number];

export const HOT_CORNER_ACTIONS = ['none', 'launcher', 'desktop', 'lock', 'controlcentre', 'screenoff'] as const;
export type HotCornerAction = (typeof HOT_CORNER_ACTIONS)[number];

/** Minutes; 0 = never. */
export const SCREEN_OFF_CHOICES = [0, 1, 2, 5, 10, 15, 30, 60] as const;
export const SUSPEND_CHOICES = [0, 5, 15, 30, 60, 120] as const;
/** Seconds after the screen turns off before the password is needed. */
export const LOCK_DELAYS = [0, 5, 60, 300, 900] as const;

const isHex = (v: unknown): v is `#${string}` => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const absPath = (v: unknown): v is string => typeof v === 'string' && v.length < 4096 && v.startsWith('/') && !v.includes('\0');
/** Where LitheOS updates come from until the user changes it (Settings → Updates). */
export const DEFAULT_UPDATE_REMOTE = 'https://github.com/dexterhusker/LitheOS.git';

/** A git address: https://, ssh:// or user@host:path, or an absolute folder. Never an option, a space or shell punctuation. */
export const validRemote = (v: string): boolean =>
  v.length <= 300 && !v.startsWith('-') && !/[\s'"`\\;|&$<>()*?!{}\x00-\x1f]/.test(v) && (/^(https:\/\/|ssh:\/\/)[\w.@:+~%/-]+$/.test(v) || /^[\w.-]+@[\w.-]+:[\w.@+~%/-]+$/.test(v) || (v.startsWith('/') && !v.includes('..')));
const xkbName =(v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_\-()]{0,40}$/.test(v);
/** A font family or theme name as fontconfig / icon themes write them. */
const NAME = /^[\p{L}\p{N} _.,'()+-]{0,80}$/u;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const accent = leaf<AccentChoice>('blue', (v) =>
  (ACCENTS as readonly unknown[]).includes(v) ? (v as Accent) : isHex(v) ? (v.toLowerCase() as `#${string}`) : undefined
);
const color = (def: string) => leaf<string>(def, (v) => (v === 'auto' || isHex(v) ? (v as string).toLowerCase() : undefined));

const wallpaper = leaf<string>('builtin:default', (v) => {
  if (v === 'default') return 'builtin:default'; // M2 name
  if (typeof v === 'string' && v.startsWith('builtin:')) {
    return (BUILTIN_WALLPAPERS as readonly string[]).includes(v.slice(8)) ? v : undefined;
  }
  return absPath(v) ? v : undefined;
});

export interface KeyboardLayout {
  layout: string;
  variant: string;
}

function validLayout(v: unknown): KeyboardLayout | null {
  const k = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const variant = k.variant ?? '';
  return xkbName(k.layout) && k.layout && xkbName(variant) ? { layout: k.layout, variant } : null;
}

const keyboard = leaf<{ layouts: KeyboardLayout[] } | null>(null, (v) => {
  if (v === null) return undefined; // null is handled by `nullable` below
  if (!v || typeof v !== 'object') return undefined;
  const k = v as Record<string, unknown>;
  // M2 stored a single { layout, variant }
  const list = Array.isArray(k.layouts) ? k.layouts.map(validLayout) : [validLayout(k)];
  const layouts = list.filter((l): l is KeyboardLayout => !!l).slice(0, 4);
  return layouts.length ? { layouts } : undefined;
});

/** One screen of a saved arrangement (Settings → Display), in screen pixels. */
export interface OutputLayout {
  /** xrandr output name (HDMI-1). */
  name: string;
  enabled: boolean;
  /** '1920x1080' */
  mode: string;
  /** Hz, as xrandr lists it (59.95); 0 = the mode's preferred rate. */
  rate: number;
  x: number;
  y: number;
  rotation: 0 | 90 | 180 | 270;
  primary: boolean;
  /** Overscan compensation (TVs): 0-10 %. */
  underscan: number;
}

function validOutput(v: unknown): OutputLayout | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof o.name !== 'string' || !/^[\w.-]{1,32}$/.test(o.name)) return null;
  if (typeof o.mode !== 'string' || !/^\d{3,5}x\d{3,5}i?$/.test(o.mode)) return null;
  const n = (x: unknown, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : 0);
  const rotation = [0, 90, 180, 270].includes(o.rotation as number) ? (o.rotation as OutputLayout['rotation']) : 0;
  return {
    name: o.name,
    enabled: o.enabled !== false,
    mode: o.mode,
    rate: Math.round(n(o.rate, 0, 1000) * 100) / 100,
    x: Math.round(n(o.x, 0, 32768)),
    y: Math.round(n(o.y, 0, 32768)),
    rotation,
    primary: o.primary === true,
    underscan: Math.round(n(o.underscan, 0, 10)),
  };
}

/** Arrangements by monitor set (the sorted EDID ids of the connected screens). */
const layouts = leaf<Record<string, OutputLayout[]>>({}, (v) => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, OutputLayout[]> = {};
  for (const [key, list] of Object.entries(v as Record<string, unknown>).slice(0, 16)) {
    if (!/^[\w|:.-]{1,400}$/.test(key) || !Array.isArray(list)) continue;
    const outs = list.map(validOutput).filter((o): o is OutputLayout => !!o).slice(0, 8);
    if (outs.length) out[key] = outs;
  }
  return out;
});

const pinned = leaf<string[]>([], (v) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length < 256))] : undefined
);
const recent = leaf<string[]>([], (v) => (Array.isArray(v) ? v.filter(absPath).slice(0, 8) : undefined));
const language = leaf<Language>('en', (v) => (isLanguage(v) ? v : undefined));
const path = (def: string | null = null) => leaf<string | null>(def, (v) => (v === null ? null : absPath(v) ? v : undefined));
const text = (max: number, def = '') => leaf<string>(def, (v) => (typeof v === 'string' && v.length <= max && !/[\0\n\r]/.test(v) ? v : undefined));

// ---------------------------------------------------------------- the settings

export const SETTINGS = group({
  /** The colours in use. With themeMode 'auto' the system switches it at sunrise and sunset. */
  theme: oneOf(['light', 'dark'], 'light'),
  themeMode: oneOf(['manual', 'auto'], 'manual'),
  accent,
  language,
  /** 'builtin:<name>' or the absolute path of a picture. */
  wallpaper,
  /** The user's own pictures used as wallpaper before, newest first. */
  recentWallpapers: recent,

  appearance: group({
    /** 0 = solid surfaces, 100 = most see-through (only with a compositor). */
    glass: int(0, 100, 60),
    corners: oneOf(CORNERS, 'soft'),
    controls: oneOf(WINDOW_CONTROLS, 'pills'),
    /** Window buttons on the left (like macOS) instead of the right. */
    controlsLeft: bool(false),
    pattern: oneOf(PATTERNS, 'dots'),
    /** 0-100 */
    patternOpacity: int(0, 100, 40),
    patternDensity: oneOf(['fine', 'normal', 'coarse'], 'normal'),
    /** 'auto' (follows the theme) or #rrggbb. */
    patternTint: color('auto'),
    /** The 'builtin:matte' wallpaper's colour ('auto' = a calm grey for the theme). */
    matte: color('auto'),
    wallpaperFit: oneOf(['fill', 'fit', 'stretch', 'center', 'tile'], 'fill'),
    /** Take the accent from the picture used as wallpaper. */
    matchAccent: bool(false),
    slideshow: group({
      enabled: bool(false),
      folder: path(),
      /** Minutes. */
      interval: oneOf([5, 15, 60, 1440], 60),
      shuffle: bool(true),
    }),
    /** Interface font family ('' = Inter). */
    font: str(NAME, ''),
    /** Terminal and code font ('' = the default monospace). */
    monoFont: str(NAME, ''),
    /** Text size: multiplies the UI scale for our windows. */
    fontScale: oneOf([0.9, 1, 1.15, 1.3], 1),
    hinting: oneOf(['none', 'slight', 'medium', 'full'], 'slight'),
    antialias: oneOf(['grayscale', 'subpixel', 'none'], 'grayscale'),
    /** '' = the system's default. */
    cursorTheme: str(NAME, ''),
    cursorSize: oneOf([24, 32, 48, 64], 24),
    iconTheme: str(NAME, ''),
  }),

  dock: group({
    /** App ids kept in the dock, in order. */
    pinned,
    /** Icon size in pixels (at rest). */
    iconSize: int(32, 72, 48),
    position: oneOf(DOCK_POSITIONS, 'bottom'),
    autoHide: bool(false),
    /** Hide only while a window would cover the dock. */
    smartHide: bool(false),
    magnify: bool(true),
    magnifyStrength: oneOf(['low', 'medium', 'high'], 'medium'),
    showIndicators: bool(true),
    previews: bool(true),
    bounce: bool(true),
  }),

  desktop: group({
    showIcons: bool(true),
    showHome: bool(false),
    showTrash: bool(false),
    showDrives: bool(true),
    iconSize: oneOf(['small', 'medium', 'large'], 'medium'),
    /** 'grid': kept in order on a grid; 'free': each icon stays exactly where it is dropped. */
    arrange: oneOf(['grid', 'free'], 'grid'),
  }),

  topbar: group({
    seconds: bool(false),
    weekday: bool(true),
    date: bool(true),
    batteryPercent: bool(true),
    netSpeed: bool(false),
    monitor: bool(false),
    keyboard: bool(true),
    volume: bool(true),
    bluetooth: bool(true),
    style: oneOf(['full', 'island'], 'full'),
  }),

  launcher: group({
    layout: oneOf(['grid', 'list'], 'grid'),
    grouping: oneOf(['flat', 'categories'], 'flat'),
    columns: oneOf([5, 6, 7], 7),
    /** A lone tap of Super opens the launcher (xcape). */
    superKey: bool(true),
  }),

  windows: group({
    /** Where new windows of our apps open. */
    placement: oneOf(['center', 'cascade', 'smart'], 'center'),
    /** Closing the last window of one of our apps: quit it, or keep it ready in the background. */
    closeLast: oneOf(['quit', 'background'], 'quit'),
  }),

  lockscreen: group({
    background: oneOf(['wallpaper', 'picture'], 'wallpaper'),
    picture: path(),
    clock: oneOf(['large', 'corner', 'hidden'], 'large'),
    showUser: bool(true),
    media: bool(true),
    /** Seconds after the screen turns off before the password is needed. */
    delay: oneOf(LOCK_DELAYS, 0),
    onSuspend: bool(true),
    /** Installed systems: start without asking for the password. */
    skipAtStart: bool(false),
  }),

  /** Applied with setxkbmap; the first layout is the default. Null keeps the system's layout. */
  keyboard: nullable(keyboard),

  display: group({
    /** UI scale for our windows and Xft.dpi (1-2.5). */
    scale: num(1, 2.5, 0.05, 1),
    /** M3: the chosen resolution of the single screen ('1920x1080'); layouts replace it. */
    mode: nullable(str(/^\d{3,5}x\d{3,5}$/, '1920x1080')),
    layouts,
    /** Variable refresh rate (FreeSync / Adaptive-Sync), written to xorg.conf.d. */
    vrr: bool(false),
    nightLight: group({
      enabled: bool(false),
      /** Kelvin while active. */
      temperature: int(1700, 6500, 4000),
      schedule: oneOf(['always', 'sunset', 'custom'], 'sunset'),
      from: str(TIME, '22:00'),
      to: str(TIME, '07:00'),
    }),
    autoBrightness: bool(false),
  }),

  sound: group({
    /** Allow the volume above 100 % (up to 150 %). */
    boost: bool(false),
    /** A click when the volume changes. */
    feedback: bool(true),
    /** Alert sounds (notifications, warnings). */
    alerts: bool(true),
    noiseSuppression: bool(false),
  }),

  power: group({
    /** Turn the screen off after these minutes without input (0 = never), plugged in / on battery. */
    screenOffMinutes: oneOf(SCREEN_OFF_CHOICES, 10),
    screenOffBatteryMinutes: oneOf(SCREEN_OFF_CHOICES, 5),
    suspendMinutes: oneOf(SUSPEND_CHOICES, 0),
    suspendBatteryMinutes: oneOf(SUSPEND_CHOICES, 15),
    dim: bool(true),
    lid: oneOf(['suspend', 'lock', 'blank', 'hibernate', 'ignore'], 'suspend'),
    powerButton: oneOf(['ask', 'suspend', 'hibernate', 'shutdown', 'blank'], 'ask'),
    /** Switch to Power Saver when the battery drops below 20 %. */
    autoSaver: bool(true),
  }),

  graphics: group({
    /** Chromium drawing LitheOS with the GPU (applies when LitheOS restarts). */
    acceleration: oneOf(['auto', 'on', 'off'], 'auto'),
    /** What picom draws the desktop effects with (live); 'off' = no compositor (restart). */
    compositor: oneOf(['auto', 'glx', 'xrender', 'off'], 'auto'),
    vsync: bool(true),
  }),

  input: group({
    mouse: group({
      /** libinput acceleration speed, -1..1. */
      speed: num(-1, 1, 0.05, 0),
      /** Flat (raw) acceleration instead of adaptive. */
      flat: bool(false),
      natural: bool(false),
      /** Scroll distance multiplier. */
      scroll: num(0.25, 3, 0.25, 1),
      leftHanded: bool(false),
      /** Milliseconds. */
      doubleClick: int(200, 900, 400),
    }),
    touchpad: group({
      speed: num(-1, 1, 0.05, 0),
      tap: bool(true),
      /** Two-finger click = right click (else the bottom-right corner). */
      twoFingerClick: bool(true),
      natural: bool(true),
      disableWhileTyping: bool(true),
    }),
    keyboard: group({
      /** Milliseconds before a held key repeats. */
      repeatDelay: int(150, 1000, 500),
      /** Repeats per second. */
      repeatRate: int(5, 60, 30),
      caps: oneOf(['caps', 'esc', 'ctrl', 'off'], 'caps'),
      swapCtrlSuper: bool(false),
      numlock: bool(false),
      /** How to switch between several layouts. */
      switchKeys: oneOf(['alt_shift', 'win_space', 'ctrl_shift', 'caps'], 'alt_shift'),
    }),
  }),

  multitasking: group({
    /** Push a window against the top bar to fill the screen. */
    fillOnTop: bool(true),
    /** Drop a window on the left/right edge (halves) or a corner (quarters). */
    edgeTiling: bool(true),
    snapPreview: bool(true),
    corners: group({
      topLeft: oneOf(HOT_CORNER_ACTIONS, 'none'),
      topRight: oneOf(HOT_CORNER_ACTIONS, 'none'),
      bottomLeft: oneOf(HOT_CORNER_ACTIONS, 'none'),
      bottomRight: oneOf(HOT_CORNER_ACTIONS, 'none'),
    }),
    switcher: oneOf(['thumbnails', 'icons'], 'thumbnails'),
    switcherScope: oneOf(['all', 'current'], 'all'),
  }),

  gaming: group({
    /** Detect full-screen games and apply the rest of this group while one runs. */
    auto: bool(true),
    boost: bool(true),
    boostPrimaryOnly: bool(true),
    unredirect: bool(true),
    dnd: bool(true),
    pauseUpdates: bool(true),
    mangohud: oneOf(['off', 'fps', 'compact', 'full'], 'off'),
    mangohudPosition: oneOf(['top-left', 'top-right', 'bottom-left', 'bottom-right'], 'top-left'),
  }),

  accessibility: group({
    highContrast: bool(false),
    reduceTransparency: bool(false),
    reduceMotion: bool(false),
    largeText: bool(false),
    monoAudio: bool(false),
    visualAlerts: bool(false),
    stickyKeys: bool(false),
    slowKeys: bool(false),
    /** Milliseconds a key must be held (slow keys). */
    slowKeysDelay: int(100, 1000, 300),
    bounceKeys: bool(false),
    /** Milliseconds during which a repeated press is ignored (bounce keys). */
    bounceKeysDelay: int(100, 1000, 300),
  }),

  time: group({
    clock24: bool(true),
    dateFormat: oneOf(['dmy', 'mdy', 'ymd'], 'dmy'),
    weekStart: oneOf(['monday', 'sunday'], 'monday'),
    temperature: oneOf(['c', 'f'], 'c'),
    units: oneOf(['metric', 'imperial'], 'metric'),
  }),

  network: group({
    proxy: group({
      mode: oneOf(['off', 'auto', 'manual'], 'off'),
      pac: text(512),
      /** host:port */
      http: text(256),
      https: text(256),
      socks: text(256),
      ignore: text(512, 'localhost,127.0.0.1,::1'),
    }),
  }),

  storage: group({
    /** Mount USB sticks and SD cards as soon as they are plugged in. */
    automount: bool(true),
  }),

  notifications: group({
    /** Do not disturb: no toasts (they still go to the list). */
    dnd: bool(false),
  }),

  /** Settings → Maintenance → Updates → LitheOS software: the source checkout updates are built from. */
  litheUpdate: group({
    /** The checkout's folder; '' = ~/LitheOS. */
    repo: leaf<string>('', (v) => (v === '' || absPath(v) ? (v as string) : undefined)),
    /** Where `git pull` gets it: https, ssh or a folder; '' = whatever the checkout already has. */
    remote: leaf<string>(DEFAULT_UPDATE_REMOTE,(v) => (typeof v === 'string' && (v === '' || validRemote(v)) ? v.trim() : undefined)),
  }),

  /** Iris AI (Settings → Iris AI). The security level caps all of it. */
  iris: group({
    /** Iris Pulse: commands without a model. */
    pulse: bool(true),
    /** The local model runtime and its endpoint. */
    llm: bool(false),
    /** The chosen tier; '' = Iris Pulse only; 'auto' = Iris Auto picks a downloaded tier for each message. */
    model: oneOf(['', 'auto', ...IRIS_TIER_IDS], ''),
    /** Context window preset; 'cpu' keeps models off the graphics card. */
    context: oneOf(['default', 'long16', 'long32', 'cpu'], 'default'),
    /** Where models run: 'auto' = the graphics card when one is found, else the processor. The CPU / GPU switch in IrisAI sets 'cpu' or 'gpu'. */
    compute: oneOf(['auto', 'gpu', 'cpu'], 'auto'),
    /** Unload a model nobody has used for ten minutes. */
    idleUnload: bool(true),
    /** Free the graphics card while a game runs. */
    gamingHandoff: bool(true),
    /**
     * Per app: what Iris may do with its records (Notes, Tasks...) and the Store. It can only
     * narrow what the security level (or the user's own permissions) allow, never widen them.
     */
    apps: group({
      notes: oneOf(APP_ACCESS, DEFAULT_APP_ACCESS.notes),
      tasks: oneOf(APP_ACCESS, DEFAULT_APP_ACCESS.tasks),
      monitor: oneOf(APP_ACCESS, DEFAULT_APP_ACCESS.monitor),
      preview: oneOf(APP_ACCESS, DEFAULT_APP_ACCESS.preview),
      store: oneOf(APP_ACCESS, DEFAULT_APP_ACCESS.store),
    }),
    perms: group({
      settings: bool(true),
      readFiles: bool(false),
      writeFiles: bool(false),
      terminal: bool(false),
    }),
    voice: group({
      /** Hands-free: keep the microphone open for the wake phrase. Off unless chosen. */
      wake: bool(false),
      /** The wake phrase; '' = the one of the interface's language. */
      phrase: leaf<string>('', (v) => (v === '' ? '' : validWakePhrase(v) ? v.trim() : undefined)),
      /** Read replies to spoken commands aloud. */
      replies: bool(false),
      /** The speech model to use; '' = the best one downloaded. */
      model: oneOf(['', ...IRIS_VOICE_MODEL_IDS], ''),
    }),
  }),
});

export type Settings = Infer<typeof SETTINGS>;
export type AppearanceSettings = Settings['appearance'];
export type DockSettings = Settings['dock'];
export type GraphicsSettings = Settings['graphics'];

type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** What windows send: any part of the settings; groups merge, other values are replaced. */
export type SettingsPatch = DeepPartial<Settings>;

export const settingsDefaults = (): Settings => SETTINGS.def();
