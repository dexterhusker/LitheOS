import { statSync } from 'node:fs';
import type { AppInfo } from '../../../shared/ipc';
import { run, spawnDetached } from '../../env';
import { appIdOfDesktop, appsForMime, desktopIdOf, getApp, launchApp, launchDesktopFile } from '../apps';
import { mimeOf } from './mime';

/**
 * Opening files the way the user chose: the default app for the file's type (mimeapps.list,
 * read and written with xdg-mime), else a LitheOS app that handles it (Files for folders, Text
 * Editor for text), else any app that does, else xdg-open.
 */

export function mimeOfPath(p: string): string {
  try {
    if (statSync(p).isDirectory()) return 'inode/directory';
  } catch {
    // missing: guess from the name
  }
  return mimeOf(p);
}

/** The user's default app for a type (an app id), if set and installed. */
export async function defaultAppFor(mime: string): Promise<string | null> {
  const out = await run('xdg-mime', ['query', 'default', mime], 3000);
  const desktopId = out?.trim().split('\n')[0];
  if (!desktopId) return null;
  const id = appIdOfDesktop(desktopId);
  return getApp(id) ? id : null;
}

export async function setDefaultApp(mimes: string[], appId: string): Promise<boolean> {
  const out = await run('xdg-mime', ['default', desktopIdOf(appId), ...mimes], 5000);
  return out !== null;
}

/**
 * The app that opens this type: the system default (xdg-mime) or, when none is set, our own
 * app for it (Files, Text Editor), else the first app that can. Used everywhere, so opening a
 * file, "Open with" and Settings → Default apps agree.
 */
export async function effectiveDefault(mime: string): Promise<string | null> {
  const def = await defaultAppFor(mime);
  if (def) return def;
  const candidates = appsForMime(mime);
  return (candidates.find((a) => a.id.startsWith('lithe:')) ?? candidates[0])?.id ?? null;
}

/** Apps that can open this file, the default one first. */
export async function appsForPath(p: string): Promise<AppInfo[]> {
  const mime = mimeOfPath(p);
  const list = appsForMime(mime);
  const def = await effectiveDefault(mime);
  return def ? [...list.filter((a) => a.id === def), ...list.filter((a) => a.id !== def)] : list;
}

/** An app shortcut runs only when marked executable (a downloaded one opens as text). */
function trustedShortcut(p: string): boolean {
  try {
    return p.endsWith('.desktop') && statSync(p).isFile() && (statSync(p).mode & 0o100) !== 0;
  } catch {
    return false;
  }
}

export async function openPath(p: string): Promise<boolean> {
  if (trustedShortcut(p)) return (await launchDesktopFile(p)).ok;
  const app = await effectiveDefault(mimeOfPath(p));
  if (app) return (await launchApp(app, [p])).ok;
  return spawnDetached(['xdg-open', p]);
}
