import { IRIS_ACCENT_NAMES, IRIS_DESKTOP_SETTINGS, IRIS_MEDIA, IRIS_METRICS, IRIS_POWER_PROFILES, IRIS_SERVICES, IRIS_SWITCHES, IRIS_TEXT_SCALES, type IrisCapability, type IrisCategory, type IrisPolicy, type IrisToolCall } from '../../../shared/iris';
import { APP_INTENTS, intentClass, type AppAccessMap, type GraphApp, type IntentVerb } from '../../../shared/graph';
import { accessOf, evaluate } from './policy';
import type { RegistryItem } from './pulse/registry';
import { validCall } from './tools';

/**
 * The tools a model is told about (OpenAI "function calling", which llama-server speaks with
 * --jinja), and turning what it asks for into a checked IrisToolCall. A model is only told
 * about what the security level and the switches leave; whatever it asks for goes through the
 * same checks as everything else.
 */

interface ToolDef {
  name: string;
  /** Offered only if one of these may run. */
  needs: IrisCategory[];
  description: string;
  properties: Record<string, object>;
  required: string[];
}

const text = (description: string) => ({ type: 'string', description });
const oneOfText = (values: readonly string[]) => ({ type: 'string', enum: values });

const TOOLS: ToolDef[] = [
  {
    name: 'set_switch',
    needs: ['ui_toggle', 'system_setting', 'volume'],
    description: 'Turn a system switch on or off. For the theme: switch "dark_mode" with state on is dark mode, "light_mode" with state on is light mode.',
    properties: { switch: oneOfText([...IRIS_SWITCHES, 'dark_mode', 'light_mode']), state: oneOfText(['on', 'off', 'toggle']) },
    required: ['switch', 'state'],
  },
  { name: 'set_volume', needs: ['volume'], description: 'Set the sound volume.', properties: { percent: { type: 'integer', minimum: 0, maximum: 150 } }, required: ['percent'] },
  { name: 'set_brightness', needs: ['brightness'], description: 'Set the screen brightness.', properties: { percent: { type: 'integer', minimum: 1, maximum: 100 } }, required: ['percent'] },
  { name: 'media_control', needs: ['media'], description: 'Control music or video playback.', properties: { command: oneOfText(IRIS_MEDIA) }, required: ['command'] },
  { name: 'open_app', needs: ['app_launch'], description: 'Open an installed application.', properties: { name: text('The application’s name') }, required: ['name'] },
  { name: 'open_settings', needs: ['app_launch'], description: 'Open a page of the Settings app.', properties: { topic: text('What the page is about') }, required: ['topic'] },
  { name: 'system_info', needs: ['info'], description: 'Read the security level or a hardware measurement.', properties: { what: oneOfText([...IRIS_METRICS, 'security']) }, required: ['what'] },
  { name: 'set_timer', needs: ['info'], description: 'Start a timer.', properties: { seconds: { type: 'integer', minimum: 1, maximum: 86400 } }, required: ['seconds'] },
  { name: 'cancel_timers', needs: ['info'], description: 'Cancel every timer and alarm.', properties: {}, required: [] },
  { name: 'read_file', needs: ['file_read'], description: 'Read a text file in the user’s home folder.', properties: { path: text('Path, relative to the home folder') }, required: ['path'] },
  {
    name: 'write_file',
    needs: ['file_write'],
    description:
      'Create or replace a text file in the user’s home folder. Give the whole new content, written out as it will be stored: the file is never run through a shell, so $(...), backticks and $VARIABLES are saved literally. ' +
      'To put a command’s output in a file, run the command first with run_command, read what it printed, then write that text.',
    properties: { path: text('Path, relative to the home folder'), content: text('The file’s complete content, as plain text with every value already filled in: no $(...), no backticks, no $VARIABLES') },
    required: ['path', 'content'],
  },
  { name: 'delete_file', needs: ['file_delete'], description: 'Move a file to the Trash. A name without its extension is fine ("Success" finds Success.txt); if several files fit, the tool lists them.', properties: { path: text('Path, relative to the home folder') }, required: ['path'] },
  {
    name: 'list_files',
    needs: ['file_read'],
    description: 'List the files and folders in a folder of the user’s home. Use it to find the exact name of a file before moving, renaming or deleting it.',
    properties: { path: text('Folder, relative to the home folder (for example "Documents" or "~")') },
    required: ['path'],
  },
  {
    name: 'move_file',
    // (a move takes a file from where it was, like deleting it: see categoryOf in tools.ts)
    needs: ['file_delete'],
    description:
      'Move or rename a file or folder in the user’s home. It never overwrites. "from" may leave out the extension ("Success" finds Success.txt). "to" is the new path; when it is an existing folder or ends with "/", the file goes inside it keeping its name; a new name without an extension keeps the old one. ' +
      'Do the move yourself with this tool; never tell the user to type mv in a terminal.',
    properties: { from: text('Current path, relative to the home folder'), to: text('New path or destination folder, relative to the home folder') },
    required: ['from', 'to'],
  },
  {
    name: 'screen_context',
    needs: ['app_read'],
    description: 'What the user is looking at: the app and window in front, the open document and the text selected, when the app reports them. Use it for "summarize this", "add this to my tasks" and similar.',
    properties: {},
    required: [],
  },
  {
    name: 'store_search',
    needs: ['app_read'],
    description: 'Search the App Store (LitheOS apps, Debian packages and Flatpak) for software.',
    properties: { query: text('What to look for') },
    required: ['query'],
  },
  {
    name: 'store_install',
    needs: ['app_install'],
    description: 'Install an app from the App Store. Search first and use the exact package name and source it returns. The user is asked to approve it.',
    properties: { package: text('The package name (or Flatpak id) from the search'), source: oneOfText(['lithe', 'apt', 'flatpak', 'edition']) },
    required: ['package', 'source'],
  },
  {
    name: 'store_remove',
    needs: ['app_install'],
    description: 'Uninstall an app. Its data stays unless purge_data is true (only when the user asked to delete the data too). Core system apps can’t be removed.',
    properties: { package: text('The package name (or Flatpak id)'), source: oneOfText(['lithe', 'apt', 'flatpak', 'edition']), purge_data: { type: 'boolean' } },
    required: ['package', 'source'],
  },
  {
    name: 'run_command',
    needs: ['shell_exec'],
    description:
      'Run a shell command as the user, in the home folder. There is no terminal to type a password into: never use sudo (it always fails here). Prefer the dedicated tools to commands.',
    properties: { command: text('The bash command') },
    required: ['command'],
  },
  {
    name: 'get_desktop_settings',
    needs: ['info'],
    description: 'Read the desktop settings as they are right now: theme, accent colour, keyboard layout, text size, power profile, night light, do not disturb, volume, brightness. Use it before changing a setting back, or when unsure of the current value.',
    properties: {},
    required: [],
  },
  {
    name: 'set_desktop_setting',
    needs: ['ui_toggle', 'system_setting'],
    description:
      'Change a desktop setting directly (no Settings window, no root). accent: the accent colour. keyboard: the keyboard layout as an xkb code, optionally with a variant after a colon ("es", "us", "gb", "es:cat"); it applies at once and is kept. ' +
      'text_scale: the text size (0.9, 1, 1.15 or 1.3). power_profile: power-saver, balanced or performance. For the theme use set_switch, for volume set_volume, for night light set_switch.',
    properties: {
      setting: oneOfText(IRIS_DESKTOP_SETTINGS),
      value: { type: 'string', description: `accent: ${IRIS_ACCENT_NAMES.join(', ')}. keyboard: layout code such as es, us, gb, es:cat. text_scale: ${IRIS_TEXT_SCALES.join(', ')}. power_profile: ${IRIS_POWER_PROFILES.join(', ')}.` },
    },
    required: ['setting', 'value'],
  },
  { name: 'restart_service', needs: ['system_setting'], description: 'Restart a system service.', properties: { service: oneOfText(IRIS_SERVICES) }, required: ['service'] },
];

