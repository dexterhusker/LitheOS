import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { StartupEntry } from '../../../shared/ipc';
import { localized, readDesktopEntry } from '../apps/desktopEntry';
import { CONFIG_DIR, currentDesktop, DATA_HOME, findExecutable, spawnDetached, useFakes } from '../../env';
import { handle, isBool, isNum, isStr, topic } from '../../hub';
import { getSettings } from '../settings';
import { getApp, launchApp } from '../apps';

/**
 * Settings → Apps → Startup: programs that start with the session (XDG autostart:
 * /etc/xdg/autostart and ~/.config/autostart). Turning one off writes a copy with Hidden=true
 * in the user's folder (the freedesktop way, which other desktops honour too); LitheOS starts
 * the enabled ones once per session, after an optional delay. LitheOS starts the VM guest
 * tools and its session parts itself, so those entries are left to it.
 */

const USER_DIR = path.join(CONFIG_DIR, '..', 'autostart');
/** Where installed apps' .desktop files are (adding an app as a startup program copies it). */
const DIRS_APPS = ['/usr/share/applications', '/usr/local/share/applications', path.join(DATA_HOME, 'applications')];
const DIRS = ['/etc/xdg/autostart', USER_DIR];
/** Started by LitheOS or lithe-session already (or meant for other desktops' sessions). */
const SKIP = /^(vboxclient|vmware-user|spice-vdagent|xdg-user-dirs|at-spi|gnome-keyring|polkit|pulseaudio|pipewire|org\.gnome|xscreensaver|light-locker|nm-applet|blueman|print-applet|user-dirs-update)/i;

const entries = topic<StartupEntry[]>('startup', []);

let fake: StartupEntry[] = [
  { id: 'syncthing-start.desktop', name: 'Syncthing', comment: 'Sync files between devices', icon: null, enabled: true, delay: 0, system: true, command: 'syncthing serve --no-browser' },
  { id: 'lithe-custom-1.desktop', name: 'Notes', comment: '', icon: null, enabled: false, delay: 5, system: false, command: 'xterm -e nano ~/notes.txt' },
];

