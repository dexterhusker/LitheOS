import type { MessageBus } from 'dbus-next';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Drive, FilesResult, Places } from '../../../shared/ipc';
import { call, getSystemBus, hasOwner, onSignals, unwrap } from '../../dbus';
import { debounce, HOME, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';

/**
 * The places in Files' sidebar: the user folders (named in the user's language by
 * xdg-user-dirs) and the drives. Drives come from UDisks2 (D-Bus, re-read on its signals);
 * mounting removable drives as the session's user is allowed by its polkit rules.
 */

const UDISKS = 'org.freedesktop.UDisks2';
const UDISKS_PATH = '/org/freedesktop/UDisks2';

function userDir(key: string, fallback: string): string {
  try {
    const dirs = readFileSync(path.join(HOME, '.config', 'user-dirs.dirs'), 'utf8');
    const m = new RegExp(`^XDG_${key}_DIR="(.+)"$`, 'm').exec(dirs);
    if (m) return m[1]!.replace(/^\$HOME/, HOME);
  } catch {
    // defaults below
  }
  return path.join(HOME, fallback);
}

function userPlaces(drives: Drive[]): Places {
  return {
    home: HOME,
    desktop: userDir('DESKTOP', 'Desktop'),
    documents: userDir('DOCUMENTS', 'Documents'),
    downloads: userDir('DOWNLOAD', 'Downloads'),
    pictures: userDir('PICTURES', 'Pictures'),
    music: userDir('MUSIC', 'Music'),
    videos: userDir('VIDEOS', 'Videos'),
    drives,
  };
}

const places = topic<Places>('files:places', userPlaces([]));

/**
 * Folders that can't be moved, renamed or put in the Trash (as on macOS): the root, the home
 * folder, the user folders in the sidebar (the desktop lives in one) and the Trash itself.
 */
export function isProtectedPath(p: string, trashDir: string): boolean {
  const pl = places.get();
  const fixed = ['/', pl.home, pl.desktop, pl.documents, pl.downloads, pl.pictures, pl.music, pl.videos];
  const norm = path.resolve(p);
  return fixed.some((f) => path.resolve(f) === norm) || trashDir === norm || trashDir.startsWith(norm + path.sep);
}
let bus: MessageBus | null = null;

/** The sidebar places now (the desktop shows drives from it). */
export const getPlaces = (): Places => places.get();
export const onPlacesChange = (cb: () => void) => places.onChange(cb);
export const mountDrive = (id: string) => mountOp(id, 'Mount');

const bytesToStr = (v: unknown) => Buffer.from((v as number[]) ?? []).toString('utf8').replace(/\0+$/, '');

async function readDrives(): Promise<Drive[]> {
  if (!bus || !(await hasOwner(bus, UDISKS))) return [];
  const [objects] = await call(bus, UDISKS, UDISKS_PATH, 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects');
  const all = unwrap(objects ?? {}) as Record<string, Record<string, Record<string, any>>>;
  const out: Drive[] = [];
  for (const [objPath, ifaces] of Object.entries(all)) {
    const fs = ifaces['org.freedesktop.UDisks2.Filesystem'];
    const block = ifaces['org.freedesktop.UDisks2.Block'];
    if (!fs || !block || block.HintIgnore) continue;
    const mounts = ((fs.MountPoints as unknown[]) ?? []).map(bytesToStr).filter(Boolean);
    const mountPoint = mounts[0] ?? null;
    const drive = all[block.Drive as string]?.['org.freedesktop.UDisks2.Drive'];
    const removable = !!(drive?.Removable || drive?.MediaRemovable || block.HintSystem === false);
    // system partitions (/, /boot...) stay out of the sidebar
    if (!removable && (!mountPoint || !/^\/(media|run\/media|mnt)\//.test(mountPoint))) continue;
    const label = (block.IdLabel as string) || (drive?.Model as string) || path.basename(bytesToStr(block.Device));
    out.push({ id: objPath, label, mountPoint, removable, size: Number(block.Size ?? 0) });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

let fakeMounted = false;
const fakeDrives = (): Drive[] => [
  { id: '/fake/usb', label: 'USB Stick', mountPoint: fakeMounted ? '/tmp' : null, removable: true, size: 16e9 },
];

async function refresh(): Promise<void> {
  const drives = useFakes ? fakeDrives() : await readDrives().catch(() => []);
  places.set(userPlaces(drives));
}

async function mountOp(id: string, method: 'Mount' | 'Unmount'): Promise<FilesResult> {
  if (useFakes) {
    fakeMounted = method === 'Mount';
    await refresh();
    return { ok: true };
  }
  if (!bus || !places.get().drives.some((d) => d.id === id)) return { ok: false, error: 'invalid' };
  try {
    await call(bus, UDISKS, id, 'org.freedesktop.UDisks2.Filesystem', method, 'a{sv}', [{}]);
    await refresh();
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message ?? '';
    return { ok: false, error: /NotAuthorized/.test(msg) ? 'denied' : 'failed', message: msg };
  }
}

export function startDrives(): void {
  handle('files:mount', (_e, id) => (isStr(id, 300) ? mountOp(id, 'Mount') : { ok: false, error: 'invalid' }));
  handle('files:unmount', (_e, id) => (isStr(id, 300) ? mountOp(id, 'Unmount') : { ok: false, error: 'invalid' }));
  void (async () => {
    if (!useFakes) {
      bus = await getSystemBus();
      if (bus) {
        const soon = debounce(() => void refresh(), 300);
        await onSignals(bus, `type='signal',sender='${UDISKS}'`, () => true, soon).catch(() => undefined);
      }
    }
    await refresh();
  })();
}
