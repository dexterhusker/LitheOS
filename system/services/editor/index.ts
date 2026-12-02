import { BrowserWindow } from 'electron';
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { translate } from '../../../shared/i18n';
import type { OpenedFile } from '../../../shared/ipc';
import { allowPath, isAllowedPath } from '../../apps/appWindow';
import { HOME } from '../../env';
import { handle, isStr } from '../../hub';
import { getSettings } from '../settings';
import { pickFiles } from '../../surfaces/filePicker';

/** Text Editor's files: read and write only what the window may touch (see appWindow.ts). */

const MAX_BYTES = 20 * 1024 * 1024;

function readText(p: string): OpenedFile | { error: 'missing' | 'binary' | 'too-big' } {
  try {
    const st = statSync(p);
    if (!st.isFile()) return { error: 'missing' };
    if (st.size > MAX_BYTES) return { error: 'too-big' };
    const buf = readFileSync(p);
    // a NUL byte near the start: not a text file
    if (buf.subarray(0, 8192).includes(0)) return { error: 'binary' };
    return { path: p, name: path.basename(p), text: new TextDecoder('utf-8').decode(buf) };
  } catch {
    return { error: 'missing' };
  }
}

/** Atomic write that keeps the file's permissions (an executable script stays executable). */
function writeText(p: string, text: string): boolean {
  try {
    const mode = existsSync(p) ? statSync(p).mode & 0o7777 : null;
    const tmp = path.join(path.dirname(p), `.${path.basename(p)}.lithe-save`);
    writeFileSync(tmp, text);
    if (mode !== null) chmodSync(tmp, mode);
    renameSync(tmp, p);
    return true;
  } catch (e) {
    console.error('[editor] cannot save:', (e as Error).message);
    return false;
  }
}

const docs = () => (existsSync(path.join(HOME, 'Documents')) ? path.join(HOME, 'Documents') : HOME);

export function startEditor(): void {
  handle('editor:openDialog', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const paths = await pickFiles(
      { mode: 'open', title: translate(getSettings().language, 'editor.open'), defaultPath: docs(), multiple: true },
      win
    );
    const out: OpenedFile[] = [];
    for (const p of paths ?? []) {
      const f = readText(p);
      if ('text' in f) {
        allowPath(e.sender, p);
        out.push(f);
      }
    }
    return out;
  });
  handle('editor:read', (e, p) => {
    if (!isStr(p, 4096) || !path.isAbsolute(p) || !isAllowedPath(e.sender, p)) return { error: 'denied' };
    return readText(p);
  });
  handle('editor:save', (e, p, text) => {
    if (!isStr(p, 4096) || !isAllowedPath(e.sender, p) || !isStr(text, MAX_BYTES)) return false;
    return writeText(p, text);
  });
  handle('editor:saveAs', async (e, text, suggested) => {
    if (!isStr(text, MAX_BYTES)) return null;
    const win = BrowserWindow.fromWebContents(e.sender);
    const name = isStr(suggested, 255) && !suggested.includes('/') ? suggested : 'untitled.txt';
    const chosen = await pickFiles(
      { mode: 'save', title: translate(getSettings().language, 'editor.saveAs'), defaultPath: docs(), suggestedName: name },
      win
    );
    const file = chosen?.[0];
    if (!file) return null;
    if (!writeText(file, text)) return null;
    allowPath(e.sender, file);
    return { path: file, name: path.basename(file) };
  });
}
