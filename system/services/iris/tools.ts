import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { intentClass, type AppAccessMap, type GraphApp, type IntentRequest, type IntentResult } from '../../../shared/graph';
import { isProtectedPackage, validPackageName, isPackageSource, type PackageSource } from '../../../shared/store';
import { validIntent } from '../graph/intents';
import {
  IRIS_ACCENT_NAMES,
  IRIS_DESKTOP_SETTINGS,
  IRIS_MEDIA,
  IRIS_POWER_PROFILES,
  IRIS_TEXT_SCALES,
  KEYBOARD_VALUE,
  type IrisDesktopSetting,
  IRIS_METRICS,
  IRIS_SERVICES,
  IRIS_SWITCHES,
  type IrisAuditEntry,
  type IrisCapability,
  type IrisCategory,
  type IrisDenyReason,
  type IrisEngine,
  type IrisMediaCommand,
  type IrisMetric,
  type IrisPolicy,
  type IrisService,
  type IrisSource,
  type IrisSwitch,
  type IrisToolCall,
  type IrisToolResult,
} from '../../../shared/iris';
import { translate, type Language, type TranslationKey } from '../../../shared/i18n';
import type { AdminResult } from '../../../shared/ipc';
import { listFolder, locateExisting, resolveTarget, type Resolved } from './files';
import { confinement, evaluate } from './policy';
import { convert, evaluateExpression, unitSymbol } from './pulse/math';

/**
 * Carrying out a tool, for Iris Pulse and for a model alike. One way through, always:
 * check the call → the security level's policy and the user's switches → ask, when needed →
 * check again → do it → write it down.
 */

export type Telemetry =
  | { kind: 'celsius'; value: number }
  | { kind: 'bytes'; free: number; total: number }
  | { kind: 'battery'; percent: number; charging: boolean };

/** What the tools need from the system (system/services/iris/host.ts; tests bring their own). */
export interface ToolHost {
  /** Null: this computer doesn't have it. */
  switchState(target: IrisSwitch): boolean | null;
  setSwitch(target: IrisSwitch, on: boolean): Promise<boolean>;
  /** Night light only shows during its schedule. */
  nightLightScheduled(): boolean;
  /** 0-1 (volume may be above), or null when it can't be set. */
  getLevel(kind: 'volume' | 'brightness'): number | null;
  /** The value actually set. */
  setLevel(kind: 'volume' | 'brightness', value: number): number;
  media(command: IrisMediaCommand): Promise<'done' | 'nothing' | 'failed'>;
  appName(appId: string): string | null;
  launchApp(appId: string): Promise<boolean>;
  openSettings(page: string, anchor?: string): Promise<boolean>;
  securityLevel(): number | null;
  telemetry(metric: IrisMetric): Promise<Telemetry | null>;
  notify(title: string, body: string): void;
  trash(file: string): boolean;
  /** Home folders that must stay (Desktop, Documents...). */
  isProtected(file: string): boolean;
  shell(command: string): Promise<{ code: number | null; output: string }>;
  restartService(service: IrisService): Promise<AdminResult>;
  /** Accent colour, keyboard layout, text size, power profile: through the service that owns each. False: it didn't take. */
  setDesktop(setting: IrisDesktopSetting, value: string): Promise<boolean>;
  /** The desktop settings as they are now (theme, accent, keyboard, text_scale, power_profile, night_light, do_not_disturb, volume, brightness): name → value. */
  snapshot(): Record<string, string>;
}

export interface ConfirmRequest {
  title: string;
  message: string;
}

export type ConfirmAnswer = 'once' | 'session' | 'deny';

export interface RunOptions {
  /** Who answers if a question is needed (an approval card); default: the dialog. */
  confirm?: (req: ConfirmRequest) => Promise<ConfirmAnswer>;
  /** Ask even where the policy wouldn't (a model's own ideas). Asking more is always allowed. */
  forceAsk?: boolean;
  /** Noted in the activity log. */
  source?: IrisSource;
}

/** What running a call would meet right now (nothing is done or written down). */
export type Assessment =
  | { ok: false; reason: IrisDenyReason; reply: string }
  /** ask: the policy wants a yes; granted: one was already given for the session. */
  | { ok: true; ask: boolean; granted: boolean; file: string | null };

/** What the Store offers Iris (system/services/store; tests bring their own). */
export interface StoreBridge {
  /** Matching apps as readable lines. */
  search(query: string): Promise<string>;
  /** What an install or removal would touch, for the approval question; null: unknown package. */
  info(packageName: string, source: PackageSource): { name: string; source: string; sizeBytes?: number; installed: boolean } | null;
  install(packageName: string, source: PackageSource): Promise<{ ok: boolean; message: string }>;
  remove(packageName: string, source: PackageSource, purgeData: boolean): Promise<{ ok: boolean; message: string }>;
}

/** Everything about the apps' side of Iris (the Personal Graph, the Store, what is on screen). */
export interface AppsBridge {
  /** The apps that are installed, and the user's Allow / Ask / Block for each. */
  state(): { access: AppAccessMap; active: GraphApp[] };
  intent(req: IntentRequest): Promise<IntentResult>;
  /** The window the user was working in. `app`: its graph namespace, if it has one. */
  screen(): { app: GraphApp | null; text: string };
  store: StoreBridge;
}

