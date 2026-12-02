import { classify, pickTier, wantsTools, type Complexity, type PromptFacts } from './auto';
import { rmSync, statfsSync } from 'node:fs';
import path from 'node:path';
import {
  canSplitResidency,
  compatOf,
  IRIS_RUNTIME,
  IRIS_TIERS,
  IRIS_VOICE_MODELS,
  IRIS_WHISPER,
  irisTierInfo,
  irisVoiceModelInfo,
  isIrisTier,
  isVoiceModel,
  recommendTier,
  type IrisContinueResult,
  type IrisDownload,
  type IrisDownloadId,
  type IrisEngine,
  type IrisSource,
  type IrisToolCall,
  type IrisHardware,
  type IrisModelList,
  type IrisPermissions,
  type IrisPolicySource,
  type IrisResult,
  type IrisRouteResult,
  type IrisState,
  type IrisTierId,
  type IrisToolResult,
} from '../../../shared/iris';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { editionInfo, type Edition } from '../../../shared/editions';
import type { Settings } from '../../../shared/settingsSchema';
import type { AuditLedger } from './audit';
import { continueYaml, writeContinueConfig } from './continue';
import { DownloadError, fileSize, type DownloadOptions } from './download';
import type { ModelStore, VoiceStore } from './models';
import { accessOf, capabilityStates, confinement, type LoadedPolicy } from './policy';
import { matchPulse } from './pulse';
import { PulseRegistry, type RegistryItem } from './pulse/registry';
import { IrisRouter } from './router';
import type { Backend } from './runtime';
import { policyKey, ToolRunner, validCall, type ToolContext } from './tools';

/**
 * Iris (the specification's lithe-irisd, run inside LitheOS's system process): Iris Pulse,
 * the model router, downloads and the tools, all held to the security level's policy. No
 * Electron here: system/services/iris/index.ts connects it, and scripts/test-iris.sh drives
 * it with its own parts.
 */

export type IrisSettings = Settings['iris'];

export interface CoreDeps extends Omit<ToolContext, 'policy' | 'perms' | 'audit'> {
  settings: () => IrisSettings;
  updateSettings: (patch: Partial<IrisSettings>) => void;
  loadPolicy: () => LoadedPolicy;
  edition: () => Edition | null;
  hardware: () => IrisHardware;
  /** Looks for the graphics card again (a driver may have been installed); `force` ignores the pause between looks. */
  refreshHardware?: (force: boolean) => Promise<void>;
  ledger: AuditLedger;
  store: ModelStore;
  backend: Backend;
  port: number;
  runtime: {
    installed: () => boolean;
    extract: (archive: string, root: string) => Promise<boolean>;
  };
  /** Speech to text: the models, and whisper.cpp itself. */
  voiceStore: VoiceStore;
  voiceRuntime: {
    installed: () => boolean;
    extract: (archive: string, root: string) => Promise<boolean>;
  };
  fetch: (o: DownloadOptions) => Promise<'done' | 'aborted'>;
  registry: () => RegistryItem[];
  freeSpace?: (dir: string) => number;
  onState: (s: IrisState) => void;
}

const CONTEXT: Record<IrisSettings['context'], number> = { default: 8192, long16: 16384, long32: 32768, cpu: 4096 };
/** Room to leave free on the disk beyond what is downloaded. */
const SPARE = 1024 ** 3;

/** Something to download: a file with a pinned checksum, and the program that uses it. */
interface Asset {
  id: IrisDownloadId;
  url: string;
  size: number;
  sha256: string;
  installed: () => boolean;
  path: (root: string) => string;
  record: (root: string) => void;
  runtime: {
    info: { version: string; url: string; size: number; sha256: string };
    name: string;
    installed: () => boolean;
    extract: (archive: string, root: string) => Promise<boolean>;
  };
  /** After it arrived and passed its checksum. */
  done: () => void;
}

function freeSpace(dir: string): number {
  for (let d = dir; ; d = path.dirname(d)) {
    try {
      const s = statfsSync(d);
      return s.bavail * s.bsize;
    } catch {
      if (path.dirname(d) === d) return 0;
    }
  }
}

