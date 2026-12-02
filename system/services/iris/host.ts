import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, statfsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IrisMetric } from '../../../shared/iris';
import type { AccentChoice } from '../../../shared/settingsSchema';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { childEnv, DATA_HOME, HOME, useFakes } from '../../env';
import { adminHelper } from '../admin';
import { getApp, launchApp, listApps } from '../apps';
import { getAudioState, setOutputMuted, setOutputVolume } from '../audio';
import { getBluetoothState, setBluetoothPowered } from '../bluetooth';
import { getPlaces, isProtectedPath } from '../files/drives';
import { trashItem } from '../files/trash';
import { readGpus } from '../graphics/telemetry';
import { getMedia, mediaCommand } from '../media';
import { getNetworkState, setWifiEnabled } from '../network';
import { notify } from '../notifications';
import { getPowerProfile, getPowerState, setPowerProfile, setScreenBrightness } from '../power';
import { getSecurity } from '../security';
import { getSettings, updateSettings } from '../settings';
import type { RegistryItem } from './pulse/registry';
import type { Telemetry, ToolHost } from './tools';

/** What Iris's tools do on this computer: each one through the service that owns it. */

declare const __LITHE_SETTINGS_PANELS__: { page: string; anchor?: string; label: string; kw?: string }[];

/** Pulse's registry: the apps shown in the launcher, and Settings' pages and rows. */
export function registryItems(): RegistryItem[] {
  const lang = getSettings().language;
  const words = (key: string) => translate(lang, key as TranslationKey).split(',').map((w) => w.trim()).filter(Boolean);
  const apps: RegistryItem[] = listApps().map((a) => ({
    kind: 'app',
    id: a.id,
    name: a.name,
    names: [a.name],
    // "lithe:terminal", "org.gimp.GIMP.desktop": the last part of the id is a name people know
    keywords: [...a.keywords, a.genericName, a.id.replace(/\.desktop$/, '').split(/[:.]/).pop() ?? ''].filter(Boolean),
  }));
  const panels: RegistryItem[] = __LITHE_SETTINGS_PANELS__.map((p) => ({
    kind: 'panel',
    id: p.page,
    anchor: p.anchor,
    name: translate(lang, p.label as TranslationKey),
    // the English name works in every language
    names: [...new Set([translate(lang, p.label as TranslationKey), translate('en', p.label as TranslationKey)])],
    keywords: p.kw ? [...new Set([...words(p.kw), ...translate('en', p.kw as TranslationKey).split(',').map((w) => w.trim())])] : [],
  }));
  return [...apps, ...panels];
}

const read = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
};

/** The processor's temperature from its hwmon sensor. */
function cpuTemperature(): number | null {
  const base = '/sys/class/hwmon';
  try {
    for (const h of readdirSync(base)) {
      if (!/^(coretemp|k10temp|zenpower|cpu_thermal)$/.test(read(path.join(base, h, 'name')) ?? '')) continue;
      const v = Number(read(path.join(base, h, 'temp1_input')));
      if (v > 0) return v / 1000;
    }
  } catch {
    // no sensors (a virtual machine)
  }
  return null;
}

async function telemetry(metric: IrisMetric): Promise<Telemetry | null> {
  switch (metric) {
    case 'cpuTemp': {
      const v = useFakes ? 52 : cpuTemperature();
      return v === null ? null : { kind: 'celsius', value: v };
    }
    case 'gpuTemp': {
      const g = (await readGpus()).find((x) => x.temperature !== null);
      return g ? { kind: 'celsius', value: g.temperature! } : null;
    }
    case 'vram': {
      const g = (await readGpus()).find((x) => x.vramTotal && x.vramUsed !== null);
      return g ? { kind: 'bytes', free: g.vramTotal! - g.vramUsed!, total: g.vramTotal! } : null;
    }
    case 'battery': {
      const b = getPowerState().battery;
      return b ? { kind: 'battery', percent: b.percent, charging: b.charging } : null;
    }
    case 'ram': {
      const available = /MemAvailable:\s+(\d+)/.exec(read('/proc/meminfo') ?? '')?.[1];
      return { kind: 'bytes', free: available ? Number(available) * 1024 : os.freemem(), total: os.totalmem() };
    }
    case 'disk':
      try {
        const s = statfsSync(HOME);
        return { kind: 'bytes', free: s.bavail * s.bsize, total: s.blocks * s.bsize };
      } catch {
        return null;
      }
  }
}

const SHELL_TIMEOUT = 60_000;
const SHELL_OUTPUT = 64 * 1024;

