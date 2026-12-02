import { existsSync, readFileSync, watch } from 'node:fs';
import type { AdminResult, Snapshot, SnapshotSchedule, SourcesState, UpdatesState } from '../../../shared/ipc';
import { childEnv, debounce, findExecutable, run, runWithInput, useFakes } from '../../env';
import { handle, isBool, isStr, topic } from '../../hub';
import { adminHelper } from '../admin';
import { runJob, hasFeature, onFeaturesChange } from '../features';

/**
 * Where software comes from and keeping it current (Settings → Apps → Sources, Backup &
 * System → Updates and Snapshots):
 *  - Flathub, Debian's backports and non-free firmware, automatic security updates;
 *  - updates from apt and Flathub (checking, then installing everything as one job, after a
 *    snapshot when Timeshift is set up), and whether a restart is needed;
 *  - Timeshift's system snapshots: list, create, delete, restore, schedule.
 */

const sources = topic<SourcesState>('sources', { flathub: false, backports: false, nonFree: false, autoUpdates: false });
const updates = topic<UpdatesState>('updates', { checked: null, apt: [], flatpak: [], checking: false, rebootRequired: false });
const snapshots = topic<{ list: Snapshot[] | null; schedule: SnapshotSchedule | null }>('snapshots', { list: null, schedule: null });

const env = () => ({ ...childEnv(), LC_ALL: 'C' });
const read = (f: string) => {
  try {
    return readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};

// ------------------------------------------------------------------ sources

let fakeSources: SourcesState = { flathub: true, backports: false, nonFree: true, autoUpdates: false };

async function readSources(): Promise<void> {
  if (useFakes) return sources.set(fakeSources);
  const remotes = findExecutable('flatpak') ? ((await run('flatpak', ['remotes', '--system', '--columns=name'], 5000)) ?? '') : '';
  const list = read('/etc/apt/sources.list');
  // (53: the security level's, from level 2)
  const auto =
    read('/etc/apt/apt.conf.d/52lithe-unattended-upgrades') + read('/etc/apt/apt.conf.d/20auto-upgrades') + read('/etc/apt/apt.conf.d/53lithe-security-updates');
  sources.set({
    flathub: /^flathub$/m.test(remotes),
    backports: existsSync('/etc/apt/sources.list.d/lithe-backports.list'),
    nonFree: /^deb .* trixie .*non-free-firmware/m.test(list),
    autoUpdates: hasFeature('updatesAuto') && /Unattended-Upgrade\s+"1"/.test(auto),
  });
}

const DEBIAN = (components: string) => `# Written by LitheOS (Settings → Apps → Sources)
deb http://deb.debian.org/debian trixie ${components}
deb http://deb.debian.org/debian trixie-updates ${components}
deb http://security.debian.org/debian-security trixie-security ${components}
`;

async function setSource(which: keyof SourcesState, on: boolean): Promise<AdminResult> {
  if (useFakes) {
    const r = await adminHelper(['true'], 'admin.reason.sources');
    if (r.ok) fakeSources = { ...fakeSources, [which]: on };
    await readSources();
    return r;
  }
  let r: AdminResult;
  if (which === 'flathub') r = await adminHelper(['flatpak-remote', on ? 'on' : 'off'], 'admin.reason.sources');
  else if (which === 'backports') {
    r = on
      ? await adminHelper(['write-conf', 'apt-backports'], 'admin.reason.sources', { input: 'deb http://deb.debian.org/debian trixie-backports main contrib non-free non-free-firmware\n' })
      : await adminHelper(['remove-conf', 'apt-backports'], 'admin.reason.sources');
  } else if (which === 'nonFree') {
    r = await adminHelper(['write-conf', 'apt-sources'], 'admin.reason.sources', { input: DEBIAN(on ? 'main contrib non-free non-free-firmware' : 'main contrib') });
  } else {
    r = on
      ? await adminHelper(['write-conf', 'unattended'], 'admin.reason.sources', { input: 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' })
      : await adminHelper(['remove-conf', 'unattended'], 'admin.reason.sources');
  }
  await readSources();
  return r;
}

// ------------------------------------------------------------------ updates

/** Pending apt upgrades, from the package lists already downloaded (no root needed). */
async function aptUpgradable(): Promise<UpdatesState['apt']> {
  const out = (await runWithInput('apt', ['list', '--upgradable'], '', { env: env(), timeout: 60_000 })).stdout;
  return out
    .split('\n')
    .map((l) => /^([^/\s]+)\/(\S+)\s+(\S+)\s+\S+\s+\[upgradable from: ([^\]]+)\]/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1]!, version: m[3]!, from: m[4]!, security: /security/.test(m[2]!) }));
}

async function flatpakUpdates(): Promise<UpdatesState['flatpak']> {
  if (!findExecutable('flatpak')) return [];
  const out = (await run('flatpak', ['remote-ls', '--updates', '--system', '--columns=application,name,version'], 60_000)) ?? '';
  return out
    .split('\n')
    .map((l) => l.split('\t'))
    .filter((f) => f[0])
    .map((f) => ({ id: f[0]!, name: f[1] || f[0]!, version: f[2] ?? '' }));
}