export class IrisCore {
  readonly router: IrisRouter;
  readonly runner: ToolRunner;
  private policy: LoadedPolicy;
  private registry: PulseRegistry | null = null;
  private download: IrisDownload | null = null;
  private abort: AbortController | null = null;
  private job: Promise<void> = Promise.resolve();
  private seen: { selected: IrisTierId | ''; context: IrisSettings['context']; compute: IrisSettings['compute']; gpu: boolean; level: number; rules: string };
  /** "Ask" before the wake call: the yes given ('once': until it is switched off). */
  private wakeGrant: 'once' | 'session' | null = null;
  private wakeAsking = false;
  /** "Allow for Session" given to downloads. */
  private downloadGrant = false;
  private reconciling: Promise<void> = Promise.resolve();
  private portBusy = false;

  constructor(private d: CoreDeps) {
    this.policy = d.loadPolicy();
    this.seen = { selected: this.selected(), context: d.settings().context, compute: d.settings().compute, gpu: this.useGpu, level: this.policy.policy.securityLevel, rules: policyKey(this.policy.policy) };
    this.runner = new ToolRunner({
      ...d,
      policy: () => this.policy.policy,
      perms: () => d.settings().perms,
      audit: (e) => this.write(e),
    });
    this.router = new IrisRouter({
      port: d.port,
      backend: d.backend,
      modelPath: (t) => d.store.modelPath(t),
      installed: () => d.store.installed(),
      selected: () => this.selected(),
      split: () => canSplitResidency(d.hardware()) && this.useGpu,
      gpu: () => this.useGpu,
      context: () => CONTEXT[d.settings().context],
      idleMs: () => (d.settings().idleUnload ? 10 * 60_000 : 0),
      onChange: () => this.emit(),
    });
  }

  /** A graphics card with memory of its own was found (looked for again before models load). */
  get gpuAvailable(): boolean {
    return this.d.hardware().vram > 0;
  }

  /** Models go on the card: one was found, and neither the CPU switch nor the safe-mode context says no. */
  get useGpu(): boolean {
    const s = this.d.settings();
    return this.gpuAvailable && s.compute !== 'cpu' && s.context !== 'cpu';
  }

  /** Iris Auto is the choice, and there is a model to route to. */
  get auto(): boolean {
    return this.d.settings().model === 'auto' && this.d.store.installed().length > 0;
  }

  /** The tier Iris Auto chose last; '' until the first answer. */
  private autoTier: IrisTierId | '' = '';

  /** The chosen tier, when it is on this computer. With Iris Auto: the tier it last chose (before the first answer, the lightest downloaded one). */
  selected(): IrisTierId | '' {
    const m = this.d.settings().model;
    const installed = this.d.store.installed();
    if (m === 'auto') {
      if (this.autoTier && installed.includes(this.autoTier)) return this.autoTier;
      return pickTier('light', installed, this.d.hardware(), this.useGpu) ?? '';
    }
    return m && installed.includes(m) ? m : '';
  }

  /** The desktop settings as they are now (also in the model's system prompt). */
  desktopSettings(): Record<string, string> {
    return this.d.host.snapshot();
  }

  private get light(): boolean {
    const e = this.d.edition();
    return e !== null && editionInfo(e).systemProfile.llm.light;
  }

  private get llmAllowed(): boolean {
    return this.policy.policy.enabled && !this.light;
  }

  private t(key: string, vars?: Record<string, string | number>): string {
    return translate(this.d.lang(), key as TranslationKey, vars);
  }

  /** Every line of the ledger says whose rules were in force. */
  private write(entry: Parameters<AuditLedger['add']>[0]): void {
    this.d.ledger.add({ ...entry, policy: this.origin });
  }

  get origin(): IrisPolicySource {
    return this.policy.policy.origin ?? 'security-level';
  }

  private note(action: string, target: string, result: 'done' | 'failed' | 'denied' = 'done', engine: IrisEngine | 'user' | 'system' = 'user'): void {
    this.write({ engine, action, target, approval: result === 'denied' ? 'blocked' : 'not-needed', result, level: this.policy.policy.securityLevel });
  }

  // ------------------------------------------------------------------ keeping up

  /** Brings everything in line with the policy and the settings. Call after either changes. */
  reconcile(): Promise<void> {
    this.reconciling = this.reconciling.then(() => this.apply()).catch((e) => console.error('[iris]', e));
    return this.reconciling;
  }