/** A command as the user, in the home folder. Its whole process group ends after a minute. */
function shell(command: string): Promise<{ code: number | null; output: string }> {
  // development fakes never run anything
  if (useFakes) return Promise.resolve({ code: 0, output: `(test mode) would run: ${command}` });
  return new Promise((resolve) => {
    let output = '';
    const child = spawn('bash', ['-c', command], { cwd: HOME, env: childEnv(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (d: Buffer) => {
      if (output.length < SHELL_OUTPUT) output = (output + d.toString()).slice(0, SHELL_OUTPUT);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, SHELL_TIMEOUT);
    const end = (code: number | null) => {
      clearTimeout(timer);
      resolve({ code, output });
    };
    child.on('error', () => end(null));
    // 'exit', not 'close': a program it left running keeps the pipes open
    child.on('exit', (code) => setTimeout(() => end(code), 100));
  });
}

export const systemHost: ToolHost = {
  switchState(target) {
    const s = getSettings();
    switch (target) {
      case 'wifi': {
        const n = getNetworkState();
        return n.wifiAvailable ? n.wifiEnabled : null;
      }
      case 'bluetooth': {
        const b = getBluetoothState();
        return b.available ? b.powered : null;
      }
      case 'dark':
        return s.theme === 'dark';
      case 'nightlight':
        return s.display.nightLight.enabled;
      case 'dnd':
        return s.notifications.dnd;
      case 'gaming':
        return s.gaming.auto;
      case 'mute': {
        const a = getAudioState();
        return a.available ? a.muted : null;
      }
    }
  },
  async setSwitch(target, on) {
    switch (target) {
      case 'wifi':
        await setWifiEnabled(on);
        return true;
      case 'bluetooth':
        await setBluetoothPowered(on);
        return true;
      case 'dark':
        // choosing by hand ends "automatic by sunrise and sunset", like the Settings switch
        updateSettings({ theme: on ? 'dark' : 'light', themeMode: 'manual' });
        // only a success if the theme really is what was asked
        return getSettings().theme === (on ? 'dark' : 'light');
      case 'nightlight':
        updateSettings({ display: { nightLight: { enabled: on } } });
        return true;
      case 'dnd':
        updateSettings({ notifications: { dnd: on } });
        return true;
      case 'gaming':
        updateSettings({ gaming: { auto: on } });
        return true;
      case 'mute':
        setOutputMuted(on);
        return true;
    }
  },
  nightLightScheduled: () => getSettings().display.nightLight.schedule !== 'always',
  getLevel(kind) {
    if (kind === 'brightness') return getPowerState().brightness;
    const a = getAudioState();
    return a.available ? a.volume : null;
  },
  setLevel(kind, value) {
    if (kind === 'volume') return setOutputVolume(value);
    const v = Math.min(1, Math.max(0.02, value));
    setScreenBrightness(v);
    return v;
  },
  async media(command) {
    const m = getMedia();
    if (!m) return 'nothing';
    // MPRIS here has one button for both: press it only if that changes the right way
    if (command === 'play' || command === 'pause') {
      if (m.playing === (command === 'play')) return 'done';
      return (await mediaCommand('PlayPause')) ? 'done' : 'failed';
    }
    return (await mediaCommand(command === 'next' ? 'Next' : 'Previous')) ? 'done' : 'failed';
  },
  appName: (id) => getApp(id)?.name ?? null,
  launchApp: async (id) => (await launchApp(id)).ok,
  openSettings: async (page, anchor) => (await launchApp('lithe:settings', [anchor ? `${page}#${anchor}` : page])).ok,
  securityLevel: () => getSecurity().level ?? getSecurity().saved,
  telemetry,
  notify: (title, body) => {
    notify('Iris', 0, '', title, body, [], {}, 0);
  },
  trash(file) {
    try {
      trashItem(file);
      return true;
    } catch (e) {
      console.error('[iris] cannot trash', file, (e as Error).message);
      return false;
    }
  },
  isProtected: (file) => isProtectedPath(file, path.join(DATA_HOME, 'Trash')) || Object.values(getPlaces()).includes(file),
  shell,
  restartService: (service) => adminHelper(['service', 'restart', service], 'admin.reason.iris'),
  snapshot() {
    const s = getSettings();
    const a = getAudioState();
    const p = getPowerState();
    const accent = s.accent === 'graphite' ? 'slate' : s.accent === '#2aa5a0' ? 'teal' : s.accent;
    const kb = s.keyboard?.layouts[0];
    const out: Record<string, string> = {
      theme: s.theme,
      accent,
      keyboard: kb ? `${kb.layout}${kb.variant ? `:${kb.variant}` : ''}` : 'system default',
      text_scale: String(s.appearance.fontScale),
      night_light: s.display.nightLight.enabled ? 'on' : 'off',
      do_not_disturb: s.notifications.dnd ? 'on' : 'off',
    };
    const profile = getPowerProfile();
    if (profile) out.power_profile = profile;
    if (a.available) out.volume = `${Math.round(a.volume * 100)}%${a.muted ? ' (muted)' : ''}`;
    if (p.brightness !== null && p.brightness !== undefined) out.brightness = `${Math.round(p.brightness * 100)}%`;
    return out;
  },
  async setDesktop(setting, value) {
    switch (setting) {
      case 'accent': {
        // GNOME's names; ours has graphite for slate and no teal preset
        const accent = value === 'slate' ? 'graphite' : value === 'teal' ? '#2aa5a0' : value;
        updateSettings({ accent: accent as AccentChoice });
        return getSettings().accent === accent;
      }
      case 'keyboard': {
        const [layout = '', variant = ''] = value.split(':');
        updateSettings({ keyboard: { layouts: [{ layout, variant }] } });
        const now = getSettings().keyboard?.layouts[0];
        return now?.layout === layout && now.variant === variant;
      }
      case 'text_scale':
        updateSettings({ appearance: { fontScale: Number(value) as 1 } });
        return getSettings().appearance.fontScale === Number(value);
      case 'power_profile':
        return setPowerProfile(value);
    }
  },
};
