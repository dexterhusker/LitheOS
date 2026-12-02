import { readFileSync, rmSync, statfsSync } from 'node:fs';
import path from 'node:path';
import type { AdminResult, StorageState } from '../../../shared/ipc';
import { call, getSystemBus, unwrap } from '../../dbus';
import { HOME, run, useFakes } from '../../env';
import { handle, isNum, topic } from '../../hub';
import { adminHelper } from '../admin';
import { getPlaces, mountDrive, onPlacesChange } from '../files/drives';
import { getSettings } from '../settings';

/**
 * Settings → System → Storage: what fills the disk (System, Apps, Personal files, caches and
 * Trash), cleaning caches, the disks' health (SMART, through UDisks2), mounting sticks when
 * they are plugged in, compressed swap in memory (zram) and how eagerly memory is swapped.
 *
 * Measuring folders (du) takes a while on big homes: it runs at the lowest priority, only when
 * the page asks, and is kept for 10 minutes.
 */

const EMPTY: StorageState = { total: 0, free: 0, breakdown: null, analysing: false, disks: [], zram: null, swappiness: 60 };
const state = topic<StorageState>('storage', EMPTY);
const set = (p: Partial<StorageState>) => state.set({ ...state.get(), ...p });

function space(): { total: number; free: number } {
  if (useFakes) return { total: 256e9, free: 92e9 };
  try {
    const s = statfsSync('/');
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    return { total: 0, free: 0 };
  }
}

/** Bytes used by these folders (du, lowest priority); missing folders count 0. */
async function du(dirs: string[]): Promise<number> {
  const out = await run('nice', ['-n', '19', 'du', '-scb', '--one-file-system', ...dirs], 180_000);
  const total = out ? /^(\d+)\s+total$/m.exec(out) : null;
  return total ? Number(total[1]) : 0;
}

let analysedAt = 0;
async function analyse(force = false): Promise<void> {
  if (state.get().analysing || (!force && Date.now() - analysedAt < 10 * 60_000 && state.get().breakdown)) return;
  set({ analysing: true, ...space() });
  if (useFakes) {
    await new Promise((r) => setTimeout(r, 1200));
    set({ analysing: false, breakdown: { system: 9.8e9, apps: 21.4e9, personal: 118e9, cache: 6.2e9, trash: 1.1e9 } });
    analysedAt = Date.now();
    return;
  }
  const cacheDirs = [path.join(HOME, '.cache')];
  const trashDirs = [path.join(HOME, '.local/share/Trash')];
  const appDirs = ['/var/lib/flatpak', path.join(HOME, '.local/share/flatpak'), '/opt', path.join(HOME, '.var/app')];
  const [cache, trash, apps, homeAll] = await Promise.all([du(cacheDirs), du(trashDirs), du(appDirs), du([HOME])]);
  const s = space();
  const used = s.total - s.free;
  // the home folder holds caches, the Trash and per-user apps: personal is the rest
  const personal = Math.max(0, homeAll - cache - trash - (await du([path.join(HOME, '.local/share/flatpak'), path.join(HOME, '.var/app')])));
  const system = Math.max(0, used - apps - personal - cache - trash);
  set({ analysing: false, breakdown: { system, apps, personal, cache, trash }, ...s });
  analysedAt = Date.now();
}

/** Thumbnails and the like (safe to delete; programs make them again), plus apt's downloads. */
async function clean(): Promise<AdminResult> {
  if (!useFakes) {
    for (const d of ['thumbnails', 'fontconfig', 'mesa_shader_cache']) {
      try {
        rmSync(path.join(HOME, '.cache', d), { recursive: true, force: true });
      } catch {
        // in use or gone
      }
    }
  }
  const r = await adminHelper(['apt-clean'], 'admin.reason.clean');
  await analyse(true);
  return r;
}

// ------------------------------------------------------------------ disks and their health