/** The installed apps and the user's Allow / Ask / Block for each (absent: no app tools are offered). */
export interface AppsView {
  access: AppAccessMap;
  active: GraphApp[];
}

const INTENT_HELP: Record<IntentVerb, string> = {
  open: 'open (target: the note path or task id, or a file path for preview)',
  search: 'search (target: the words to look for)',
  create: 'create (target: the title; content: the text; options.due: YYYY-MM-DD, options.flagged: true)',
  summarize: 'summarize (target: an id or path, or nothing for the app’s overview)',
};

/** What an app's tools may do now: the level's say, then its own switch. */
function usableApps(policy: IrisPolicy, apps: AppsView | undefined): { app: GraphApp; verbs: IntentVerb[] }[] {
  if (!apps) return [];
  const all = { settings: true, readFiles: true, writeFiles: true, terminal: true };
  return apps.active
    .filter((a) => apps.access[a] !== 'block' && a !== 'store')
    .map((app) => ({
      app,
      verbs: APP_INTENTS[app].filter((v) => {
        const cls = intentClass(v);
        return evaluate(cls === 'read' ? 'app_read' : cls === 'write' ? 'app_write' : 'app_launch', policy, all).decision !== 'deny';
      }),
    }))
    .filter((a) => a.verbs.length > 0);
}

