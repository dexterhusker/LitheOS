import { existsSync, readFileSync, renameSync, statSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { IntentRequest, IntentResult, NoteMeta } from '../../../shared/graph';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { DATA_HOME, debounce, HOME, useFakes } from '../../env';
import { handle, isStr, topic } from '../../hub';
import { launchApp } from '../apps';
import { trashItem } from '../files/trash';
import { fromApp, getGraph, intents, isGraphAppActive, tracker } from '../graph';
import { getSettings } from '../settings';
import { addTasksFromNote } from '../tasks';
import { fileNameFor, freeName, listNotes, MAX_NOTE, noteEntity, notePath, writeNote } from './files';

/**
 * Notes: plain Markdown files in ~/Documents/Notes (a simulated folder in fake mode), indexed
 * into the Personal Graph whenever one is saved, so Iris can search and read them as long-term
 * memory. The files stay the truth: the index is rebuilt from them at start and when the
 * folder changes.
 */

export const NOTES_DIR = process.env.LITHE_NOTES_DIR || (useFakes ? path.join(DATA_HOME, 'lithe', 'notes-sim') : path.join(HOME, 'Documents', 'Notes'));

const list = topic<NoteMeta[]>('notes', []);
const lang = () => getSettings().language;
const t = (key: string, vars?: Record<string, string | number>) => translate(lang(), key as TranslationKey, vars);

let watcher: FSWatcher | null = null;
function index(file: string, text?: string): void {
  if (!isGraphAppActive('notes')) return;
  try {
    const st = statSync(file);
    getGraph().upsert(noteEntity(file, text ?? readFileSync(file, 'utf8'), st.mtimeMs));
  } catch {
    getGraph().remove('notes', 'Note', file);
  }
}

/** Brings the index in line with the folder: changed notes read again, deleted ones removed. */
export function reindexNotes(): void {
  const notes = listNotes(NOTES_DIR);
  list.set(notes);
  if (!isGraphAppActive('notes')) return;
  const g = getGraph();
  const known = new Map(g.list('notes', 'Note', 500).map((e) => [e.id, e.updated]));
  for (const n of notes) {
    if (known.get(n.path) !== Math.round(n.updated)) index(n.path);
    known.delete(n.path);
  }
  for (const gone of known.keys()) g.remove('notes', 'Note', gone);
}

const refresh = debounce(() => reindexNotes(), 250);

function watchFolder(): void {
  if (watcher || !existsSync(NOTES_DIR)) return;
  try {
    // the folder changes under us (a sync tool, Files, a text editor): the list follows
    watcher = watch(NOTES_DIR, () => refresh());
  } catch (e) {
    console.error('[notes] cannot watch', NOTES_DIR, (e as Error).message);
  }
}

// ------------------------------------------------------------------ intents

/** A note from a path, a file name or a title; the open one when nothing is named. */
function findNote(target: string | undefined): string | null {
  if (!target?.trim()) {
    const item = tracker.snapshot().item;
    return item && notePath(NOTES_DIR, item) ? item : null;
  }
  const direct = notePath(NOTES_DIR, path.isAbsolute(target) ? target : path.join(NOTES_DIR, target.endsWith('.md') ? target : `${target}.md`));
  if (direct && existsSync(direct)) return direct;
  const hit = getGraph().search({ text: target, app: 'notes', limit: 1 })[0];
  return hit?.entity.path ?? null;
}

const MAX_OUT = 6000;

async function intent(req: IntentRequest): Promise<IntentResult> {
  switch (req.verb) {
    case 'create': {
      const title = (req.target ?? '').trim() || (req.content ?? '').split(/\r?\n/)[0]!.slice(0, 60);
      const file = freeName(NOTES_DIR, fileNameFor(title));
      const text = req.content ?? '';
      if (!writeNote(file, text.endsWith('\n') || !text ? text : `${text}\n`)) return { ok: false, reply: t('notes.intent.failed') };
      index(file);
      reindexNotes();
      return { ok: true, reply: t('notes.intent.created', { name: path.basename(file) }), id: file };
    }
    case 'search': {
      const q = (req.target ?? '').trim();
      const hits = getGraph().search({ text: q, app: 'notes', limit: 10 });
      if (!hits.length) return { ok: true, reply: t('notes.intent.none') };
      return { ok: true, reply: t('notes.intent.found', { count: hits.length }), output: hits.map((h) => `- ${h.entity.title} — ${h.snippet}\n  ${h.entity.path}`).join('\n') };
    }
    case 'summarize': {
      const file = findNote(req.target);
      if (!file) return { ok: false, reply: t('notes.intent.notFound', { name: req.target ?? '' }) };
      const text = readFileSync(file, 'utf8');
      const cut = text.length > MAX_OUT;
      return { ok: true, reply: t('notes.intent.read', { name: path.basename(file) }), output: cut ? `${text.slice(0, MAX_OUT)}\n…` : text, id: file };
    }
    case 'open': {
      const file = findNote(req.target);
      const r = await launchApp('lithe:notes', file ? [file] : []);
      if (!r.ok) return { ok: false, reply: t('notes.intent.failed') };
      return file ? { ok: true, reply: t('notes.intent.opened', { name: path.basename(file) }), id: file } : { ok: true, reply: t('notes.intent.openedApp') };
    }
  }
}

// ------------------------------------------------------------------ the app's own calls

export function startNotes(): void {
  const mine = (e: Parameters<typeof fromApp>[0]) => fromApp(e, 'notes');

  handle('notes:dir', (e) => (mine(e) ? NOTES_DIR : ''));
  handle('notes:read', (e, p) => {
    const file = mine(e) && isStr(p) ? notePath(NOTES_DIR, p) : null;
    if (!file) return null;
    try {
      return statSync(file).size > MAX_NOTE ? null : readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  });
  handle('notes:write', (e, p, text) => {
    const file = mine(e) && isStr(p) && typeof text === 'string' ? notePath(NOTES_DIR, p) : null;
    if (!file || typeof text !== 'string' || !writeNote(file, text)) return false;
    index(file, text);
    // the list only changes order/preview: the debounce folds quick saves together
    refresh();
    return true;
  });
  handle('notes:create', (e, title, text) => {
    if (!mine(e)) return null;
    const file = freeName(NOTES_DIR, fileNameFor(isStr(title, 200) && title ? title : t('notes.untitled')));
    if (!writeNote(file, typeof text === 'string' ? text.slice(0, MAX_NOTE) : '')) return null;
    watchFolder();
    index(file);
    reindexNotes();
    return file;
  });
  handle('notes:rename', (e, p, title) => {
    const from = mine(e) && isStr(p) ? notePath(NOTES_DIR, p) : null;
    if (!from || !existsSync(from) || !isStr(title, 200)) return null;
    const to = path.join(path.dirname(from), `${fileNameFor(title)}.md`);
    if (to === from) return from;
    if (existsSync(to) || !notePath(NOTES_DIR, to)) return null;
    try {
      renameSync(from, to);
    } catch {
      return null;
    }
    getGraph().remove('notes', 'Note', from);
    index(to);
    reindexNotes();
    return to;
  });
  handle('notes:remove', (e, p) => {
    const file = mine(e) && isStr(p) ? notePath(NOTES_DIR, p) : null;
    if (!file || !existsSync(file)) return false;
    try {
      trashItem(file);
    } catch (err) {
      console.error('[notes] cannot trash:', (err as Error).message);
      return false;
    }
    getGraph().remove('notes', 'Note', file);
    reindexNotes();
    return true;
  });
  // checklist lines ("- [ ] call Anna") become tasks that remember which note they came from
  handle('notes:to-tasks', (e, p) => {
    const file = mine(e) && isStr(p) ? notePath(NOTES_DIR, p) : null;
    if (!file || !existsSync(file)) return -1;
    return addTasksFromNote(file, readFileSync(file, 'utf8'));
  });
}

/** The app is installed: its intents and its records in the index. */
export function activateNotes(): void {
  intents.register('notes', { open: intent, search: intent, create: intent, summarize: intent });
  reindexNotes();
  watchFolder();
}

export function deactivateNotes(): void {
  watcher?.close();
  watcher = null;
}
