import {
  IRIS_ACCESS,
  IRIS_CAPABILITIES,
  IRIS_CUSTOM_CAPS,
  type IrisAccess,
  type IrisCapability,
  type IrisCapState,
  type IrisCategory,
  type IrisCustomCap,
  type IrisCustomPolicy,
  type IrisPermissions,
  type IrisPolicy,
} from '../../../shared/iris';

/**
 * What Iris may do. Two root-owned files, both written only by lithe-security and only read
 * here: iris-policy.json (the security level's rules, rewritten with every level) and
 * iris-custom-policy.json (the user's own, which level changes never touch). While "Iris
 * follows security level" is on (the default), the first is the authority: nothing here can
 * allow more than it does. With it off, the user's own permissions replace it.
 */

/**
 * The same table as lithe-security's iris_part (scripts/test-iris.sh compares them). Used
 * where no level was ever applied: the live USB and development on Windows.
 */
export function defaultPolicy(level: number): IrisPolicy {
  const make = (enabled: boolean, net: boolean, tools: string[], confirm: string[]): IrisPolicy => ({
    securityLevel: level,
    // never at 4 and 5, whatever else changes
    allowVoiceWake: enabled && level < 4,
    enabled,
    allowNetworkAccess: net,
    allowedToolCategories: tools,
    requireUserConfirmation: confirm,
  });
  const strict = ['file_delete', 'system_setting', 'shell_exec'];
  switch (level) {
    case 0:
      return make(true, true, ['*'], []);
    case 1:
      return make(true, true, ['*'], ['file_delete']);
    case 2:
      return make(true, true, ['media', 'brightness', 'volume', 'app_launch', 'ui_toggle', 'system_setting', 'shell_exec', 'file_delete'], strict);
    case 3:
    case 4:
      // 3 may download checksum-verified models; 4 is cut off from the network
      return make(true, level === 3, ['media', 'brightness', 'volume', 'app_launch'], strict);
    default:
      return make(false, false, [], []);
  }
}

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null);

export function parsePolicy(text: string): IrisPolicy | null {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const tools = strings(j.allowedToolCategories);
    const confirm = strings(j.requireUserConfirmation);
    const level = j.securityLevel;
    if (!tools || !confirm || typeof level !== 'number' || !Number.isInteger(level) || level < 0 || level > 5) return null;
    if (typeof j.enabled !== 'boolean' || typeof j.allowNetworkAccess !== 'boolean') return null;
    // level 5 is off, and 4 and 5 neither listen nor go online, whatever the file says. A file
    // without the voice line (written by an older lithe-security) doesn't allow listening.
    return {
      securityLevel: level,
      enabled: j.enabled && level !== 5,
      allowNetworkAccess: j.allowNetworkAccess && level < 4,
      allowedToolCategories: tools,
      requireUserConfirmation: confirm,
      allowVoiceWake: j.allowVoiceWake === true && level < 4,
    };
  } catch {
    return null;
  }
}

export interface LoadedPolicy {
  policy: IrisPolicy;
  source: 'file' | 'default' | 'invalid';
  /** The user's saved choices; null (or absent): none were ever made. */
  custom?: IrisCustomPolicy | null;
}

// ------------------------------------------------------------------ the user's own permissions

export function parseCustom(text: string): IrisCustomPolicy | null {
  try {
    const j = JSON.parse(text) as { followSecurityLevel?: unknown; capabilities?: Record<string, unknown> };
    if (typeof j.followSecurityLevel !== 'boolean' || !j.capabilities) return null;
    const entries = IRIS_CUSTOM_CAPS.map((cap) => [cap, j.capabilities![cap]] as const);
    if (!entries.every(([, v]) => (IRIS_ACCESS as readonly unknown[]).includes(v))) return null;
    return { followSecurityLevel: j.followSecurityLevel, capabilities: Object.fromEntries(entries) as IrisPermissions };
  } catch {
    return null;
  }
}