  private async apply(): Promise<void> {
    this.policy = this.d.loadPolicy();
    const { policy } = this.policy;
    const s = this.d.settings();
    const rules = policyKey(policy);
    const changed = rules !== this.seen.rules;
    if (changed) {
      // every yes given for the session ends with the rules it was given under
      this.runner.reset();
      this.wakeGrant = null;
      this.downloadGrant = false;
      this.seen.rules = rules;
    }
    if (changed || policy.securityLevel !== this.seen.level) {
      this.seen.level = policy.securityLevel;
      const own = policy.origin === 'custom-policy';
      this.note('policy', `level ${policy.securityLevel}${own ? ' (own Iris permissions)' : policy.enabled ? '' : ' (Iris off)'}`, 'done', 'system');
    }
    if (!policy.enabled) this.runner.dispose();
    // where the level forbids listening, the switch goes off: lowering the level later doesn't
    // open the microphone again behind anyone's back
    if (!policy.allowVoiceWake && s.voice.wake) {
      this.d.updateSettings({ voice: { ...s.voice, wake: false } });
      this.note('voice.wake-off', policy.origin === 'custom-policy' ? 'voice_wake=block' : `level ${policy.securityLevel}`, 'done', 'system');
    }
    this.askWake();
    if (this.abort && (!policy.enabled || !policy.allowNetworkAccess || this.light)) await this.stopDownload('blocked');
    const want = s.llm && this.llmAllowed;
    if (!want) {
      if (this.router.listening || this.router.loaded().length || this.router.loading()) await this.router.close();
      this.portBusy = false;
    } else if (!this.router.listening) this.portBusy = !(await this.router.listen());
    // a card may have appeared since the last look (its driver was installed): look again
    // while models would run on the processor, or when the switch was just turned
    await this.d.refreshHardware?.(s.compute !== this.seen.compute);
    // the context preset or the CPU / GPU switch changed: models restart with the new flags
    if (s.context !== this.seen.context || s.compute !== this.seen.compute || this.useGpu !== this.seen.gpu) {
      this.seen.context = s.context;
      this.seen.compute = s.compute;
      this.seen.gpu = this.useGpu;
      await this.router.unloadAll();
    }
    const selected = this.selected();
    if (selected !== this.seen.selected) {
      this.seen.selected = selected;
      // (Iris Auto changes it itself with each message and loads on demand)
      if (this.router.listening && !this.auto) this.warm(selected);
    }
    this.emit();
  }

  /** voice_wake "Ask": one question before the microphone opens. Not while locked. */
  private askWake(): void {
    const wake = this.d.settings().voice.wake;
    if (!wake && this.wakeGrant === 'once') this.wakeGrant = null;
    if (!wake || !this.policy.policy.askWake || this.wakeGrant || this.wakeAsking || this.d.locked()) return;
    this.wakeAsking = true;
    const asked = policyKey(this.policy.policy);
    const request = { title: this.t('iris.ask.title', { who: 'Iris' }), message: this.t('iris.ask.wake') };
    void this.d
      .confirm(request)
      .catch(() => 'deny' as const)
      .then((answer) => {
        this.wakeAsking = false;
        // the rules, the switch or the screen may have changed while it was open
        if (asked !== policyKey(this.policy.policy) || !this.d.settings().voice.wake || this.d.locked()) return void this.reconcile();
        this.write({ engine: 'user', action: 'voice.wake-allow', target: '', approval: answer === 'deny' ? 'declined' : answer === 'session' ? 'approved-session' : 'approved', result: answer === 'deny' ? 'cancelled' : 'done', level: this.policy.policy.securityLevel });
        if (answer === 'deny') this.d.updateSettings({ voice: { ...this.d.settings().voice, wake: false } });
        else this.wakeGrant = answer;
        this.emit();
      });
  }

  /**
   * Frees every model now: llama-server ends, so its memory (the card's too) is free. The router
   * keeps listening, so the next message loads the model again. Nothing here brings it back:
   * the reconciler only loads on a new choice, and `reopen()` is the app opening.
   */
  async unload(graceful = false): Promise<IrisResult> {
    if (!this.router.loaded().length && !this.router.loading()) return { ok: true };
    await this.router.unloadAll(graceful);
    this.note('model.unload', graceful ? 'window closed' : 'button');
    this.emit();
    return { ok: true };
  }

