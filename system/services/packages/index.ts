import { DEFAULT_APP_KINDS, type DefaultAppKind, type DefaultApps, type PackageInfo, type UninstallPreview } from '../../../shared/ipc';
import { childEnv, HOME, runWithInput, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { adminHelper, runAsAdmin } from '../admin';
import { sudoRestricted } from '../security';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { appsForMime, getEntry, onAppsChange } from '../apps';
import { effectiveDefault, setDefaultApp } from '../files/open';

/**
 * Settings → Apps: which Debian package an app comes from, uninstalling it (apt, with the
 * administrator password) and the default apps (mimeapps.list via xdg-mime).
 *
 * Uninstalling is refused when apt would also remove something LitheOS or Debian needs:
 * the preview simulates the removal first (`apt-get -s`).
 */

const env = () => ({ ...childEnv(), LC_ALL: 'C' });

/** Packages LitheOS's session needs (distro/live-build/config/package-lists), and their kin. */
const PROTECTED = [
  /^xserver-xorg/, /^xinit$/, /^x11-/, /^openbox$/, /^picom$/, /^dbus/, /^network-manager$/, /^sudo$/, /^polkitd$/,
  /^pipewire/, /^wireplumber$/, /^pulseaudio-utils$/, /^bluez$/, /^upower$/, /^udisks2$/, /^accountsservice$/,
  /^xcape$/, /^netcat-openbsd$/, /^xdg-/, /^shared-mime-info$/, /^adwaita-icon-theme$/, /^hicolor-icon-theme$/,
  /^libgtk-3/, /^libnss3$/, /^libgbm1$/, /^fonts-/, /^systemd/, /^libc6$/, /^bash$/, /^coreutils$/, /^util-linux$/,
  /^bsdutils$/, /^live-/, /^linux-image/, /^grub/, /^firmware-/,
];

async function packageOf(file: string): Promise<string | null> {
  const r = await runWithInput('dpkg', ['-S', file], '', { env: env(), timeout: 5000 });
  const m = /^([^:\s]+)(:\w+)?: /m.exec(r.stdout);
  return m ? m[1]! : null;
}

/** A Flatpak app's id from where its .desktop file is exported (system or user install). */
function flatpakOf(file: string): { id: string; user: boolean } | null {
  const m = /\/flatpak\/exports\/share\/applications\/([^/]+)\.desktop$/.exec(file);
  return m ? { id: m[1]!, user: file.startsWith(HOME) } : null;
}

async function describe(appIds: string[]): Promise<PackageInfo[]> {
  const out: PackageInfo[] = [];
  for (const appId of appIds.slice(0, 500)) {
    const entry = getEntry(appId);
    if (appId.startsWith('lithe:') || !entry) {
      out.push({ appId, pkg: null, size: 0, removable: false, source: appId.startsWith('lithe:') ? 'builtin' : 'other', flatpak: null });
      continue;
    }
    const fp = useFakes ? (/^(com|org|io|dev|net)\./.test(appId) ? { id: appId.replace(/\.desktop$/, ''), user: false } : null) : flatpakOf(entry.file);
    if (fp) {
      out.push({ appId, pkg: null, size: 0, removable: true, source: 'flatpak', flatpak: fp.id });
      continue;
    }
    const pkg = useFakes ? appId.replace(/\.desktop$/, '') : await packageOf(entry.file);
    let size = 0;
    if (pkg && !useFakes) {
      const r = await runWithInput('dpkg-query', ['-W', '-f=${Installed-Size}', pkg], '', { env: env(), timeout: 5000 });
      size = Number(r.stdout.trim()) * 1024 || 0;
    }
    out.push({ appId, pkg, size, removable: !!pkg && !PROTECTED.some((re) => re.test(pkg)), source: pkg ? 'apt' : 'other', flatpak: null });
  }
  return out;
}

async function preview(appId: string): Promise<UninstallPreview | null> {
  const [info] = await describe([appId]);
  if (!info?.pkg) return null;
  if (useFakes) return { pkg: info.pkg, removes: [info.pkg], blocked: [] };
  const sim = await runWithInput('apt-get', ['-s', 'remove', info.pkg], '', { env: env(), timeout: 30_000 });
  const removes = [...sim.stdout.matchAll(/^Remv (\S+)/gm)].map((m) => m[1]!);
  if (!removes.length) return { pkg: info.pkg, removes: [], blocked: [info.pkg] };
  // Debian's own "must have" packages count as protected too
  const q = await runWithInput('dpkg-query', ['-W', '-f=${Package} ${Essential} ${Priority}\n', ...removes], '', {
    env: env(),
    timeout: 10_000,
  });
  const vital = new Set(
    q.stdout
      .split('\n')
      .map((l) => l.split(' '))
      .filter(([, essential, priority]) => essential === 'yes' || priority === 'required' || priority === 'important')
      .map(([name]) => name!)
  );
  const blocked = removes.filter((p) => vital.has(p) || PROTECTED.some((re) => re.test(p)));
  return { pkg: info.pkg, removes, blocked };
}

async function uninstall(appId: string) {
  const [info] = await describe([appId]);
  if (info?.flatpak) {
    const entry = getEntry(appId);
    // apps installed for this user only need no password
    if (entry && entry.file.startsWith(HOME)) {
      const ok = (await runWithInput('flatpak', ['uninstall', '--user', '-y', '--noninteractive', info.flatpak], '', { env: env(), timeout: 10 * 60_000 })).code === 0;
      return ok ? { ok: true as const } : { ok: false as const, error: 'failed' as const };
    }
    return adminHelper(['flatpak-remove', info.flatpak], 'admin.reason.uninstall', { timeoutMs: 10 * 60_000 });
  }
  const p = await preview(appId);
  if (!p || p.blocked.length) return { ok: false as const, error: 'failed' as const, message: p?.blocked.join(', ') };
  // (a security level may leave sudo only LitheOS's helpers)
  return sudoRestricted()
    ? adminHelper(['apt-remove', p.pkg], 'admin.reason.uninstall', { timeoutMs: 15 * 60_000 })
    : runAsAdmin(['apt-get', 'remove', '-y', p.pkg], 'admin.reason.uninstall', 15 * 60_000);
}

/** A Flatpak app's own data: its cache, or everything (back to a first start). */
function clearAppData(appId: string, what: 'cache' | 'all'): boolean {
  const entry = getEntry(appId);
  const fp = entry ? flatpakOf(entry.file) : null;
  const id = fp?.id ?? (useFakes ? appId.replace(/\.desktop$/, '') : null);
  if (!id || !/^[A-Za-z0-9_.-]+$/.test(id)) return false;
  if (useFakes) return true;
  const dir = path.join(HOME, '.var', 'app', id);
  try {
    rmSync(what === 'cache' ? path.join(dir, 'cache') : dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ default apps

/** Default apps by file type (Settings → Apps → Default apps → by file type). */
async function mimeDefault(mime: string): Promise<{ current: string | null; candidates: string[] }> {
  return { current: await effectiveDefault(mime), candidates: appsForMime(mime).map((a) => a.id) };
}

const KIND_TYPES: Record<DefaultAppKind, string[]> = {
  browser: ['x-scheme-handler/http', 'x-scheme-handler/https', 'text/html'],
  mail: ['x-scheme-handler/mailto'],
  files: ['inode/directory'],
  text: ['text/plain'],
  image: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  audio: ['audio/mpeg', 'audio/ogg', 'audio/flac', 'audio/x-wav'],
  video: ['video/mp4', 'video/webm', 'video/x-matroska'],
};

const emptyDefaults = () =>
  Object.fromEntries(DEFAULT_APP_KINDS.map((k) => [k, { current: null, candidates: [] }])) as unknown as DefaultApps;
const defaults = topic<DefaultApps>('packages:defaults', emptyDefaults());

async function readDefaults(): Promise<void> {
  const next = emptyDefaults();
  for (const kind of DEFAULT_APP_KINDS) {
    const types = KIND_TYPES[kind];
    const candidates = [...new Set(types.flatMap((t) => appsForMime(t).map((a) => a.id)))];
    next[kind] = { current: await effectiveDefault(types[0]!), candidates };
  }
  defaults.set(next);
}

async function setDefault(kind: DefaultAppKind, appId: string): Promise<boolean> {
  if (!defaults.get()[kind]?.candidates.includes(appId)) return false;
  const ok = await setDefaultApp(KIND_TYPES[kind], appId);
  await readDefaults();
  return ok;
}

export function startPackages(): void {
  handle('packages:describe', (_e, ids) =>
    Array.isArray(ids) ? describe(ids.filter((i): i is string => isStr(i, 512))) : []
  );
  handle('packages:preview', (_e, id) => (isStr(id, 512) ? preview(id) : null));
  handle('packages:uninstall', (_e, id) => (isStr(id, 512) ? uninstall(id) : { ok: false, error: 'failed' }));
  handle('packages:clearData', (_e, id, what) => (isStr(id, 512) && (what === 'cache' || what === 'all') ? clearAppData(id, what) : false));
  handle('packages:mimeDefault', (_e, mime) => (isStr(mime, 120) && /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mimeDefault(mime) : null));
  handle('packages:setMimeDefault', async (_e, mime, id) => {
    if (!isStr(mime, 120) || !/^[\w.+-]+\/[\w.+-]+$/.test(mime) || !isStr(id, 512) || !appsForMime(mime).some((a) => a.id === id)) return false;
    const ok = await setDefaultApp([mime], id);
    await readDefaults();
    return ok;
  });
  handle('packages:setDefault', (_e, kind, id) =>
    DEFAULT_APP_KINDS.includes(kind as DefaultAppKind) && isStr(id, 512) ? setDefault(kind as DefaultAppKind, id) : false
  );
  void readDefaults();
  onAppsChange(() => void readDefaults());
}