/** Reading, screen, sound and apps aren't among the eight: with your own rules they're allowed. */
const ALWAYS: IrisCategory[] = ['media', 'brightness', 'volume', 'app_launch'];
const CUSTOM_CATEGORIES: [IrisCustomCap, IrisCategory[]][] = [
  ['read_files', ['file_read']],
  ['write_files', ['file_write', 'file_delete']],
  ['run_commands', ['shell_exec']],
  ['ui_toggles', ['ui_toggle']],
  ['system_settings', ['system_setting']],
];

const stricter = (a: IrisAccess, b: IrisAccess): IrisAccess => (IRIS_ACCESS.indexOf(a) <= IRIS_ACCESS.indexOf(b) ? a : b);

/** The rules the user's own permissions make. `level` is only for showing. */
export function customPolicy(c: IrisPermissions, level: number): IrisPolicy {
  const download = stricter(c.network_access, c.model_downloads);
  return {
    securityLevel: level,
    origin: 'custom-policy',
    enabled: true,
    allowNetworkAccess: download !== 'block',
    askDownload: download === 'ask',
    allowedToolCategories: [...ALWAYS, ...CUSTOM_CATEGORIES.filter(([cap]) => c[cap] !== 'block').flatMap(([, categories]) => categories)],
    requireUserConfirmation: CUSTOM_CATEGORIES.filter(([cap]) => c[cap] === 'ask').flatMap(([, categories]) => categories),
    allowVoiceWake: c.voice_wake !== 'block',
    askWake: c.voice_wake === 'ask',
  };
}

const ALL_ON = { settings: true, readFiles: true, writeFiles: true, terminal: true };

/**
 * What a policy comes to, in the eight permissions' terms (the stricter where two share one).
 * `perms`: the older switches, which narrow a level.
 */
export function accessOf(p: IrisPolicy, perms: Record<IrisCapability, boolean> = ALL_ON): IrisPermissions {
  const of = (categories: IrisCategory[]): IrisAccess =>
    categories
      .map((c): IrisAccess => {
        const d = evaluate(c, p, perms).decision;
        return d === 'deny' ? 'block' : d === 'confirm' ? 'ask' : 'allow';
      })
      .reduce(stricter, 'allow');
  const network: IrisAccess = !p.enabled || !p.allowNetworkAccess ? 'block' : p.askDownload ? 'ask' : 'allow';
  return {
    ...(Object.fromEntries(CUSTOM_CATEGORIES.map(([cap, categories]) => [cap, of(categories)])) as Record<'read_files' | 'write_files' | 'run_commands' | 'ui_toggles' | 'system_settings', IrisAccess>),
    network_access: network,
    model_downloads: network,
    voice_wake: !p.enabled || !p.allowVoiceWake ? 'block' : p.askWake ? 'ask' : 'allow',
  };
}

/** Whether going from `before` to `after` gives Iris anything more (then the password is asked). */
export function widens(before: IrisPolicy, after: IrisPolicy, perms: Record<IrisCapability, boolean> = ALL_ON): boolean {
  if (after.enabled && !before.enabled) return true;
  // handing the rules over from the level to the user is itself a lowering
  if (after.origin === 'custom-policy' && before.origin !== 'custom-policy') return true;
  const a = accessOf(before, perms);
  const b = accessOf(after, perms);
  return IRIS_CUSTOM_CAPS.some((cap) => IRIS_ACCESS.indexOf(b[cap]) > IRIS_ACCESS.indexOf(a[cap]));
}

/** How file tools are confined: with your own rules, always to the home folder, away from keys. */
export const confinement = (p: IrisPolicy): number => (p.origin === 'custom-policy' ? Math.max(1, p.securityLevel) : p.securityLevel);

/**
 * `text`: the policy file's contents; null when it doesn't exist; undefined when it exists
 * but can't be read. A file that can't be read or understood turns Iris off (never "assume
 * the best"). Without a file, the level in force decides.
 */
export function loadPolicy(text: string | null | undefined, level: number, customText: string | null | undefined): LoadedPolicy {
  // the same care with the user's file: unreadable or damaged turns Iris off
  const custom = customText === null ? null : customText === undefined ? undefined : (parseCustom(customText) ?? undefined);
  if (custom === undefined) return { policy: defaultPolicy(5), source: 'invalid', custom: null };
  const parsed = typeof text === 'string' ? parsePolicy(text) : null;
  if (custom && !custom.followSecurityLevel) {
    return { policy: customPolicy(custom.capabilities, parsed?.securityLevel ?? level), source: 'file', custom };
  }
  if (text === null) return { policy: defaultPolicy(level), source: 'default', custom };
  return parsed ? { policy: parsed, source: 'file', custom } : { policy: defaultPolicy(5), source: 'invalid', custom };
}