async function check(refreshLists: boolean): Promise<AdminResult> {
  updates.set({ ...updates.get(), checking: true });
  if (useFakes) {
    const r = refreshLists ? await adminHelper(['apt-update'], 'admin.reason.updates') : ({ ok: true } as AdminResult);
    await new Promise((res) => setTimeout(res, 900));
    updates.set({
      checked: Date.now(),
      checking: false,
      rebootRequired: false,
      apt: [
        { name: 'linux-image-amd64', version: '6.12.48-1', from: '6.12.43-1', security: true },
        { name: 'firefox-esr', version: '140.4.0esr-1~deb13u1', from: '140.3.1esr-1~deb13u1', security: true },
        { name: 'mesa-vulkan-drivers', version: '25.0.7-2', from: '25.0.7-1', security: false },
      ],
      flatpak: [{ id: 'org.onlyoffice.desktopeditors', name: 'ONLYOFFICE', version: '9.0.4' }],
    });
    return r;
  }
  let r: AdminResult = { ok: true };
  if (refreshLists) r = await adminHelper(['apt-update'], 'admin.reason.updates', { timeoutMs: 10 * 60_000 });
  const [apt, flatpak] = await Promise.all([aptUpgradable(), flatpakUpdates()]);
  updates.set({ checked: Date.now(), checking: false, apt, flatpak, rebootRequired: existsSync('/run/reboot-required') });
  return r;
}

async function updateAll(): Promise<AdminResult> {
  // a snapshot first, if Timeshift is set up (an update can be undone)
  if (hasFeature('snapshots') && snapshots.get().schedule?.configured) {
    await runJob('updates', ['timeshift', 'create', 'Before updates'], 'admin.reason.updates', ['Creating a snapshot…']);
  }
  let r: AdminResult = { ok: true };
  if (updates.get().apt.length) {
    r = await runJob('updates', ['apt-upgrade'], 'admin.reason.updates', ['pmstatus:linux-image-amd64:30:Installing linux-image-amd64', 'pmstatus:firefox-esr:70:Installing firefox-esr']);
    if (!r.ok) return r;
  }
  if (updates.get().flatpak.length) r = await runJob('updates', ['flatpak-update'], 'admin.reason.updates', ['Updating org.onlyoffice.desktopeditors 60%']);
  if (useFakes) updates.set({ ...updates.get(), apt: [], flatpak: [], rebootRequired: true });
  else await check(false);
  return r;
}

// ------------------------------------------------------------------ snapshots (Timeshift)

let fakeSnaps: Snapshot[] = [
  { name: '2026-11-28_09-00-01', date: '2026-11-28 09:00', tags: ['D'], comment: '' },
  { name: '2026-11-21_09-00-02', date: '2026-11-21 09:00', tags: ['W'], comment: '' },
  { name: '2026-11-15_18-42-10', date: '2026-11-15 18:42', tags: ['O'], comment: 'Before updates' },
];

/** The schedule from Timeshift's settings file (readable without root). */
function readSchedule(): void {
  if (useFakes) {
    snapshots.set({ ...snapshots.get(), schedule: { configured: true, boot: false, hourly: false, daily: true, weekly: true, monthly: false, keep: 5 } });
    return;
  }
  const text = read('/etc/timeshift/timeshift.json');
  if (!text) {
    snapshots.set({ ...snapshots.get(), schedule: hasFeature('snapshots') ? { configured: false, boot: false, hourly: false, daily: false, weekly: false, monthly: false, keep: 5 } : null });
    return;
  }
  try {
    const j = JSON.parse(text) as Record<string, string>;
    const on = (k: string) => j[k] === 'true';
    snapshots.set({
      ...snapshots.get(),
      schedule: { configured: !!j.backup_device_uuid, boot: on('schedule_boot'), hourly: on('schedule_hourly'), daily: on('schedule_daily'), weekly: on('schedule_weekly'), monthly: on('schedule_monthly'), keep: Number(j.count_daily) || 5 },
    });
  } catch {
    // half-written: next change
  }
}

async function listSnapshots(): Promise<AdminResult> {
  if (useFakes) {
    const r = await adminHelper(['timeshift', 'list'], 'admin.reason.snapshots');
    if (r.ok) snapshots.set({ ...snapshots.get(), list: fakeSnaps });
    return r;
  }
  const r = await adminHelper(['timeshift', 'list'], 'admin.reason.snapshots', { timeoutMs: 60_000 });
  if (r.ok) {
    // "0    >  2026-11-28_09-00-01  D      Before updates"
    const list = (r.stdout ?? '')
      .split('\n')
      .map((l) => /^\s*\d+\s+>?\s*(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\s+([OBHDWM ]*?)\s{2,}(.*)$/.exec(l) ?? /^\s*\d+\s+>?\s*(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\s*([OBHDWM ]*)$/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ name: m[1]!, date: m[1]!.replace('_', ' ').replace(/-(\d\d)-(\d\d)$/, ':$1'), tags: (m[2] ?? '').trim().split(/\s+/).filter(Boolean), comment: (m[3] ?? '').trim() }));
    snapshots.set({ ...snapshots.get(), list: list.reverse() });
  }
  return r;
}

