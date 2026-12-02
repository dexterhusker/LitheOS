import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { IntentRequest, IntentResult } from '../../../shared/graph';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { allowPath, isAllowedPath } from '../../apps/appWindow';
import { DATA_HOME, HOME } from '../../env';
import { handle, isStr } from '../../hub';
import { launchApp } from '../apps';
import { fromApp, getGraph, intents, isGraphAppActive, tracker } from '../graph';
import { resolveTarget } from '../iris/files';
import { getSettings } from '../settings';
import { cleanAnnotations, describeFile, MAX_BINARY } from './kinds';

/**
 * Preview: instant look at a file (images, PDF, text, Markdown, audio, video) and a light PDF
 * reader. The page may only open files it was handed (like Text Editor); what it shows is
 * reported to the Personal Graph (the open item for "summarize this", and the text of what was
 * looked at, so Iris can find it later). PDF annotations are kept beside the file's record, never
 * written into the PDF.
 */

const lang = () => getSettings().language;
const t = (key: string, vars?: Record<string, string | number>) => translate(lang(), key as TranslationKey, vars);

const ANNOTATIONS_DIR = path.join(DATA_HOME, 'lithe', 'preview', 'annotations');
const MAX_INDEXED = 64 * 1024;

const annotationFile = (p: string) => path.join(ANNOTATIONS_DIR, `${createHash('sha1').update(p).digest('hex')}.json`);

function index(file: string, title: string, text: string): void {
  if (!isGraphAppActive('preview')) return;
  let updated = Date.now();
  try {
    updated = statSync(file).mtimeMs;
  } catch {
    // the file went away: the record is still of use until it is looked at again
  }
  getGraph().upsert({ id: file, app: 'preview', kind: 'PreviewItem', title, body: text.slice(0, MAX_INDEXED), path: file, updated });
}

/** A path from Iris: inside the home folder, never into keys or LitheOS's own folders. */
function irisPath(p: string): string | null {
  const r = resolveTarget(p, HOME, 1);
  return r.ok && r.exists ? r.path : null;
}

async function intent(req: IntentRequest): Promise<IntentResult> {
  const target = req.target?.trim();
  const file = target ? irisPath(target) : (() => { const item = tracker.snapshot().item; return item ? irisPath(item) : null; })();
  if (req.verb === 'search') return { ok: false, reply: t('preview.intent.failed') };
  if (!file) return { ok: false, reply: t('preview.intent.notFound', { name: target ?? '' }) };
  const info = describeFile(file);
  if (!info) return { ok: false, reply: t('preview.intent.notFound', { name: target ?? '' }) };
  if (req.verb === 'open') {
    const r = await launchApp('lithe:preview', [file]);
    return r.ok ? { ok: true, reply: t('preview.intent.opened', { name: info.name }), id: file } : { ok: false, reply: t('preview.intent.failed') };
  }
  // summarize: what Preview can read without a model
  if (info.text !== undefined) {
    index(file, info.name, info.text);
    return { ok: true, reply: t('preview.intent.read', { name: info.name }), output: info.text.slice(0, 6000), id: file };
  }
  const known = isGraphAppActive('preview') ? getGraph().get('preview', 'PreviewItem', file) : null;
  if (known?.body) return { ok: true, reply: t('preview.intent.read', { name: info.name }), output: known.body.slice(0, 6000), id: file };
  return { ok: true, reply: t('preview.intent.facts', { name: info.name, kind: info.kind, size: Math.round(info.size / 1024) }) };
}

export function startPreview(): void {
  const mine = (e: Parameters<typeof fromApp>[0]) => fromApp(e, 'preview');

  handle('preview:describe', (e, p) => {
    if (!mine(e) || !isStr(p) || !isAllowedPath(e.sender, p)) return null;
    const info = describeFile(p);
    if (!info) return null;
    // the arrow keys may walk to the files beside it
    for (const n of [info.neighbours.prev, info.neighbours.next]) if (n) allowPath(e.sender, n);
    if (info.text !== undefined) index(p, info.name, info.text);
    else index(p, info.name, '');
    return info;
  });
  handle('preview:bytes', (e, p) => {
    if (!mine(e) || !isStr(p) || !isAllowedPath(e.sender, p)) return null;
    try {
      if (statSync(p).size > MAX_BINARY) return null;
      return new Uint8Array(readFileSync(p));
    } catch {
      return null;
    }
  });
  // the text of a PDF the page extracted, so what was read can be found again
  handle('preview:index', (e, p, text) => {
    if (!mine(e) || !isStr(p) || !isAllowedPath(e.sender, p) || typeof text !== 'string') return false;
    index(p, path.basename(p), text);
    return true;
  });
  handle('preview:annotations', (e, p) => {
    if (!mine(e) || !isStr(p) || !isAllowedPath(e.sender, p)) return [];
    try {
      return cleanAnnotations((JSON.parse(readFileSync(annotationFile(p), 'utf8')) as { annotations?: unknown }).annotations);
    } catch {
      return [];
    }
  });
  handle('preview:save-annotations', (e, p, list) => {
    if (!mine(e) || !isStr(p) || !isAllowedPath(e.sender, p)) return false;
    try {
      mkdirSync(ANNOTATIONS_DIR, { recursive: true });
      const file = annotationFile(p);
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ path: p, annotations: cleanAnnotations(list) }));
      renameSync(tmp, file);
      return true;
    } catch (err) {
      console.error('[preview] cannot save annotations:', (err as Error).message);
      return false;
    }
  });
}

export function activatePreview(): void {
  intents.register('preview', { open: intent, summarize: intent });
}