  /** IrisAI was opened: the chosen model starts loading, if it isn't there already. */
  reopen(): void {
    const tier = this.selected();
    if (!tier || this.auto || !this.llmAllowed || !this.d.settings().llm || !this.router.listening) return;
    if (this.router.loaded().includes(tier) || this.router.loading() === tier) return;
    this.warm(tier);
  }

  private warm(tier: IrisTierId | ''): void {
    if (!tier) {
      void this.router.unloadAll();
      return;
    }
    // loading takes a while and the answer doesn't wait for it; failures show in the state
    void this.router.prewarm(tier).catch((e: Error) => {
      console.log('[iris] pre-warm:', e.message);
      this.emit();
    });
  }

  /** The apps, the language or Settings changed: Pulse reads them again when next asked. */
  invalidateRegistry(): void {
    this.registry = null;
    this.emit();
  }

  private pulseRegistry(): PulseRegistry {
    this.registry ??= new PulseRegistry(this.d.registry());
    return this.registry;
  }

  // ------------------------------------------------------------------ state

  models(): IrisModelList {
    const hw = this.d.hardware();
    const installed = this.d.store.installed();
    const recommended = recommendTier(hw);
    const loaded = this.router.loaded();
    const loading = this.router.loading();
    const registry = this.pulseRegistry();
    return {
      pulse: {
        enabled: this.d.settings().pulse,
        active: this.d.settings().pulse && this.policy.policy.enabled,
        apps: registry.count('app'),
        panels: registry.count('panel'),
      },
      models: IRIS_TIERS.map((t) => ({
        id: t.id,
        installed: installed.includes(t.id),
        size: t.size,
        compat: compatOf(t.id, hw),
        recommended: t.id === recommended,
        residency: loaded.includes(t.id) ? 'loaded' : loading === t.id ? 'loading' : 'unloaded',
      })),
      selected: this.selected(),
      auto: this.auto,
      recommended,
      hardware: hw,
    };
  }

  state(): IrisState {
    const { policy, source } = this.policy;
    const s = this.d.settings();
    const root = this.d.store.root();
    return {
      ...this.models(),
      policy: {
        level: policy.securityLevel,
        enabled: policy.enabled,
        network: policy.allowNetworkAccess,
        source,
        followSecurityLevel: this.origin === 'security-level',
        origin: this.origin,
        custom: this.permissions(),
      },
      llm: {
        enabled: s.llm,
        allowed: this.llmAllowed,
        light: this.light,
        status: this.router.listening ? 'listening' : this.portBusy ? 'port-busy' : 'off',
        endpoint: `http://127.0.0.1:${this.router.listening ? this.router.port : this.d.port}/v1`,
        runtime: this.d.runtime.installed(),
        loaded: this.router.loaded(),
        loading: this.router.loading(),
        suspended: this.router.isSuspended,
        split: canSplitResidency(this.d.hardware()),
        gpuAvailable: this.gpuAvailable,
        compute: this.useGpu ? 'gpu' : 'cpu',
        error: this.router.lastError,
      },
      download: this.download,
      voiceModels: IRIS_VOICE_MODELS.map((m) => ({ id: m.id, size: m.size, installed: this.d.voiceStore.installed().includes(m.id) })),
      storage: { dir: path.join(root, 'models'), used: this.d.store.used() + this.d.voiceStore.used(), free: (this.d.freeSpace ?? freeSpace)(root) },
      capabilities: capabilityStates(policy),
    };
  }

  emit(): void {
    this.d.onState(this.state());
  }

  // ------------------------------------------------------------------ Pulse and tools

  /** The installed apps and the user's Allow / Ask / Block for each (what the app tools are built from). */
  appsView() {
    return this.d.apps?.state();
  }

  /** The policy being obeyed. */
  policyNow() {
    return this.policy.policy;
  }

  /** The level in force, as the policy has it. */
  get level(): number {
    return this.policy.policy.securityLevel;
  }

  get enabled(): boolean {
    return this.policy.policy.enabled;
  }