/** Tools that only read and compute: they may run to show a result as it is typed. */
const READ_ONLY = new Set<IrisToolCall['tool']>(['math', 'convert', 'telemetry', 'security.status', 'desktop.get']);

export interface ToolContext {
  host: ToolHost;
  home: string;
  lang: () => Language;
  policy: () => IrisPolicy;
  perms: () => Record<IrisCapability, boolean>;
  /** Nobody can be asked (the screen is locked): what needs a yes is refused. */
  locked: () => boolean;
  confirm: (req: ConfirmRequest) => Promise<'once' | 'session' | 'deny'>;
  audit: (entry: Omit<IrisAuditEntry, 'time'>) => void;
  /** Absent (tests, Windows without the apps): the app tools say no app is available. */
  apps?: AppsBridge;
}

const MAX_TEXT = 256 * 1024;
const MAX_COMMAND = 2000;

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !v.includes('\0');
const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const one = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

/** A call as it came over IPC (or from a model), or null if anything about it is off. */
export function validCall(raw: unknown): IrisToolCall | null {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  switch (c.tool) {
    case 'switch':
      return one(IRIS_SWITCHES, c.target) && (typeof c.value === 'boolean' || c.value === 'toggle') ? { tool: 'switch', target: c.target, value: c.value } : null;
    case 'volume':
    case 'brightness':
      return num(c.percent, -150, 150) && typeof c.relative === 'boolean' ? { tool: c.tool, percent: c.percent, relative: c.relative } : null;
    case 'media':
      return one(IRIS_MEDIA, c.command) ? { tool: 'media', command: c.command } : null;
    case 'app.launch':
      return str(c.appId, 512) ? { tool: 'app.launch', appId: c.appId } : null;
    case 'settings.open':
      return str(c.page, 30) && /^[a-z-]+$/.test(c.page) && (c.anchor === undefined || (str(c.anchor, 40) && /^[a-z0-9-]+$/.test(c.anchor)))
        ? { tool: 'settings.open', page: c.page, ...(c.anchor ? { anchor: c.anchor as string } : {}), ...(str(c.name, 80) ? { name: c.name } : {}) }
        : null;
    case 'security.status':
    case 'timer.cancel':
    case 'desktop.get':
      return { tool: c.tool };
    case 'telemetry':
      return one(IRIS_METRICS, c.metric) ? { tool: 'telemetry', metric: c.metric } : null;
    case 'math':
      return str(c.expression, 200) ? { tool: 'math', expression: c.expression } : null;
    case 'convert':
      return num(c.value, -1e15, 1e15) && str(c.from, 30) && str(c.to, 30) ? { tool: 'convert', value: c.value, from: c.from, to: c.to } : null;
    case 'timer.set':
      return num(c.seconds, 1, 24 * 3600)
        ? { tool: 'timer.set', seconds: Math.round(c.seconds), ...(str(c.alarm, 5) && /^\d\d:\d\d$/.test(c.alarm) ? { alarm: c.alarm } : {}) }
        : null;
    case 'file.read':
    case 'file.delete':
    case 'file.list':
      return str(c.path, 4096) ? { tool: c.tool, path: c.path } : null;
    case 'file.move':
      return str(c.from, 4096) && str(c.to, 4096) ? { tool: 'file.move', from: c.from, to: c.to } : null;
    case 'app.intent': {
      const req = validIntent(c);
      return req ? { tool: 'app.intent', ...req } : null;
    }
    case 'screen.context':
      return { tool: 'screen.context' };
    case 'store.search':
      return str(c.query, 200) ? { tool: 'store.search', query: c.query } : null;
    case 'store.install':
    case 'store.remove': {
      if (!isPackageSource(c.source) || !str(c.packageName, 200) || !validPackageName(c.packageName, c.source)) return null;
      const name = str(c.name, 100) ? { name: c.name } : {};
      return c.tool === 'store.install'
        ? { tool: 'store.install', packageName: c.packageName, source: c.source, ...name }
        : { tool: 'store.remove', packageName: c.packageName, source: c.source, purgeData: c.purgeData === true, ...name };
    }
    case 'file.write':
      return str(c.path, 4096) && typeof c.content === 'string' && c.content.length <= MAX_TEXT ? { tool: 'file.write', path: c.path, content: c.content } : null;
    case 'shell.exec':
      // one visible line or more, but no control characters that could hide part of it in the dialog
      return str(c.command, MAX_COMMAND) && !/[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(c.command) ? { tool: 'shell.exec', command: c.command } : null;
    case 'service.restart':
      return one(IRIS_SERVICES, c.service) ? { tool: 'service.restart', service: c.service } : null;
    case 'desktop.set': {
      if (!one(IRIS_DESKTOP_SETTINGS, c.setting) || typeof c.value !== 'string') return null;
      const allowed =
        c.setting === 'accent' ? one(IRIS_ACCENT_NAMES, c.value)
        : c.setting === 'text_scale' ? one(IRIS_TEXT_SCALES, c.value)
        : c.setting === 'power_profile' ? one(IRIS_POWER_PROFILES, c.value)
        : KEYBOARD_VALUE.test(c.value);
      return allowed ? { tool: 'desktop.set', setting: c.setting, value: c.value } : null;
    }
    default:
      return null;
  }
}

export function categoryOf(c: IrisToolCall): IrisCategory {
  switch (c.tool) {
    case 'switch':
      // radios change what the computer is connected to; the rest is how it looks and sounds
      return c.target === 'wifi' || c.target === 'bluetooth' ? 'system_setting' : c.target === 'mute' ? 'volume' : 'ui_toggle';
    case 'volume':
    case 'brightness':
    case 'media':
      return c.tool;
    case 'app.launch':
    case 'settings.open':
      return 'app_launch';
    case 'file.read':
    case 'file.list':
      return 'file_read';
    case 'file.write':
      return 'file_write';
    case 'file.delete':
    case 'file.move':
      // a move takes a file from where it was, like deleting it: at Standard (2) the policy table lets Iris
      // delete (with a question) but not write, and moving and renaming have to work there
      return 'file_delete';
    case 'app.intent': {
      const cls = intentClass(c.verb);
      return cls === 'read' ? 'app_read' : cls === 'write' ? 'app_write' : 'app_launch';
    }
    case 'screen.context':
    case 'store.search':
      return 'app_read';
    case 'store.install':
    case 'store.remove':
      return 'app_install';
    case 'shell.exec':
      return 'shell_exec';
    case 'service.restart':
      return 'system_setting';
    case 'desktop.set':
      // looks (colour, text size) are interface switches; the keyboard and power change how the computer behaves
      return c.setting === 'accent' || c.setting === 'text_scale' ? 'ui_toggle' : 'system_setting';
    default:
      return 'info';
  }
}

/** What the log says it acted on. Never what a file holds or a sum's result. */
export function targetOf(c: IrisToolCall): string {
  switch (c.tool) {
    case 'switch':
      return `${c.target}=${c.value}`;
    case 'volume':
    case 'brightness':
      return `${c.tool} ${c.relative && c.percent > 0 ? '+' : ''}${c.percent}%`;
    case 'media':
      return c.command;
    case 'app.launch':
      return c.appId;
    case 'settings.open':
      return `settings ${c.page}${c.anchor ? `#${c.anchor}` : ''}`;
    case 'telemetry':
      return c.metric;
    case 'timer.set':
      return c.alarm ? `alarm ${c.alarm}` : `${c.seconds} s`;
    case 'file.read':
    case 'file.write':
    case 'file.delete':
    case 'file.list':
      return c.path;
    case 'file.move':
      return `${c.from} → ${c.to}`;
    case 'app.intent':
      return `${c.app}.${c.verb}${c.target ? ` ${c.target.slice(0, 80)}` : ''}`;
    case 'store.search':
      return c.query;
    case 'store.install':
    case 'store.remove':
      return `${c.source}:${c.packageName}${c.tool === 'store.remove' && c.purgeData ? ' (purge)' : ''}`;
    case 'shell.exec':
      return c.command;
    case 'service.restart':
      return c.service;
    case 'desktop.set':
      return `${c.setting}=${c.value}`;
    default:
      return '';
  }
}

/** A yes "for the session" covers exactly this again: the same tool; for files and commands, the same one. */
function grantKey(c: IrisToolCall): string {
  switch (c.tool) {
    case 'switch':
      return `switch:${c.target}`;
    case 'app.launch':
      return `app:${c.appId}`;
    case 'settings.open':
      return `settings:${c.page}`;
    case 'file.read':
    case 'file.write':
    case 'file.delete':
    case 'file.list':
      return `${c.tool}:${c.path}`;
    case 'file.move':
      return `file.move:${c.from}>${c.to}`;
    case 'app.intent':
      return `intent:${c.app}.${c.verb}`;
    case 'store.install':
    case 'store.remove':
      return `${c.tool}:${c.source}:${c.packageName}`;
    case 'shell.exec':
      return `shell:${c.command}`;
    case 'service.restart':
      return `service:${c.service}`;
    case 'desktop.set':
      return `desktop:${c.setting}`;
    default:
      return c.tool;
  }
}

type Outcome = { ok: boolean; reply: string; output?: string; cancelled?: boolean };

/** The rules as one string. The level's number is no part of the user's own rules. */
export const policyKey = (p: IrisPolicy): string => JSON.stringify(p.origin === 'custom-policy' ? { ...p, securityLevel: null } : p);

export class ToolRunner {
  private grants = new Set<string>();
  private grantsFor = '';
  private timers = new Set<NodeJS.Timeout>();
  /** One question on screen at a time. */
  private asking: Promise<unknown> = Promise.resolve();

  constructor(private ctx: ToolContext) {}

  private t = (key: string, vars?: Record<string, string | number>) => translate(this.ctx.lang(), key as TranslationKey, vars);
  private number = (n: number, digits = 4) => new Intl.NumberFormat(this.ctx.lang(), { maximumFractionDigits: digits }).format(n);

  /** Timers and "for the session" answers end with the level that allowed them. */
  reset(): void {
    this.grants.clear();
  }

  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private denial(reason: IrisDenyReason, detail?: string[]): IrisToolResult {
    const level = this.ctx.policy().securityLevel;
    // not finding a file, or two files that fit, is no refusal: the model (or the user) can try again with the right name
    const failed = reason === 'missing' || reason === 'ambiguous' || reason === 'exists';
    const list = detail?.length ? `\n${this.t('iris.deny.candidates')}\n${detail.map((n) => `- ${n}`).join('\n')}` : '';
    return {
      status: reason === 'disabled' ? 'disabled' : failed ? 'failed' : 'denied',
      reason,
      reply: this.t(`iris.deny.${reason}`, { level, app: detail?.[0] ?? '' }) + (failed ? list : ''),
    };
  }

  /** The file a path names; a name that isn't there is looked for with the usual extensions or in other letter case. */
  private locate(given: string, level: number, needExisting: boolean, call: IrisToolCall): { ok: true; file: Extract<Resolved, { ok: true }>; via: string } | { ok: false; reason: IrisDenyReason; detail?: string[] } {
    const r = resolveTarget(given, this.ctx.home, level);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.exists || !needExisting) return { ok: true, file: r, via: 'exact' };
    // a tool the policy denies learns nothing about the folder: no list of similar names
    const early = evaluate(categoryOf(call), this.ctx.policy(), this.ctx.perms());
    if (early.decision === 'deny') return { ok: false, reason: early.reason };
    const found = locateExisting(r.path);
    if (!found.ok) return { ok: false, reason: found.reason, detail: found.candidates };
    // the file found is held to the same rules (it is in the same folder, but check, never assume)
    const again = resolveTarget(found.path, this.ctx.home, level);
    if (!again.ok) return { ok: false, reason: again.reason };
    return { ok: true, file: again, via: found.via, ...(found.extension ? { ext: found.extension } : {}) } as { ok: true; file: Extract<Resolved, { ok: true }>; via: string };
  }

  /** The app tools: the app must be installed, the level must allow it, and the app's own switch has the last word. */
  private appCheck(call: IrisToolCall): { ok: false; reason: IrisDenyReason; detail?: string[] } | { ok: true; ask: boolean } {
    const policy = this.ctx.policy();
    const bridge = this.ctx.apps;
    const state = bridge?.state();
    let app: GraphApp | null = null;
    if (call.tool === 'app.intent') app = call.app;
    else if (call.tool === 'store.search' || call.tool === 'store.install' || call.tool === 'store.remove') app = 'store';
    else if (call.tool === 'screen.context') app = bridge?.screen().app ?? null;
    if (!bridge || !state) return { ok: false, reason: 'noapp', detail: [app ?? ''] };
    if (app && !state.active.includes(app)) return { ok: false, reason: 'noapp', detail: [app] };
    // the app's records are not the older Settings switches' business: its own row replaces them
    const d = evaluate(categoryOf(call), policy, { settings: true, readFiles: true, writeFiles: true, terminal: true });
    if (d.decision === 'deny') return { ok: false, reason: d.reason };
    let ask = d.decision === 'confirm';
    const access = app ? state.access[app] : 'allow';
    if (access === 'block') return { ok: false, reason: 'app', detail: [app!] };
    if (access === 'ask' && !(call.tool === 'app.intent' && intentClass(call.verb) === 'open')) ask = true;
    if (call.tool === 'store.install' || call.tool === 'store.remove') {
      if (call.tool === 'store.remove' && isProtectedPackage(call.packageName)) return { ok: false, reason: 'protected' };
      // with their own rules, installing software also needs "system settings" not to be blocked
      if (policy.origin === 'custom-policy') {
        const sys = evaluate('system_setting', policy, { settings: true, readFiles: true, writeFiles: true, terminal: true });
        if (sys.decision === 'deny') return { ok: false, reason: sys.reason };
        ask ||= sys.decision === 'confirm';
      }
    }
    return { ok: true, ask };
  }

  private check(call: IrisToolCall): { ok: false; reason: IrisDenyReason; detail?: string[] } | { ok: true; ask: boolean; file: Extract<Resolved, { ok: true }> | null; dest: string | null; via: string } {
    const policy = this.ctx.policy();
    let file: Extract<Resolved, { ok: true }> | null = null;
    let dest: string | null = null;
    let via = 'exact';
    if (call.tool === 'app.intent' || call.tool === 'screen.context' || call.tool === 'store.search' || call.tool === 'store.install' || call.tool === 'store.remove') {
      const a = this.appCheck(call);
      return a.ok ? { ok: true, ask: a.ask, file: null, dest: null, via } : a;
    }
    if (call.tool === 'file.read' || call.tool === 'file.write' || call.tool === 'file.delete' || call.tool === 'file.list' || call.tool === 'file.move') {
      const given = call.tool === 'file.move' ? call.from : call.path;
      // anything but creating a file: it must exist, so a near miss is looked for
      const r = this.locate(given, confinement(policy), call.tool !== 'file.write', call);
      if (!r.ok) return { ok: false, reason: policy.enabled ? r.reason : 'disabled', ...(r.detail ? { detail: r.detail } : {}) };
      if ((call.tool === 'file.delete' || call.tool === 'file.move') && this.ctx.host.isProtected(r.file.path)) return { ok: false, reason: 'protected' };
      file = r.file;
      via = r.via;
      if (call.tool === 'file.move') {
        const d = this.moveTarget(call.to, r.file.path, confinement(policy));
        if (!d.ok) return d;
        dest = d.path;
      }
    }
    const destructive = (call.tool === 'file.write' && !!file && (file.exists || file.sensitive)) || call.tool === 'file.move';
    const d = evaluate(categoryOf(call), policy, this.ctx.perms(), destructive);
    if (d.decision === 'deny') return { ok: false, reason: d.reason };
    let ask = d.decision === 'confirm';
    // with the user's own rules, writing a file that runs by itself later is running a
    // command: "write: Allow" mustn't get round "commands: Block" or "Ask"
    if (policy.origin === 'custom-policy' && call.tool === 'file.write' && file?.sensitive) {
      const shell = evaluate('shell_exec', policy, this.ctx.perms());
      if (shell.decision === 'deny') return { ok: false, reason: shell.reason };
      ask ||= shell.decision === 'confirm';
    }
    return { ok: true, ask, file, dest, via };
  }

  /**
   * Where a move goes: into the folder when `to` is one (or ends in a slash), else that name.
   * A name without an extension keeps the one the file has. Never over an existing file.
   */
  private moveTarget(to: string, from: string, level: number): { ok: true; path: string } | { ok: false; reason: IrisDenyReason; detail?: string[] } {
    const asFolder = to.endsWith('/');
    let r = resolveTarget(to, this.ctx.home, level);
    if (!r.ok) return { ok: false, reason: r.reason };
    let target = r.path;
    if (asFolder || (r.exists && statSync(r.path).isDirectory())) target = path.join(r.path, path.basename(from));
    else if (!path.extname(target) && path.extname(from)) target += path.extname(from);
    r = resolveTarget(target, this.ctx.home, level);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.exists) return { ok: false, reason: 'exists', detail: [path.basename(r.path)] };
    if (!existsSync(path.dirname(r.path))) return { ok: false, reason: 'missing', detail: [] };
    if (r.sensitive && this.ctx.policy().securityLevel > 0) return { ok: false, reason: 'protected' };
    return { ok: true, path: r.path };
  }

  /** One sentence saying what the call does ("Turn off Bluetooth"). */
  summary(call: IrisToolCall): string {
    switch (call.tool) {
      case 'switch':
        return this.t(call.value === 'toggle' ? 'iris.ask.toggle' : call.value ? 'iris.ask.on' : 'iris.ask.off', { what: this.t(`iris.thing.${call.target}`) });
      case 'volume':
      case 'brightness':
        return this.t(call.relative ? (call.percent < 0 ? 'iris.do.lower' : 'iris.do.raise') : 'iris.do.set', { what: this.t(`iris.thing.${call.tool}`), value: Math.abs(Math.round(call.percent)) });
      case 'media':
        return this.t(`iris.do.media.${call.command}`);
      case 'app.launch':
        return this.t('iris.do.open', { name: call.name ?? this.ctx.host.appName(call.appId) ?? call.appId });
      case 'settings.open':
        return this.t('iris.do.settings', { name: call.name ?? call.page });
      case 'security.status':
        return this.t('iris.do.security');
      case 'telemetry':
        return this.t(`iris.metric.${call.metric}`);
      case 'math':
        return call.expression;
      case 'convert':
        return `${this.number(call.value)} ${unitSymbol(call.from) ?? call.from} → ${unitSymbol(call.to) ?? call.to}`;
      case 'timer.set':
        return call.alarm ? this.t('iris.do.alarm', { time: call.alarm }) : this.t('iris.do.timer', { length: this.duration(call.seconds) });
      case 'timer.cancel':
        return this.t('iris.do.timerCancel');
      case 'file.read':
        return this.t('iris.ask.read');
      case 'file.write':
        return this.t('iris.ask.write');
      case 'file.delete':
        return this.t('iris.ask.delete');
      case 'file.list':
        return this.t('iris.ask.list');
      case 'file.move':
        return this.t('iris.ask.move');
      case 'app.intent':
        return this.t(`iris.do.intent.${call.verb}`, { app: this.t(`iris.app.${call.app}`), what: call.target ?? '' });
      case 'screen.context':
        return this.t('iris.do.screen');
      case 'store.search':
        return this.t('iris.do.storeSearch', { query: call.query });
      case 'store.install':
      case 'store.remove': {
        const info = this.ctx.apps?.store.info(call.packageName, call.source);
        const name = info?.name ?? call.name ?? call.packageName;
        const size = info?.sizeBytes ? ` · ${this.number(info.sizeBytes / 1024 ** 2, 1)} MB` : '';
        const source = this.t(`store.source.${call.source}`);
        if (call.tool === 'store.install') return this.t('iris.ask.install', { name, source: source + size });
        return this.t(call.purgeData ? 'iris.ask.removePurge' : 'iris.ask.remove', { name, source });
      }
      case 'shell.exec':
        return this.t('iris.ask.shell');
      case 'service.restart':
        return this.t('iris.ask.service', { name: call.service });
      case 'desktop.get':
        return this.t('iris.do.desktopGet');
      case 'desktop.set':
        return this.t('iris.do.desktop', { what: this.t(`iris.desktop.${call.setting}`), value: call.value });
    }
  }

  /** The exact thing to be approved: the command, or the file's path. */
  private subject(call: IrisToolCall, file: string | null, dest: string | null = null): string {
    if (call.tool === 'shell.exec') return call.command;
    if (call.tool === 'file.read' || call.tool === 'file.write' || call.tool === 'file.delete' || call.tool === 'file.list') return file ?? call.path;
    if (call.tool === 'file.move') return `${file ?? call.from}\n→ ${dest ?? call.to}`;
    if (call.tool === 'app.intent') {
      // everything that would be written, never a shortened version
      return [call.target, call.content, ...Object.entries(call.options ?? {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join('\n');
    }
    if (call.tool === 'store.install' || call.tool === 'store.remove') return call.packageName;
    return '';
  }

  private question(call: IrisToolCall, file: string | null, engine: IrisEngine, dest: string | null = null): ConfirmRequest {
    const who = engine === 'iris-pulse' ? 'Iris Pulse' : engine;
    const parts = [this.summary(call), this.subject(call, file, dest)];
    // everything that would be written, never a shortened version of what is being approved
    if (call.tool === 'file.write') parts.push(call.content);
    return { title: this.t('iris.ask.title', { who }), message: parts.filter(Boolean).join('\n\n') };
  }

  /** A yes "for the session" ends with the rules it was given under. */
  private syncGrants(): void {
    const rules = policyKey(this.ctx.policy());
    if (rules !== this.grantsFor) {
      this.grants.clear();
      this.grantsFor = rules;
    }
  }

  assess(call: IrisToolCall): Assessment {
    this.syncGrants();
    const checked = this.check(call);
    if (!checked.ok) return { ok: false, reason: checked.reason, reply: this.denial(checked.reason).reply };
    return { ok: true, ask: checked.ask, granted: this.grants.has(`${categoryOf(call)}:${grantKey(call)}`), file: checked.file?.path ?? null };
  }

  /** The result of a call that only reads or computes, for showing while typing. */
  async preview(call: IrisToolCall): Promise<string | null> {
    if (!READ_ONLY.has(call.tool)) return null;
    const checked = this.check(call);
    if (!checked.ok || checked.ask) return null;
    const outcome = await this.execute(call, null, null, 'exact').catch(() => null);
    return outcome?.ok ? outcome.reply : null;
  }

  /** A card the user (or the level) refused before anything ran. */
  record(call: IrisToolCall, engine: IrisEngine, approval: IrisAuditEntry['approval'], result: IrisAuditEntry['result'], source?: IrisSource): void {
    this.ctx.audit({ engine, action: call.tool, target: targetOf(call), approval, result, level: this.ctx.policy().securityLevel, ...(source ? { source } : {}) });
  }

  async run(call: IrisToolCall, engine: IrisEngine, opts: RunOptions = {}): Promise<IrisToolResult> {
    const category = categoryOf(call);
    const log = (approval: IrisAuditEntry['approval'], result: IrisAuditEntry['result']) => this.record(call, engine, approval, result, opts.source);

    this.syncGrants();
    let checked = this.check(call);
    if (!checked.ok) {
      const result = this.denial(checked.reason, checked.detail);
      // a file that isn't there is a failed try, not a refusal
      log(result.status === 'failed' ? 'not-needed' : 'blocked', result.status === 'failed' ? 'failed' : 'denied');
      return result;
    }
    let approval: IrisAuditEntry['approval'] = 'not-needed';
    const key = `${category}:${grantKey(call)}`;
    if (checked.ask || opts.forceAsk) {
      if (this.grants.has(key)) approval = 'approved-session';
      else if (this.ctx.locked()) {
        log('blocked', 'denied');
        return this.denial('locked');
      } else {
        const request = this.question(call, checked.file?.path ?? null, engine, checked.dest);
        let answered: Promise<ConfirmAnswer>;
        // a card has its answer already; only dialogs wait their turn on screen
        if (opts.confirm) answered = opts.confirm(request);
        else {
          answered = this.asking.then(() => this.ctx.confirm(request));
          this.asking = answered.catch(() => undefined);
        }
        const answer = await answered.catch(() => 'deny' as const);
        if (answer === 'deny') {
          log('declined', 'cancelled');
          return { status: 'cancelled', reply: this.t('iris.reply.cancelled') };
        }
        approval = 'approved';
        // the level, a switch or the file may have changed while the question was open
        const again = this.check(call);
        if (!again.ok || again.file?.path !== checked.file?.path || again.dest !== checked.dest) {
          log('blocked', 'denied');
          return this.denial(again.ok ? 'protected' : again.reason, again.ok ? undefined : again.detail);
        }
        checked = again;
        if (answer === 'session') this.grants.add(key);
      }
    }
    let outcome: Outcome;
    try {
      outcome = await this.execute(call, checked.file, checked.dest, checked.via);
    } catch (e) {
      console.error(`[iris] ${call.tool} failed:`, (e as Error).message);
      outcome = { ok: false, reply: this.t('iris.reply.failed') };
    }
    const status = outcome.cancelled ? 'cancelled' : outcome.ok ? 'done' : 'failed';
    log(approval, status);
    return { status, reply: outcome.reply, ...(outcome.output !== undefined ? { output: outcome.output } : {}) };
  }

  private async execute(call: IrisToolCall, file: Extract<Resolved, { ok: true }> | null, dest: string | null, via: string): Promise<Outcome> {
    const { host } = this.ctx;
    const ok = (key: string, vars?: Record<string, string | number>): Outcome => ({ ok: true, reply: this.t(key, vars) });
    const no = (key = 'iris.reply.failed', vars?: Record<string, string | number>): Outcome => ({ ok: false, reply: this.t(key, vars) });
    switch (call.tool) {
      case 'switch': {
        const now = host.switchState(call.target);
        if (now === null) return no('iris.reply.unavailable', { what: this.t(`iris.thing.${call.target}`) });
        const on = call.value === 'toggle' ? !now : call.value;
        if (!(await host.setSwitch(call.target, on))) return no();
        // every change says what it was before, so a later "put it back" has the true old value
        const was = (o: Outcome): Outcome => (now === on ? o : { ...o, reply: `${o.reply} ${this.t('iris.reply.was', { old: call.target === 'dark' ? this.t(now ? 'iris.theme.dark' : 'iris.theme.light') : this.t(now ? 'iris.state.on' : 'iris.state.off') })}` });
        if (call.target === 'dark') return was(ok(on ? 'iris.reply.dark' : 'iris.reply.light'));
        if (call.target === 'mute') return was(ok(on ? 'iris.reply.muted' : 'iris.reply.unmuted'));
        if (call.target === 'nightlight' && on && host.nightLightScheduled()) return was(ok('iris.reply.nightlight.scheduled'));
        return was(ok(on ? 'iris.reply.on' : 'iris.reply.off', { what: this.t(`iris.thing.${call.target}`) }));
      }
      case 'volume':
      case 'brightness': {
        const now = host.getLevel(call.tool);
        if (now === null) return no('iris.reply.unavailable', { what: this.t(`iris.thing.${call.tool}`) });
        const wanted = call.relative ? now + call.percent / 100 : call.percent / 100;
        const set = host.setLevel(call.tool, Math.max(0, wanted));
        const done = ok(`iris.reply.${call.tool}`, { value: Math.round(set * 100) });
        return { ...done, reply: `${done.reply} ${this.t('iris.reply.was', { old: `${Math.round(now * 100)}%` })}` };
      }
      case 'media': {
        const r = await host.media(call.command);
        return r === 'done' ? ok(`iris.reply.media.${call.command}`) : no(r === 'nothing' ? 'iris.reply.media.nothing' : 'iris.reply.failed');
      }
      case 'app.launch': {
        const name = host.appName(call.appId);
        if (name === null) return no('iris.reply.noApp');
        return (await host.launchApp(call.appId)) ? ok('iris.reply.opened', { name }) : no('iris.reply.openFailed', { name });
      }
      case 'settings.open': {
        const name = call.name ?? call.page;
        return (await host.openSettings(call.page, call.anchor)) ? ok('iris.reply.openedSettings', { name }) : no('iris.reply.openFailed', { name });
      }
      case 'security.status': {
        const n = host.securityLevel();
        return n === null ? ok('iris.reply.security.none') : ok('iris.reply.security', { level: n, name: this.t(`inst.level.${n}`) });
      }
      case 'telemetry': {
        const v = await host.telemetry(call.metric);
        const what = this.t(`iris.metric.${call.metric}`);
        if (!v) return no('iris.reply.unavailable', { what });
        if (v.kind === 'celsius') return ok('iris.reply.celsius', { what, value: Math.round(v.value) });
        if (v.kind === 'battery') return ok(v.charging ? 'iris.reply.battery.charging' : 'iris.reply.battery', { value: v.percent });
        const gb = (b: number) => this.number(b / 1024 ** 3, 1);
        return ok('iris.reply.free', { what, free: gb(v.free), total: gb(v.total) });
      }
      case 'math': {
        const v = evaluateExpression(call.expression);
        return v === null ? no('iris.reply.math.invalid') : ok('iris.reply.math', { value: this.number(Number(v.toPrecision(12)), 10) });
      }
      case 'convert': {
        const v = convert(call.value, call.from, call.to);
        if (v === null) return no('iris.reply.math.invalid');
        return ok('iris.reply.convert', { from: `${this.number(call.value)} ${unitSymbol(call.from)}`, to: `${this.number(Number(v.toPrecision(6)))} ${unitSymbol(call.to)}` });
      }
      case 'timer.set': {
        const length = this.duration(call.seconds);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          host.notify(this.t(call.alarm ? 'iris.alarm.title' : 'iris.timer.title'), call.alarm ?? this.t('iris.timer.done', { length }));
        }, call.seconds * 1000);
        this.timers.add(timer);
        return call.alarm ? ok('iris.reply.alarm', { time: call.alarm }) : ok('iris.reply.timer', { length });
      }
      case 'timer.cancel': {
        const n = this.timers.size;
        this.dispose();
        return ok(n === 0 ? 'iris.reply.timer.none' : 'iris.reply.timer.cancelled');
      }
      case 'file.read': {
        const st = statSync(file!.path);
        if (!st.isFile() || st.size > MAX_TEXT) return no('iris.reply.file.unreadable');
        const buf = readFileSync(file!.path);
        if (buf.includes(0)) return no('iris.reply.file.unreadable');
        return { ok: true, reply: this.t('iris.reply.file.read', { name: path.basename(file!.path) }), output: buf.toString('utf8') };
      }
      case 'file.write': {
        mkdirSync(path.dirname(file!.path), { recursive: true });
        writeFileSync(file!.path, call.content);
        return ok('iris.reply.file.written', { name: path.basename(file!.path) });
      }
      case 'file.delete': {
        if (!file!.exists || !host.trash(file!.path)) return no();
        return ok('iris.reply.file.trashed', { name: path.basename(file!.path) });
      }
      case 'file.list': {
        if (!statSync(file!.path).isDirectory()) return no('iris.reply.file.notFolder', { name: path.basename(file!.path) });
        const { lines, total } = listFolder(file!.path);
        return { ok: true, reply: this.t('iris.reply.file.listed', { name: path.basename(file!.path) || file!.path, count: total }), output: lines.join('\n') };
      }
      case 'file.move': {
        if (!file!.exists || !dest) return no();
        // (the destination was checked not to exist; renameSync would silently replace one that appeared since)
        if (existsSync(dest)) return no('iris.deny.exists', { app: path.basename(dest) });
        renameSync(file!.path, dest);
        const found = via !== 'exact' ? ` ${this.t('iris.reply.file.foundAs', { found: path.basename(file!.path), said: path.basename(call.from) })}` : '';
        return { ok: true, reply: this.t('iris.reply.file.moved', { from: path.basename(file!.path), to: dest }) + found };
      }
      case 'app.intent': {
        const r = await this.ctx.apps!.intent({ app: call.app, verb: call.verb, ...(call.target !== undefined ? { target: call.target } : {}), ...(call.content !== undefined ? { content: call.content } : {}), ...(call.options ? { options: call.options } : {}) });
        return { ok: r.ok, reply: r.reply, ...(r.output !== undefined ? { output: r.output } : {}) };
      }
      case 'screen.context': {
        const s = this.ctx.apps!.screen();
        return s.text ? { ok: true, reply: this.t('iris.reply.screen'), output: s.text } : ok('iris.reply.screen.none');
      }
      case 'store.search': {
        const out = await this.ctx.apps!.store.search(call.query);
        return out ? { ok: true, reply: this.t('iris.reply.store.found'), output: out } : ok('iris.reply.store.none');
      }
      case 'store.install':
      case 'store.remove': {
        const store = this.ctx.apps!.store;
        if (!store.info(call.packageName, call.source)) return no('iris.reply.store.unknown', { name: call.packageName });
        const r = call.tool === 'store.install' ? await store.install(call.packageName, call.source) : await store.remove(call.packageName, call.source, call.purgeData);
        return r.ok ? { ok: true, reply: r.message } : { ok: false, reply: r.message };
      }
      case 'shell.exec': {
        const r = await host.shell(call.command);
        return { ok: r.code === 0, reply: r.code === 0 ? this.t('iris.reply.shell') : this.t('iris.reply.shell.failed', { code: r.code ?? '?' }), output: r.output };
      }
      case 'service.restart': {
        // root, through LitheOS's own password dialog (services/admin)
        const r = await host.restartService(call.service);
        if (r.ok) return ok('iris.reply.service', { name: call.service });
        return r.error === 'cancelled' ? { ok: false, cancelled: true, reply: this.t('iris.reply.cancelled') } : { ...no(), output: r.message };
      }
      case 'desktop.get': {
        const all = host.snapshot();
        return { ok: true, reply: this.t('iris.reply.desktopGet'), output: Object.entries(all).map(([k, v]) => `${k}: ${v}`).join('\n') };
      }
      case 'desktop.set': {
        const before = host.snapshot()[call.setting];
        const vars = { what: this.t(`iris.desktop.${call.setting}`), value: call.value, old: before ?? '' };
        if (!(await host.setDesktop(call.setting, call.value))) return no('iris.reply.unavailable', { what: vars.what });
        // the old value comes first: it is what "put it back" needs
        return ok(before === undefined ? 'iris.reply.desktop' : before === call.value ? 'iris.reply.desktop.same' : 'iris.reply.desktop.from', vars);
      }
    }
  }

  private duration(seconds: number): string {
    const parts: [number, string][] = [
      [Math.floor(seconds / 3600), 'iris.unit.hours'],
      [Math.floor(seconds / 60) % 60, 'iris.unit.minutes'],
      [seconds % 60, 'iris.unit.seconds'],
    ];
    return parts.filter(([n]) => n > 0).map(([n, key]) => this.t(key, { count: n })).join(' ');
  }
}