/** The switch in Settings → Iris AI that covers a category (none: the level alone decides). */
export function capabilityOf(c: IrisCategory): IrisCapability | null {
  switch (c) {
    case 'ui_toggle':
    case 'system_setting':
      return 'settings';
    case 'file_read':
      return 'readFiles';
    case 'file_write':
    case 'file_delete':
      return 'writeFiles';
    case 'shell_exec':
      return 'terminal';
    default:
      return null;
  }
}

export type Decision = { decision: 'allow' | 'confirm' } | { decision: 'deny'; reason: 'disabled' | 'level' | 'custom' | 'capability' };

/**
 * What the apps' records and software installs are held to. lithe-security's table has no
 * rows for these (the root helper stays as it is), so the level decides here: allowed up to
 * Standard (2), where changes are asked about; from level 3 on, none. A file naming one of
 * them directly is honoured too. With the user's own permissions the per-app Allow / Ask /
 * Block (settings.iris.apps) is what decides, whatever the level's number.
 */
const APP_CATEGORIES: IrisCategory[] = ['app_read', 'app_write', 'app_install'];
export const isAppCategory = (c: IrisCategory): boolean => APP_CATEGORIES.includes(c);

const levelAllows = (p: IrisPolicy, c: IrisCategory) =>
  p.allowedToolCategories.includes('*') || p.allowedToolCategories.includes(c) || (isAppCategory(c) && (p.origin === 'custom-policy' || p.securityLevel <= 2));

/**
 * Whether a tool of category `c` may run. `destructive`: it overwrites something or touches a
 * file that runs by itself later. Above level 0 those, and every shell command, are asked
 * about even where the policy file doesn't require it (a command can delete anything).
 * With the user's own permissions, "Allow" means allow; and the four older switches in
 * Settings, which only narrow a level, don't apply.
 */
export function evaluate(c: IrisCategory, p: IrisPolicy, perms: Record<IrisCapability, boolean>, destructive = false): Decision {
  if (!p.enabled) return { decision: 'deny', reason: 'disabled' };
  // reading the level, a temperature or a sum changes nothing
  if (c === 'info') return { decision: 'allow' };
  const own = p.origin === 'custom-policy';
  if (!levelAllows(p, c)) return { decision: 'deny', reason: own ? 'custom' : 'level' };
  const cap = own ? null : capabilityOf(c);
  if (cap && !perms[cap]) return { decision: 'deny', reason: 'capability' };
  const ask =
    p.requireUserConfirmation.includes(c) ||
    (!own && p.securityLevel > 0 && (destructive || c === 'shell_exec')) ||
    // changing an app's records, or installing software, is asked about from Standard on
    (!own && p.securityLevel >= 2 && (c === 'app_write' || c === 'app_install')) ||
    (!own && p.securityLevel === 1 && c === 'app_install');
  return { decision: ask ? 'confirm' : 'allow' };
}

const CATEGORIES_OF: Record<IrisCapability, IrisCategory[]> = {
  settings: ['ui_toggle', 'system_setting'],
  readFiles: ['file_read'],
  writeFiles: ['file_write', 'file_delete'],
  terminal: ['shell_exec'],
};

/** What the level leaves of each switch: blocked, allowed with questions, or allowed. */
export function capabilityStates(p: IrisPolicy): Record<IrisCapability, IrisCapState> {
  const on = { settings: true, readFiles: true, writeFiles: true, terminal: true };
  return Object.fromEntries(
    IRIS_CAPABILITIES.map((cap) => {
      const results = CATEGORIES_OF[cap].map((c) => evaluate(c, p, on).decision);
      return [cap, results.every((r) => r === 'deny') ? 'blocked' : results.includes('confirm') ? 'confirm' : 'allowed'];
    })
  ) as Record<IrisCapability, IrisCapState>;
}