  /** What is saved of the user's own permissions, if anything. */
  get savedCustom() {
    return this.policy.custom ?? null;
  }

  get wakeAllowed(): boolean {
    return this.policy.policy.enabled && this.policy.policy.allowVoiceWake;
  }

  /** False while "Ask" still waits for its yes. */
  get wakeConsented(): boolean {
    return !this.policy.policy.askWake || this.wakeGrant !== null;
  }

  /** The level up to which file tools and attachments are confined. */
  get confinement(): number {
    return confinement(this.policy.policy);
  }

  /** The user's saved permissions; with none yet, what the level in force comes to. */
  permissions(): IrisPermissions {
    return this.policy.custom?.capabilities ?? accessOf(this.policy.policy, this.d.settings().perms);
  }

  /** Voice is part of Iris: off with it, and on LitheOS Light (a speech model is too heavy). */
  get voiceUsable(): boolean {
    const s = this.d.settings();
    return this.policy.policy.enabled && !this.light && (s.pulse || (s.llm && this.llmAllowed));
  }

  /** What Iris Pulse understands in `text`, if Pulse is on. */
  pulseMatch(text: string): IrisToolCall | null {
    if (!this.policy.policy.enabled || !this.d.settings().pulse) return null;
    return matchPulse(text.slice(0, 500), this.pulseRegistry(), this.d.lang());
  }

  /** An app or Settings page a model named. */
  findByName(name: string, kind: 'app' | 'panel') {
    const found = this.pulseRegistry().find(name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim(), false, kind);
    return found && found.item.kind === kind ? found.item : null;
  }

  /** Why no model can answer right now, or the tier that would. `smallest`: for quick questions. */
  chatTier(smallest: boolean, prompt?: { text: string } & PromptFacts): { tier: IrisTierId; auto?: Complexity; weakTools?: boolean } | { error: 'disabled' | 'no-model' | 'off' } {
    if (!this.llmAllowed) return { error: 'disabled' };
    const installed = this.d.store.installed();
    if (!installed.length) return { error: 'no-model' };
    if (!this.d.settings().llm) return { error: 'off' };
    // Iris Auto: only what is downloaded, the one that suits this message; the router ends the
    // model in memory before loading another (never two on the card)
    // Work on files, notes, tasks and apps needs a tier that calls tools dependably; Iris
    // Spark answers and quick questions only (it is the quick search's usual pick).
    const needTools = !!prompt && wantsTools(prompt.text);
    const weak = (tier: IrisTierId) => needTools && !irisTierInfo(tier).reliableTools;
    if (this.auto && !smallest && prompt) {
      const complexity = classify(prompt.text, prompt);
      const picked = pickTier(complexity, installed, this.d.hardware(), this.useGpu, needTools);
      if (!picked) return { error: 'no-model' };
      if (picked !== this.autoTier) {
        this.autoTier = picked;
        this.seen.selected = picked;
        this.emit();
      }
      return { tier: picked, auto: complexity, ...(weak(picked) ? { weakTools: true } : {}) };
    }
    if (smallest) {
      // the quick search: the lightest tier, unless the message is file or app work
      const picked = needTools ? pickTier('light', installed, this.d.hardware(), this.useGpu, true) : installed[0]!;
      return picked ? { tier: picked, ...(weak(picked) ? { weakTools: true } : {}) } : { error: 'no-model' };
    }
    // a tier the user chose themselves is respected
    const tier = this.selected();
    return tier ? { tier, ...(weak(tier) ? { weakTools: true } : {}) } : { error: 'no-model' };
  }

