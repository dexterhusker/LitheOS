import { app } from 'electron';
import { readFileSync, readlinkSync, statfsSync, watch } from 'node:fs';
import os from 'node:os';
import { translate } from '../../../shared/i18n';
import type { SystemInfo, XkbLayout } from '../../../shared/ipc';
import { run, useFakes } from '../../env';
import { handle, isStr, on, topic } from '../../hub';
import { allAppWindows } from '../../apps/appWindow';
import { showDialog } from '../../surfaces/popups';
import { adminHelper, runAsAdmin } from '../admin';
import { sudoRestricted } from '../security';
import { getSettings } from '../settings';

/**
 * Settings' system pages (screens are services/display): restarting LitheOS (graphics settings),
 * hardware information (About), keyboard layouts (the XKB list) and the time zone.
 */

const timeZone = topic<string>('system:timeZone', Intl.DateTimeFormat().resolvedOptions().timeZone);

/**
 * Restart LitheOS (graphics acceleration is chosen when it starts). Other programs keep running, but our own app windows
 * (Files, Terminal, Text Editor) live in this process: unsaved text stops the restart, and
 * open windows are only closed after asking.
 */
let restarting = false;
export async function restartShell(): Promise<void> {
  if (restarting) return;
  restarting = true;
  try {
    const lang = getSettings().language;
    const wins = allAppWindows();
    const edited = wins.find((w) => w.edited);
    if (edited) {
      await showDialog({
        kind: 'info',
        title: translate(lang, 'restart.unsaved.title'),
        message: translate(lang, 'restart.unsaved.message'),
      });
      edited.win.show();
      edited.win.focus();
      return;
    }
    if (wins.some((w) => w.appId !== 'settings')) {
      const ok = await showDialog({
        kind: 'confirm',
        title: translate(lang, 'restart.confirm.title'),
        message: translate(lang, 'restart.confirm.message'),
        confirmLabel: translate(lang, 'settings.display.restart'),
      });
      if (!ok) return;
    }
    // The session script restarts LitheOS when it exits; outside it (development), relaunch.
    if (process.env.LITHE_SESSION !== '1') app.relaunch();
    app.exit(0);
  } finally {
    restarting = false;
  }
}

// ------------------------------------------------------------------ About

async function graphics(): Promise<string> {
  const out = await run('lspci', ['-mm'], 3000);
  const line = out?.split('\n').find((l) => /"(VGA compatible controller|3D controller|Display controller)"/.test(l));
  if (line) {
    const parts = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    if (parts.length >= 3) return `${parts[1]} ${parts[2]}`.trim();
  }
  try {
    const v = readFileSync('/sys/class/drm/card0/device/vendor', 'utf8').trim();
    const d = readFileSync('/sys/class/drm/card0/device/device', 'utf8').trim();
    return `${v}:${d}`;
  } catch {
    return '';
  }
}

/** Chromium composites with the GPU (not blocklisted, driver works). */
export const gpuAccelerated = () => String(app.getGPUFeatureStatus().gpu_compositing ?? '').startsWith('enabled');

async function info(): Promise<SystemInfo> {
  let base = 'Debian';
  try {
    base = /^PRETTY_NAME="(.*)"$/m.exec(readFileSync('/etc/os-release', 'utf8'))?.[1] ?? base;
  } catch {
    base = os.type();
  }
  let disk = { total: 0, free: 0 };
  try {
    const st = statfsSync(process.platform === 'win32' ? 'C:\\' : '/');
    disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
  } catch {
    // unknown
  }
  const cpus = os.cpus();
  return {
    version: app.getVersion(),
    base,
    kernel: `${os.type()} ${os.release()}`,
    hostname: os.hostname(),
    cpu: (cpus[0]?.model ?? '').replace(/\s+/g, ' ').trim(),
    cores: cpus.length,
    memory: os.totalmem(),
    graphics: await graphics(),
    acceleration: gpuAccelerated() ? 'hardware' : 'software',
    disk,
  };
}

// ------------------------------------------------------------------ keyboard layouts

let layoutsCache: XkbLayout[] | null = null;

/** Layouts and their variants from the XKB rules list (evdev.lst). */
export function parseXkbList(text: string): XkbLayout[] {
  const out: XkbLayout[] = [];
  let section = '';
  for (const line of text.split('\n')) {
    const head = /^! (\w+)/.exec(line);
    if (head) {
      section = head[1]!;
      continue;
    }
    if (section === 'layout') {
      const m = /^\s+(\S+)\s+(.+)$/.exec(line);
      if (m) out.push({ layout: m[1]!, variant: '', description: m[2]!.trim() });
    } else if (section === 'variant') {
      const m = /^\s+(\S+)\s+(\S+):\s+(.+)$/.exec(line);
      if (m) out.push({ layout: m[2]!, variant: m[1]!, description: m[3]!.trim() });
    }
  }
  return out;
}

function keyboardLayouts(): XkbLayout[] {
  if (layoutsCache) return layoutsCache;
  for (const f of ['/usr/share/X11/xkb/rules/evdev.lst', '/usr/share/X11/xkb/rules/base.lst']) {
    try {
      layoutsCache = parseXkbList(readFileSync(f, 'utf8'));
      return layoutsCache;
    } catch {
      // try the next one
    }
  }
  // development on Windows: a few common ones
  layoutsCache = [
    { layout: 'us', variant: '', description: 'English (US)' },
    { layout: 'gb', variant: '', description: 'English (UK)' },
    { layout: 'es', variant: '', description: 'Spanish' },
    { layout: 'es', variant: 'cat', description: 'Catalan (Spain, with middle-dot L)' },
  ];
  return layoutsCache;
}

// ------------------------------------------------------------------ time zone

function readTimeZone(): void {
  try {
    const link = readlinkSync('/etc/localtime');
    const zone = /zoneinfo\/(.+)$/.exec(link)?.[1];
    if (zone) timeZone.set(zone);
  } catch {
    // keep Intl's
  }
}

const validZone = (z: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: z });
    return /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)*$/.test(z);
  } catch {
    return false;
  }
};

async function setTimeZone(zone: string) {
  if (!validZone(zone)) return { ok: false as const, error: 'failed' as const };
  // (a security level may leave sudo only LitheOS's helpers)
  const r = sudoRestricted()
    ? await adminHelper(['timezone', zone], 'admin.reason.timezone')
    : await runAsAdmin(['timedatectl', 'set-timezone', zone], 'admin.reason.timezone');
  // fakes don't run the command: show the change anyway
  if (r.ok && useFakes) timeZone.set(zone);
  else readTimeZone();
  return r;
}

// ------------------------------------------------------------------ start

export function startSystem(): void {
  on('system:restartShell', () => void restartShell());
  handle('system:info', () => info());
  handle('system:keyboardLayouts', () => keyboardLayouts());
  handle('system:setTimeZone', (_e, zone) => (isStr(zone, 64) ? setTimeZone(zone) : { ok: false, error: 'failed' }));


  if (process.platform === 'linux') {
    readTimeZone();
    try {
      // timedatectl replaces the /etc/localtime link
      watch('/etc', (_ev, file) => {
        if (file === 'localtime' || file === 'timezone') readTimeZone();
      });
    } catch {
      // can't watch /etc: the zone shown updates when LitheOS restarts
    }
  }
}