export function modelTools(policy: IrisPolicy, perms: Record<IrisCapability, boolean>, apps?: AppsView): object[] {
  const storeOk = !!apps && apps.active.includes('store') && apps.access.store !== 'block';
  const tools = TOOLS.filter((t) => {
    if (t.name.startsWith('store_') || t.name === 'screen_context') return !!apps && (t.name === 'screen_context' || storeOk) && t.needs.some((c) => evaluate(c, policy, { settings: true, readFiles: true, writeFiles: true, terminal: true }).decision !== 'deny');
    return t.needs.some((c) => evaluate(c, policy, perms).decision !== 'deny');
  }).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: { type: 'object', properties: t.properties, required: t.required } },
  }));
  const usable = usableApps(policy, apps);
  if (usable.length) {
    const verbs = [...new Set(usable.flatMap((u) => u.verbs))];
    tools.push({
      type: 'function',
      function: {
        name: 'app_intent',
        description:
          'Ask one of the LitheOS apps for something: ' +
          usable.map((u) => `${u.app}: ${u.verbs.map((v) => INTENT_HELP[v]).join('; ')}`).join(' | ') +
          '. Use it for notes, tasks, system activity (monitor: which app uses the most memory or video memory) and files shown in Preview. Several calls can be chained in one answer.',
        parameters: {
          type: 'object',
          properties: {
            app: oneOfText(usable.map((u) => u.app)),
            verb: oneOfText(verbs),
            target: text('See the verbs above'),
            content: text('The text of what to create'),
            due: text('For tasks: due date, YYYY-MM-DD'),
            flagged: { type: 'boolean', description: 'For tasks: flag it' },
          },
          required: ['app', 'verb'],
        },
      },
    });
  }
  return tools;
}

const ACCESS_WORD = { allow: 'Allow', ask: 'Ask (needs the user’s confirmation each time)', block: 'Block' } as const;
const PERMISSION_ROWS: [string, 'read_files' | 'write_files' | 'run_commands' | 'network_access' | 'ui_toggles' | 'system_settings', string][] = [
  ['readFiles', 'read_files', 'read_file, list_files'],
  ['writeFiles', 'write_files', 'write_file, move_file (moves and renames), delete_file'],
  ['runCommands', 'run_commands', 'run_command'],
  ['network', 'network_access', 'downloads and web access'],
  ['interface', 'ui_toggles', 'set_switch (dark mode, Wi-Fi, Bluetooth, night light...), set_volume, set_brightness, media_control, open_app, set_desktop_setting for accent and text size'],
  ['systemSettings', 'system_settings', 'open_settings, restart_service, set_desktop_setting for keyboard layout and power profile'],
];

/**
 * The "Current Permissions" part of the system prompt, from the live policy: what the user
 * (or the security level) lets Iris do right now. Built again for every request, so a
 * change in Settings shows at once. The tools offered with the request match it.
 */
export function permissionsPrompt(policy: IrisPolicy, perms: Record<IrisCapability, boolean>, apps?: AppsView): string {
  const access = accessOf(policy, perms);
  const own = policy.origin === 'custom-policy';
  const lines = [
    '## Current Permissions',
    policy.enabled
      ? own
        ? 'followsSecurityLevel: false (the user set these permissions themselves).'
        : `followsSecurityLevel: true (security level ${policy.securityLevel} decides).`
      : 'Iris is switched off by the security level: every permission is Block.',
    ...PERMISSION_ROWS.map(([name, key, tools]) => `- ${name}: ${ACCESS_WORD[access[key]]} (${tools})`),
    ...(apps
      ? apps.active.map((a) => `- app ${a}: ${ACCESS_WORD[apps.access[a]]} (${a === 'store' ? 'store_search, store_install, store_remove' : `app_intent with app "${a}"`})`)
      : []),
    'When the user asks what you may do or which permissions you have, answer from this list, exactly. Allow: do it. Ask: call the tool anyway; LitheOS shows the user an approval card. Block: say it is blocked and where to change it (Settings → Iris AI → Permissions); do not call it.',
    'The functions given with each request are exactly what you may call now. When a request has several steps (for example switching to dark mode and creating a file), call every needed function, one after another, and do not refuse what is listed here as Allow or Ask.',
  ];
  return lines.join('\n');
}