async function readDisks(): Promise<void> {
  if (useFakes) {
    set({
      disks: [
        { id: '/fake/nvme', model: 'Samsung SSD 980 1TB', size: 1e12, removable: false, bus: 'nvme', health: 'good', temperature: 38 },
        { id: '/fake/usb', model: 'SanDisk Ultra', size: 32e9, removable: true, bus: 'usb', health: 'unknown', temperature: null },
      ],
    });
    return;
  }
  const bus = await getSystemBus();
  if (!bus) return;
  try {
    const [objects] = await call(bus, 'org.freedesktop.UDisks2', '/org/freedesktop/UDisks2', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects');
    const all = unwrap(objects ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
    const disks: StorageState['disks'] = [];
    for (const [p, ifaces] of Object.entries(all)) {
      const d = ifaces['org.freedesktop.UDisks2.Drive'];
      if (!d || !Number(d.Size)) continue;
      const ata = ifaces['org.freedesktop.UDisks2.Drive.Ata'];
      const nvme = ifaces['org.freedesktop.UDisks2.NVMe.Controller'];
      let health: StorageState['disks'][number]['health'] = 'unknown';
      let temperature: number | null = null;
      if (ata?.SmartSupported && ata.SmartEnabled) {
        health = ata.SmartFailing ? 'failing' : Number(ata.SmartNumBadSectors ?? 0) > 0 ? 'warning' : 'good';
        temperature = Number(ata.SmartTemperature) > 0 ? Math.round(Number(ata.SmartTemperature) - 273.15) : null;
      } else if (nvme) {
        const warn = Number(nvme.SmartCriticalWarning ?? 0);
        health = nvme.SmartUpdated ? (warn ? 'failing' : 'good') : 'unknown';
        temperature = Number(nvme.SmartTemperature) > 0 ? Math.round(Number(nvme.SmartTemperature) - 273.15) : null;
      }
      disks.push({
        id: p,
        model: String(d.Model || d.Vendor || path.basename(p)),
        size: Number(d.Size),
        removable: !!(d.Removable || d.MediaRemovable),
        bus: String(d.ConnectionBus || (nvme ? 'nvme' : 'ata')),
        health,
        temperature,
      });
    }
    set({ disks: disks.sort((a, b) => Number(a.removable) - Number(b.removable)) });
  } catch (e) {
    console.error('[storage] cannot list disks:', (e as Error).message);
  }
}

// ------------------------------------------------------------------ memory: zram, swappiness

function readMemory(): void {
  if (useFakes) {
    set({ zram: { size: 4 * 1024 ** 3, used: 0.9 * 1024 ** 3, compressed: 0.3 * 1024 ** 3, algorithm: 'zstd' }, swappiness: 60 });
    return;
  }
  let zram: StorageState['zram'] = null;
  try {
    const size = Number(readFileSync('/sys/block/zram0/disksize', 'utf8'));
    const mm = readFileSync('/sys/block/zram0/mm_stat', 'utf8').trim().split(/\s+/).map(Number);
    const algo = /\[(\w+)\]/.exec(readFileSync('/sys/block/zram0/comp_algorithm', 'utf8'))?.[1] ?? '';
    if (size > 0) zram = { size, used: mm[0] ?? 0, compressed: mm[1] ?? 0, algorithm: algo };
  } catch {
    // no zram
  }
  let swappiness = 60;
  try {
    swappiness = Number(readFileSync('/proc/sys/vm/swappiness', 'utf8')) || 60;
  } catch {
    // keep 60
  }
  set({ zram, swappiness });
}

async function setSwappiness(v: number): Promise<AdminResult> {
  const value = Math.round(Math.min(200, Math.max(0, v)));
  const r = await adminHelper(['sysctl', 'swappiness', String(value)], 'admin.reason.storage');
  if (r.ok) await adminHelper(['write-conf', 'swappiness'], 'admin.reason.storage', { input: `vm.swappiness = ${value}\n` });
  if (useFakes && r.ok) set({ swappiness: value });
  else readMemory();
  return r;
}

/** zram-tools' size (share of the memory) and algorithm. */
async function setZram(percent: number): Promise<AdminResult> {
  const p = Math.round(Math.min(100, Math.max(10, percent)));
  const r = await adminHelper(['write-conf', 'zram'], 'admin.reason.storage', { input: `# Written by LitheOS (Settings → Storage)\nALGO=zstd\nPERCENT=${p}\nPRIORITY=100\n` });
  setTimeout(readMemory, 1500);
  return r;
}

// ------------------------------------------------------------------ mounting when plugged in

let known = new Set<string>();
function automount(): void {
  const drives = getPlaces().drives;
  const fresh = drives.filter((d) => !known.has(d.id));
  known = new Set(drives.map((d) => d.id));
  if (!getSettings().storage.automount) return;
  for (const d of fresh) if (d.removable && !d.mountPoint) void mountDrive(d.id);
}

export function startStorage(): void {
  set(space());
  void readDisks();
  readMemory();
  // drives already there at start are not mounted for the user (they may not want them)
  setTimeout(() => {
    known = new Set(getPlaces().drives.map((d) => d.id));
    onPlacesChange(() => {
      automount();
      void readDisks();
    });
  }, 3000);
  handle('storage:analyse', (_e, force) => analyse(force === true).then(() => true));
  handle('storage:clean', () => clean());
  handle('storage:setSwappiness', (_e, v) => (isNum(v) ? setSwappiness(v) : { ok: false, error: 'failed' }));
  handle('storage:setZram', (_e, v) => (isNum(v) ? setZram(v) : { ok: false, error: 'failed' }));
  handle('storage:refresh', async () => {
    readMemory();
    await readDisks();
    set(space());
    return true;
  });
}