function readEntries(): StartupEntry[] {
  if (useFakes) return fake;
  const byId = new Map<string, StartupEntry>();
  const lang = getSettings().language;
  for (const dir of DIRS) {
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.desktop'));
    } catch {
      continue;
    }
    for (const f of files) {
      const e = readDesktopEntry(path.join(dir, f), f);
      if (!e) continue;
      const g = e.group;
      const only = (g.get('OnlyShowIn') ?? '').split(';').filter(Boolean);
      const not = (g.get('NotShowIn') ?? '').split(';').filter(Boolean);
      const desktop = currentDesktop();
      const ours = (only.length === 0 || only.includes(desktop)) && !not.includes(desktop);
      if (!ours || SKIP.test(f)) {
        byId.delete(f);
        continue;
      }
      const sys = byId.get(f);
      const hidden = /^true$/i.test(g.get('Hidden') ?? '') || /^false$/i.test(g.get('X-GNOME-Autostart-enabled') ?? '');
      const app = getApp(f);
      byId.set(f, {
        id: f,
        name: localized(g, 'Name', lang) ?? sys?.name ?? f,
        comment: localized(g, 'Comment', lang) ?? sys?.comment ?? '',
        icon: app?.icon ?? sys?.icon ?? null,
        enabled: !hidden,
        delay: Number(g.get('X-GNOME-Autostart-Delay') ?? g.get('X-Lithe-Delay') ?? 0) || 0,
        system: dir !== USER_DIR || !!sys?.system,
        command: g.get('Exec') ?? sys?.command ?? '',
      });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const refresh = () => entries.set(readEntries());

/** The user's copy of an entry (made from the system's one when needed). */
function userCopy(id: string): string {
  mkdirSync(USER_DIR, { recursive: true });
  const mine = path.join(USER_DIR, id);
  if (!existsSync(mine)) {
    const sys = path.join('/etc/xdg/autostart', id);
    writeFileSync(mine, existsSync(sys) ? readFileSync(sys, 'utf8') : `[Desktop Entry]\nType=Application\nName=${id}\n`);
  }
  return mine;
}

/** Sets (or removes, with null) a key in the [Desktop Entry] group of a file. */
function setKey(file: string, key: string, value: string | null): void {
  const lines = readFileSync(file, 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim() === '[Desktop Entry]');
  let end = lines.findIndex((l, i) => i > start && /^\[/.test(l.trim()));
  if (end < 0) end = lines.length;
  const i = lines.findIndex((l, j) => j > start && j < end && l.split('=')[0]!.trim() === key);
  if (i >= 0) {
    if (value === null) lines.splice(i, 1);
    else lines[i] = `${key}=${value}`;
  } else if (value !== null) lines.splice(start + 1, 0, `${key}=${value}`);
  writeFileSync(file, lines.join('\n'));
}

function setEnabled(id: string, on: boolean): boolean {
  if (useFakes) {
    fake = fake.map((e) => (e.id === id ? { ...e, enabled: on } : e));
    refresh();
    return true;
  }
  if (!/^[\w.@+-]+\.desktop$/.test(id)) return false;
  const file = userCopy(id);
  setKey(file, 'Hidden', on ? null : 'true');
  setKey(file, 'X-GNOME-Autostart-enabled', on ? 'true' : 'false');
  refresh();
  return true;
}

function setDelay(id: string, seconds: number): boolean {
  if (useFakes) {
    fake = fake.map((e) => (e.id === id ? { ...e, delay: seconds } : e));
    refresh();
    return true;
  }
  if (!/^[\w.@+-]+\.desktop$/.test(id)) return false;
  setKey(userCopy(id), 'X-GNOME-Autostart-Delay', seconds ? String(Math.round(seconds)) : null);
  refresh();
  return true;
}

/** A command (or an installed app) that starts with the session. */
function add(name: string, command: string, appId: string | null): boolean {
  if (useFakes) {
    fake = [...fake, { id: `lithe-custom-${Date.now()}.desktop`, name, comment: '', icon: null, enabled: true, delay: 0, system: false, command }];
    refresh();
    return true;
  }
  mkdirSync(USER_DIR, { recursive: true });
  if (appId && appId.endsWith('.desktop')) {
    const app = getApp(appId);
    if (!app) return false;
    const src = DIRS_APPS.map((d) => path.join(d, appId)).find((p) => existsSync(p));
    if (!src) return false;
    writeFileSync(path.join(USER_DIR, appId), readFileSync(src, 'utf8'));
  } else {
    if (!name.trim() || !command.trim() || /[\n\r]/.test(name + command)) return false;
    let id = `lithe-custom-${Date.now()}.desktop`;
    while (existsSync(path.join(USER_DIR, id))) id = `lithe-custom-${Date.now() + 1}.desktop`;
    writeFileSync(path.join(USER_DIR, id), `[Desktop Entry]\nType=Application\nName=${name.trim()}\nExec=${command.trim()}\nX-Lithe-Custom=true\n`);
  }
  refresh();
  return true;
}

function remove(id: string): boolean {
  if (useFakes) {
    fake = fake.filter((e) => e.id !== id);
    refresh();
    return true;
  }
  if (!/^[\w.@+-]+\.desktop$/.test(id)) return false;
  const e = entries.get().find((x) => x.id === id);
  // the system's own: only turned off; the user's own: deleted
  if (e?.system) return setEnabled(id, false);
  rmSync(path.join(USER_DIR, id), { force: true });
  refresh();
  return true;
}

/** Once per X session (a LitheOS restart doesn't start them twice). */
function startAll(): void {
  if (useFakes || process.env.LITHE_SESSION !== '1') return;
  const mark = path.join(process.env.XDG_RUNTIME_DIR || '/tmp', `lithe-autostart-${(process.env.DISPLAY ?? '').replace(/\W/g, '')}`);
  if (existsSync(mark)) return;
  writeFileSync(mark, String(Date.now()));
  for (const e of entries.get()) {
    if (!e.enabled || !e.command) continue;
    const go = () => {
      if (getApp(e.id)) void launchApp(e.id);
      else {
        const argv = e.command.replace(/%[fFuUdDnNickvm]/g, '').trim().split(/\s+/);
        if (argv[0] && findExecutable(argv[0])) void spawnDetached(['sh', '-c', e.command.replace(/%[fFuUdDnNickvm]/g, '')]);
      }
    };
    if (e.delay > 0) setTimeout(go, e.delay * 1000);
    else go();
  }
}

export function startStartup(): void {
  refresh();
  // give the session a moment (panels, network) before starting other programs
  setTimeout(startAll, 3000);
  handle('startup:setEnabled', (_e, id, on) => (isStr(id, 200) && isBool(on) ? setEnabled(id, on) : false));
  handle('startup:setDelay', (_e, id, s) => (isStr(id, 200) && isNum(s) ? setDelay(id, Math.max(0, Math.min(300, s))) : false));
  handle('startup:add', (_e, name, cmd, appId) => (isStr(name, 100) && isStr(cmd, 1000) ? add(name, cmd, isStr(appId, 300) ? appId : null) : false));
  handle('startup:remove', (_e, id) => (isStr(id, 200) ? remove(id) : false));
}