export type Finder = (name: string, kind: 'app' | 'panel') => RegistryItem | null;

/** What a model asked for, as a call the runner understands; null: unknown or malformed. */
export function toCall(name: string, argumentsJson: string, find: Finder): IrisToolCall | null {
  let a: Record<string, unknown>;
  try {
    const parsed = JSON.parse(argumentsJson || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    a = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const raw = ((): Record<string, unknown> | null => {
    switch (name) {
      case 'set_switch': {
        // the theme has one switch ("dark"); a model may name either mode: "light_mode on" is dark off
        const light = a.switch === 'light_mode' || a.switch === 'light';
        const target = light || a.switch === 'dark_mode' || a.switch === 'theme' ? 'dark' : a.switch;
        const on = a.state === 'on' ? true : a.state === 'off' ? false : null;
        return { tool: 'switch', target, value: a.state === 'toggle' ? 'toggle' : on === null ? null : light ? !on : on };
      }
      case 'set_volume':
        return { tool: 'volume', percent: Number(a.percent), relative: false };
      case 'set_brightness':
        return { tool: 'brightness', percent: Number(a.percent), relative: false };
      case 'media_control':
        return { tool: 'media', command: a.command };
      case 'open_app':
      case 'open_settings': {
        const wanted = name === 'open_app' ? a.name : a.topic;
        if (typeof wanted !== 'string' || wanted.length > 80) return null;
        const item = find(wanted, name === 'open_app' ? 'app' : 'panel');
        if (!item) return null;
        return item.kind === 'app' ? { tool: 'app.launch', appId: item.id } : { tool: 'settings.open', page: item.id, anchor: item.anchor, name: item.name };
      }
      case 'system_info':
        return a.what === 'security' ? { tool: 'security.status' } : { tool: 'telemetry', metric: a.what };
      case 'set_timer':
        return { tool: 'timer.set', seconds: Number(a.seconds) };
      case 'cancel_timers':
        return { tool: 'timer.cancel' };
      case 'read_file':
        return { tool: 'file.read', path: a.path };
      case 'write_file':
        return { tool: 'file.write', path: a.path, content: a.content };
      case 'delete_file':
        return { tool: 'file.delete', path: a.path };
      case 'list_files':
        return { tool: 'file.list', path: a.path };
      case 'move_file':
        return { tool: 'file.move', from: a.from, to: a.to };
      case 'screen_context':
        return { tool: 'screen.context' };
      case 'store_search':
        return { tool: 'store.search', query: a.query };
      case 'store_install':
        return { tool: 'store.install', packageName: a.package, source: a.source };
      case 'store_remove':
        return { tool: 'store.remove', packageName: a.package, source: a.source, purgeData: a.purge_data === true };
      case 'app_intent': {
        const options: Record<string, string> = {};
        if (typeof a.due === 'string' && a.due) options.due = a.due;
        if (a.flagged === true || a.flagged === 'true') options.flagged = 'true';
        return {
          tool: 'app.intent',
          app: a.app,
          verb: a.verb,
          ...(typeof a.target === 'string' ? { target: a.target } : {}),
          ...(typeof a.content === 'string' ? { content: a.content } : {}),
          ...(Object.keys(options).length ? { options } : {}),
        };
      }
      case 'run_command':
        return { tool: 'shell.exec', command: a.command };
      case 'restart_service':
        return { tool: 'service.restart', service: a.service };
      case 'get_desktop_settings':
        return { tool: 'desktop.get' };
      case 'set_desktop_setting':
        return { tool: 'desktop.set', setting: a.setting, value: typeof a.value === 'string' ? a.value.trim().toLowerCase() : a.value };
      default:
        return null;
    }
  })();
  return raw ? validCall(raw) : null;
}