async function createSnapshot(comment: string): Promise<AdminResult> {
  const r = await runJob('snapshot', ['timeshift', 'create', comment.replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 60) || 'LitheOS'], 'admin.reason.snapshots', ['Creating a snapshot… 20%', 'Creating a snapshot… 80%']);
  if (useFakes && r.ok) fakeSnaps = [{ name: new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-'), date: new Date().toISOString().slice(0, 16).replace('T', ' '), tags: ['O'], comment }, ...fakeSnaps];
  if (r.ok) await listSnapshots();
  return r;
}

async function deleteSnapshot(name: string): Promise<AdminResult> {
  const r = await adminHelper(['timeshift', 'delete', name], 'admin.reason.snapshots', { timeoutMs: 10 * 60_000 });
  if (useFakes && r.ok) fakeSnaps = fakeSnaps.filter((s) => s.name !== name);
  if (r.ok) await listSnapshots();
  return r;
}

/** Restoring rewrites the system: Timeshift asks for a restart afterwards. */
async function restoreSnapshot(name: string): Promise<AdminResult> {
  return runJob('snapshot', ['timeshift', 'restore', name], 'admin.reason.snapshots', ['Restoring… 30%', 'Restoring… 90%']);
}

async function setSchedule(s: SnapshotSchedule): Promise<AdminResult> {
  if (useFakes) {
    const r = await adminHelper(['true'], 'admin.reason.snapshots');
    if (r.ok) snapshots.set({ ...snapshots.get(), schedule: { ...s, configured: true } });
    return r;
  }
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(read('/etc/timeshift/timeshift.json') || read('/etc/timeshift/default.json') || '{}');
  } catch {
    j = {};
  }
  // the disk to keep them on: the system's own (as the installer sets it up)
  if (!j.backup_device_uuid) {
    const root = (await run('findmnt', ['-no', 'UUID', '/'], 3000))?.trim();
    if (root) j.backup_device_uuid = root;
  }
  const str = (b: boolean) => (b ? 'true' : 'false');
  Object.assign(j, {
    do_first_run: 'false',
    schedule_boot: str(s.boot),
    schedule_hourly: str(s.hourly),
    schedule_daily: str(s.daily),
    schedule_weekly: str(s.weekly),
    schedule_monthly: str(s.monthly),
    count_boot: String(s.keep),
    count_hourly: String(s.keep),
    count_daily: String(s.keep),
    count_weekly: String(s.keep),
    count_monthly: String(s.keep),
  });
  const r = await adminHelper(['write-conf', 'timeshift'], 'admin.reason.snapshots', { input: `${JSON.stringify(j, null, 2)}\n` });
  readSchedule();
  return r;
}

// ------------------------------------------------------------------ start

export function startSoftware(): void {
  void readSources();
  readSchedule();
  onFeaturesChange(() => {
    void readSources();
    readSchedule();
  });
  // pending updates as apt last saw them (no download, no password)
  void check(false);
  if (!useFakes) {
    const again = debounce(() => {
      void readSources();
      readSchedule();
    }, 500);
    for (const dir of ['/etc/apt', '/etc/apt/sources.list.d', '/etc/timeshift']) {
      try {
        watch(dir, again);
      } catch {
        // not there yet
      }
    }
  }
  handle('sources:set', (_e, which, on) =>
    ['flathub', 'backports', 'nonFree', 'autoUpdates'].includes(which as string) && isBool(on) ? setSource(which as keyof SourcesState, on) : { ok: false, error: 'failed' }
  );
  handle('updates:check', () => check(true));
  handle('updates:install', () => updateAll());
  handle('snapshots:list', () => listSnapshots());
  handle('snapshots:create', (_e, c) => createSnapshot(isStr(c, 100) ? c : ''));
  handle('snapshots:delete', (_e, n) => (isStr(n, 40) ? deleteSnapshot(n) : { ok: false, error: 'failed' }));
  handle('snapshots:restore', (_e, n) => (isStr(n, 40) ? restoreSnapshot(n) : { ok: false, error: 'failed' }));
  handle('snapshots:schedule', (_e, s) => {
    const x = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const b = (k: string) => x[k] === true;
    const keep = typeof x.keep === 'number' ? Math.round(Math.min(30, Math.max(1, x.keep))) : 5;
    return setSchedule({ configured: true, boot: b('boot'), hourly: b('hourly'), daily: b('daily'), weekly: b('weekly'), monthly: b('monthly'), keep });
  });
}
