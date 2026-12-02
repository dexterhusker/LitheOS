import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { IrisArtifactResult } from '../../../shared/iris';
import { findExecutable, spawnDetached, useFakes } from '../../env';
import { getApp, launchApp } from '../apps';
import { getPlaces } from '../files/drives';

/**
 * "Send to VS Code": the code in IrisAI's drawer becomes a file in Documents/IrisAI, opened in
 * VS Code or VSCodium. The name is made here (never one a model suggested), the file is never
 * executable, and nothing is overwritten.
 */

const EXTENSIONS: Record<string, string> = {
  bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', python: 'py', py: 'py', typescript: 'ts', ts: 'ts', tsx: 'tsx',
  javascript: 'js', js: 'js', jsx: 'jsx', json: 'json', html: 'html', css: 'css', c: 'c', cpp: 'cpp', 'c++': 'cpp',
  rust: 'rs', go: 'go', java: 'java', kotlin: 'kt', yaml: 'yml', yml: 'yml', toml: 'toml', ini: 'ini', xml: 'xml',
  sql: 'sql', markdown: 'md', md: 'md', diff: 'diff',
};

const DESKTOP_IDS = ['codium.desktop', 'code.desktop', 'com.vscodium.codium.desktop', 'com.visualstudio.code.desktop', 'vscodium.desktop', 'visual-studio-code.desktop'];

export const extensionFor = (language: string): string => EXTENSIONS[language.toLowerCase()] ?? 'txt';

export async function sendToVsCode(language: unknown, content: unknown): Promise<IrisArtifactResult> {
  if (typeof language !== 'string' || typeof content !== 'string' || !content || content.length > 1024 * 1024) return { ok: false, error: 'invalid' };
  const app = DESKTOP_IDS.map((id) => getApp(id)).find(Boolean) ?? null;
  const program = app ? null : (findExecutable('codium') ?? findExecutable('code'));
  if (!app && !program && !useFakes) return { ok: false, error: 'no-editor' };
  const dir = path.join(getPlaces().documents, 'IrisAI');
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  let file = '';
  try {
    mkdirSync(dir, { recursive: true });
    for (let n = 1; !file; n += 1) {
      const wanted = path.join(dir, `iris-${stamp}${n > 1 ? `-${n}` : ''}.${extensionFor(language)}`);
      try {
        writeFileSync(wanted, content.endsWith('\n') ? content : `${content}\n`, { flag: 'wx', mode: 0o644 });
        file = wanted;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 50) throw e;
      }
    }
  } catch (e) {
    console.error('[iris] cannot save the artifact:', (e as Error).message);
    return { ok: false, error: 'failed' };
  }
  if (useFakes && !app && !program) return { ok: true, path: file, editor: '(test mode)' };
  const opened = app ? (await launchApp(app.id, [file])).ok : await spawnDetached([program!, file]);
  return opened ? { ok: true, path: file, editor: app?.name ?? path.basename(program!) } : { ok: false, error: 'failed', path: file };
}