  async routeFast(text: string, dryRun = false, source?: IrisSource): Promise<IrisRouteResult> {
    const off = (reply: string): IrisRouteResult => ({ status: 'disabled', reason: 'disabled', reply, call: null, routeMs: 0 });
    if (!this.policy.policy.enabled) return off(this.t('iris.deny.disabled', { level: this.policy.policy.securityLevel }));
    if (!this.d.settings().pulse) return off(this.t('iris.reply.pulseOff'));
    const registry = this.pulseRegistry();
    const started = performance.now();
    const call = matchPulse(text.slice(0, 500), registry, this.d.lang());
    const routeMs = performance.now() - started;
    if (!call) {
      const tier = this.d.settings().llm && this.llmAllowed ? this.selected() : '';
      const reply = tier
        ? this.t('iris.reply.escalate', { model: irisTierInfo(tier).name })
        : this.t(this.light ? 'iris.reply.noLlm.light' : 'iris.reply.noLlm');
      return { status: 'escalate', reply, call: null, routeMs, escalateTo: tier || null };
    }
    if (dryRun) {
      // shows what Enter would do (and a sum's answer); nothing is done or written down
      const a = this.runner.assess(call);
      if (!a.ok) return { status: 'matched', reply: a.reply, reason: a.reason, call, routeMs };
      return { status: 'matched', reply: (await this.runner.preview(call)) ?? this.runner.summary(call), asks: a.ask && !a.granted, call, routeMs };
    }
    return { ...(await this.runner.run(call, 'iris-pulse', source ? { source } : {})), call, routeMs };
  }

  async executeTool(raw: unknown, engine: IrisEngine = 'iris-pulse'): Promise<IrisToolResult> {
    const call = validCall(raw);
    if (!call) return { status: 'denied', reason: 'invalid', reply: this.t('iris.deny.invalid') };
    const s = this.d.settings();
    // the engine asking must be switched on itself
    if (this.policy.policy.enabled && !(engine === 'iris-pulse' ? s.pulse : s.llm && !this.light)) {
      return { status: 'disabled', reason: 'disabled', reply: this.t(engine === 'iris-pulse' ? 'iris.reply.pulseOff' : 'iris.reply.noLlm') };
    }
    return this.runner.run(call, engine);
  }

  // ------------------------------------------------------------------ models

  async switchModel(tier: unknown): Promise<IrisResult> {
    if (tier !== '' && tier !== 'auto' && !isIrisTier(tier)) return { ok: false, error: 'unknown-tier' };
    if (tier !== '') {
      if (!this.llmAllowed) return { ok: false, error: 'disabled' };
      if (tier === 'auto' ? !this.d.store.installed().length : !this.d.store.installed().includes(tier)) return { ok: false, error: 'not-installed' };
    }
    this.autoTier = '';
    this.d.updateSettings({ model: tier });
    this.seen.selected = this.selected();
    this.note('model.switch', tier || 'iris-pulse');
    // choosing a model in the picker is asking for Iris AI: start its runtime if it was off
    if (tier !== '' && !this.d.settings().llm) {
      this.d.updateSettings({ llm: true });
      await this.reconcile();
    }
    // pre-warm the choice; whatever else was in memory leaves at once. Iris Auto loads when a
    // message shows which tier it needs (and ends the one in memory first)
    if (this.router.listening) {
      if (tier === 'auto') void this.router.unloadAll();
      else this.warm(tier);
    }
    this.emit();
    return { ok: true };
  }

  private refuseDownload(tier: IrisDownloadId): IrisResult | null {
    const { policy } = this.policy;
    if (!policy.enabled || this.light) return { ok: false, error: 'disabled' };
    if (!policy.allowNetworkAccess) {
      this.note('model.download', tier, 'denied');
      return { ok: false, error: 'blocked' };
    }
    return null;
  }

  private asset(id: IrisDownloadId): Asset {
    if (isVoiceModel(id)) {
      const info = irisVoiceModelInfo(id);
      const store = this.d.voiceStore;
      return {
        ...info,
        installed: () => store.installed().includes(id),
        path: (root) => store.pathFor(id, root),
        record: (root) => store.record(id, root),
        runtime: { info: IRIS_WHISPER, name: 'whisper', ...this.d.voiceRuntime },
        done: () => undefined,
      };
    }
    return {
      ...irisTierInfo(id),
      installed: () => this.d.store.installed().includes(id),
      path: (root) => this.d.store.pathFor(id, root),
      record: (root) => this.d.store.record(id, root),
      runtime: { info: IRIS_RUNTIME, name: 'llama', ...this.d.runtime },
      // the first model becomes the chosen one (loaded when first needed)
      done: () => {
        if (!this.selected()) {
          this.seen.selected = id;
          this.d.updateSettings({ model: id });
        }
      },
    };
  }

