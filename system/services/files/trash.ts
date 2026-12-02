import { existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_HOME, ensureDir } from '../../env';

/**
 * Moves a file or folder to the Trash, following the freedesktop Trash spec, so any file
 * manager (ours in M3, or another) can show and restore it:
 *   ~/.local/share/Trash/files/<name>          the item itself
 *   ~/.local/share/Trash/info/<name>.trashinfo where it came from and when
 */
export function trashItem(p: string): void {
  const trash = path.join(DATA_HOME, 'Trash');
  const filesDir = ensureDir(path.join(trash, 'files'));
  const infoDir = ensureDir(path.join(trash, 'info'));
  const ext = path.extname(p);
  const stem = path.basename(p, ext);

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(
    now.getMinutes()
  )}:${pad(now.getSeconds())}`;
  const info = `[Trash Info]\nPath=${p.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${date}\n`;

  for (let n = 1; n < 10000; n += 1) {
    const name = n === 1 ? stem + ext : `${stem}.${n}${ext}`;
    const infoFile = path.join(infoDir, `${name}.trashinfo`);
    if (existsSync(path.join(filesDir, name))) continue;
    try {
      writeFileSync(infoFile, info, { flag: 'wx' }); // exclusive: reserves the name
    } catch {
      continue; // taken meanwhile
    }
    try {
      renameSync(p, path.join(filesDir, name));
      return;
    } catch (e) {
      unlinkSync(infoFile);
      throw e;
    }
  }
  throw new Error('trash is full of names like this one');
}