  async downloadTier(tier: unknown, action: unknown = 'start'): Promise<IrisResult> {
    if (!isIrisTier(tier) && !isVoiceModel(tier)) return { ok: false, error: 'unknown-tier' };
    const asset = this.asset(tier);
    if (action === 'pause') {
      if (this.download?.tier === tier && this.abort) await this.stopDownload(null);
      return { ok: true };
    }
    if (action === 'cancel') {
      if (this.download?.tier === tier) {
        if (this.abort) await this.stopDownload(null);
        this.download = null;
      }
      if (!asset.installed()) rmSync(`${asset.path(this.d.store.root())}.part`, { force: true });
      this.emit();
      return { ok: true };
    }
    if (action !== 'start') return { ok: false, error: 'failed' };
    const refused = this.refuseDownload(tier);
    if (refused) return refused;
    if (this.policy.policy.askDownload && !this.downloadGrant && !asset.installed() && !this.abort) {
      const asked = await this.askToDownload(tier, asset);
      if (asked) return asked;
    }
    if (this.abort) return this.download?.tier === tier ? { ok: true } : { ok: false, error: 'busy' };
    if (asset.installed()) return { ok: true };
    const root = this.d.store.root();
    const have = fileSize(`${asset.path(root)}.part`);
    // the runtime takes its archive and, unpacked, a few times that
    const need = asset.size - have + (asset.runtime.installed() ? 0 : asset.runtime.info.size * 5) + SPARE;
    if ((this.d.freeSpace ?? freeSpace)(root) < need) return { ok: false, error: 'space' };
    const abort = new AbortController();
    this.abort = abort;
    this.download = { tier, phase: 'model', received: have, total: asset.size, error: null };
    this.note('model.download', `${tier} started`);
    this.job = this.fetchAsset(asset, root, abort).finally(() => {
      if (this.abort === abort) this.abort = null;
      this.emit();
    });
    this.emit();
    return { ok: true };
  }

  /** "Ask" for downloads or the network. Null: go ahead. */
  private async askToDownload(id: IrisDownloadId, asset: Asset): Promise<IrisResult | null> {
    const record = (approval: 'approved' | 'approved-session' | 'declined' | 'blocked') =>
      this.write({ engine: 'user', action: 'model.download', target: `${id} asked`, approval, result: approval === 'declined' ? 'cancelled' : approval === 'blocked' ? 'denied' : 'done', level: this.policy.policy.securityLevel });
    if (this.d.locked()) {
      record('blocked');
      return { ok: false, error: 'blocked' };
    }
    const name = isVoiceModel(id) ? irisVoiceModelInfo(id).name : irisTierInfo(id).name;
    const answer = await this.d
      .confirm({ title: this.t('iris.ask.title', { who: 'Iris' }), message: this.t('iris.ask.download', { model: name, url: new URL(asset.url).host }) })
      .catch(() => 'deny' as const);
    if (answer === 'deny') {
      record('declined');
      return { ok: false, error: 'declined' };
    }
    // the rules may have changed while the question was open
    const refused = this.refuseDownload(id);
    if (refused) return refused;
    record(answer === 'session' ? 'approved-session' : 'approved');
    if (answer === 'session') this.downloadGrant = true;
    return null;
  }

  private async fetchAsset(asset: Asset, root: string, abort: AbortController): Promise<void> {
    const { runtime } = asset;
    const tier = asset.id;
    const progress = (patch: Partial<IrisDownload>) => {
      if (abort.signal.aborted) return;
      this.download = { ...this.download!, ...patch };
      this.emit();
    };
    try {
      if (!runtime.installed()) {
        const archive = path.join(root, 'runtime', `${runtime.name}-${runtime.info.version}.tar.gz`);
        progress({ phase: 'runtime', received: 0, total: runtime.info.size });
        const r = await this.d.fetch({
          url: runtime.info.url,
          dest: archive,
          size: runtime.info.size,
          sha256: runtime.info.sha256,
          signal: abort.signal,
          onProgress: (received) => progress({ received }),
        });
        if (r === 'aborted') return;
        const unpacked = await runtime.extract(archive, root);
        rmSync(archive, { force: true });
        if (!unpacked) {
          this.download = { ...this.download!, phase: 'failed', error: 'runtime' };
          this.note('runtime.install', `${runtime.name} ${runtime.info.version}`, 'failed');
          return;
        }
        this.note('runtime.install', `${runtime.name} ${runtime.info.version}`);
        progress({ phase: 'model', received: 0, total: asset.size });
      }
      const r = await this.d.fetch({
        url: asset.url,
        dest: asset.path(root),
        size: asset.size,
        sha256: asset.sha256,
        signal: abort.signal,
        onProgress: (received) => progress({ received }),
        onVerify: () => progress({ phase: 'verifying', received: asset.size }),
      });
      if (r === 'aborted') return;
      asset.record(root);
      this.download = null;
      this.note('model.download', `${tier} verified`);
      asset.done();
    } catch (e) {
      if (abort.signal.aborted) return;
      console.error('[iris] download failed:', (e as Error).message);
      const error = e instanceof DownloadError ? e.kind : 'network';
      this.download = { ...this.download!, phase: 'failed', error };
      this.note('model.download', `${tier} ${error}`, 'failed');
    }
  }

  /** Ends the running download, keeping what has arrived. */
  private async stopDownload(why: 'blocked' | null): Promise<void> {
    const abort = this.abort;
    if (!abort) return;
    abort.abort();
    await this.job;
    this.abort = null;
    if (this.download) this.download = { ...this.download, phase: why ? 'failed' : 'paused', error: why };
    this.emit();
  }

  /** Waits for the running download to end (tests). */
  idle(): Promise<void> {
    return this.job;
  }

  async deleteTier(tier: unknown): Promise<IrisResult> {
    if (isVoiceModel(tier)) {
      await this.downloadTier(tier, 'cancel');
      if (!this.d.voiceStore.remove(tier)) return { ok: false, error: 'failed' };
      this.note('model.delete', tier);
      this.emit();
      return { ok: true };
    }
    if (!isIrisTier(tier)) return { ok: false, error: 'unknown-tier' };
    await this.downloadTier(tier, 'cancel');
    const was = this.selected() === tier && !this.auto;
    await this.router.unload(tier);
    if (!this.d.store.remove(tier)) return { ok: false, error: 'failed' };
    this.note('model.delete', tier);
    if (this.autoTier === tier) this.autoTier = '';
    // with the last one gone, Iris is Iris Pulse again; nothing else breaks
    if (this.d.settings().model === 'auto' && !this.d.store.installed().length) this.d.updateSettings({ model: '' });
    if (was) {
      const next = this.d.store.installed()[0] ?? '';
      this.seen.selected = next;
      this.d.updateSettings({ model: next });
    }
    this.emit();
    return { ok: true };
  }

  // ------------------------------------------------------------------ Gaming Mode

  async vramHandoff(action: 'enter' | 'exit'): Promise<{ suspended: boolean }> {
    const had = this.router.loaded().length > 0 || this.router.loading() !== null;
    const was = this.router.isSuspended;
    // Iris Pulse is untouched: it uses no video memory
    if (action === 'enter') await this.router.vramFlush();
    else await this.router.vramRestore();
    if (was !== this.router.isSuspended && (had || action === 'exit')) this.note(`vram.${action}`, 'gaming', 'done', 'system');
    this.emit();
    return { suspended: this.router.isSuspended };
  }

  // ------------------------------------------------------------------ editors

  /** Something done outside the tools that belongs in the log (voice). */
  logEvent(action: string, target: string, source?: IrisSource, result: 'done' | 'failed' | 'denied' = 'done'): void {
    this.write({ engine: 'user', action, target, approval: result === 'denied' ? 'blocked' : 'not-needed', result, level: this.level, ...(source ? { source } : {}) });
  }

  continueConfig(overwrite: boolean): IrisContinueResult {
    if (!this.llmAllowed) return { ok: false, error: 'blocked' };
    const installed = this.d.store.installed();
    if (!installed.length) return { ok: false, error: 'no-model' };
    const r = writeContinueConfig(this.d.home, continueYaml(installed, this.selected(), canSplitResidency(this.d.hardware())), overwrite);
    if (r.ok) this.note('ide.config', r.path);
    return r;
  }

  async stop(): Promise<void> {
    await this.stopDownload(null);
    this.runner.dispose();
    await this.router.close();
  }
}
