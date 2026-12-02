import path from 'node:path';
import type { IntentRequest, IntentResult, TaskItem } from '../../../shared/graph';
import { translate, type TranslationKey } from '../../../shared/i18n';
import { counts, dayOf, dueDate, extractTaskTitles, inView, normalizeDue, parseDue, sortTasks } from '../../../shared/tasks';
import { DATA_HOME } from '../../env';
import { handle, isBool, isStr, on, topic } from '../../hub';
import { fromApp, getGraph, intents, isGraphAppActive } from '../graph';
import { notify } from '../notifications';
import { getSettings } from '../settings';
import { launchApp } from '../apps';
import { TaskStore } from './store';

/**
 * Tasks: the service behind the Tasks app. Its tasks live in one file; each change is also
 * written to the Personal Graph (so Iris can find them), and the next reminder (a task with
 * a due time) is one timer, re-armed on every change, never a poll.
 */

let store: TaskStore | null = null;
const list = topic<TaskItem[]>('tasks', []);

const lang = () => getSettings().language;
const t = (key: string, vars?: Record<string, string | number>) => translate(lang(), key as TranslationKey, vars);

/** The tasks, opened on first use. */
export const taskStore = (): TaskStore => (store ??= new TaskStore(process.env.LITHE_TASKS_FILE || path.join(DATA_HOME, 'lithe', 'tasks', 'tasks.json')));

function sync(ids?: string[]): void {
  const s = taskStore();
  list.set(s.all());
  if (!isGraphActive()) return;
  const g = getGraph();
  const all = s.all();
  for (const id of ids ?? all.map((x) => x.id)) {
    const task = all.find((x) => x.id === id);
    if (task) g.upsert({ ...TaskStore.entity(task), updated: Date.now() });
    else g.remove('tasks', 'Task', id);
  }
  arm();
}
const isGraphActive = () => isGraphAppActive('tasks');

/** Adds tasks found in a note (checklist lines); returns how many are new. Used by Notes. */
export function addTasksFromNote(notePath: string, markdown: string): number {
  const s = taskStore();
  const known = new Set(s.all().filter((x) => x.fromNote === notePath).map((x) => x.title));
  const added: string[] = [];
  for (const title of extractTaskTitles(markdown)) {
    if (known.has(title)) continue;
    const task = s.add(title, { fromNote: notePath });
    if (task) added.push(task.id);
  }
  if (added.length) sync(added);
  return added.length;
}

// ------------------------------------------------------------------ reminders

let timer: NodeJS.Timeout | null = null;
const fired = new Set<string>();

/** One timer for the soonest reminder (a task with a due time that has not passed). */
function arm(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const now = Date.now();
  let next: { at: number; task: TaskItem } | null = null;
  for (const task of taskStore().all()) {
    if (task.done || !parseDue(task.due)?.time || fired.has(`${task.id}@${task.due}`)) continue;
    const at = dueDate(task.due)!.getTime();
    if (at >= now - 60_000 && (!next || at < next.at)) next = { at, task };
  }
  if (!next) return;
  const due = next;
  // setTimeout can't wait longer than 24.8 days: wake up earlier and look again
  timer = setTimeout(() => {
    fired.add(`${due.task.id}@${due.task.due}`);
    const fresh = taskStore().get(due.task.id);
    if (fresh && !fresh.done) notify(t('app.tasks'), 0, '', fresh.title, fresh.notes.slice(0, 200), [], {}, 0);
    arm();
  }, Math.min(Math.max(0, due.at - now), 2 ** 31 - 1));
  timer.unref();
}

// ------------------------------------------------------------------ intents

const describe = (x: TaskItem) => `- ${x.done ? '[x]' : '[ ]'} ${x.title}${x.due ? ` (${x.due.replace('T', ' ')})` : ''}${x.flagged ? ' ⚑' : ''} #${x.id.slice(0, 8)}`;

/** A task from an id (or its first eight characters) or its title. */
function findTask(target: string): TaskItem | null {
  const all = taskStore().all();
  const q = target.trim().replace(/^#/, '');
  return all.find((x) => x.id === q) ?? all.find((x) => x.id.startsWith(q) && q.length >= 6) ?? all.find((x) => x.title.toLowerCase() === q.toLowerCase()) ?? null;
}

async function intent(req: IntentRequest): Promise<IntentResult> {
  const s = taskStore();
  const now = new Date();
  switch (req.verb) {
    case 'create': {
      const title = (req.target ?? req.content ?? '').trim();
      const dueText = req.options?.due;
      if (dueText && !parseDue(dueText)) return { ok: false, reply: t('tasks.intent.badDue', { due: dueText }) };
      const task = s.add(title, { notes: req.target && req.content ? req.content : '', due: dueText ?? null, flagged: req.options?.flagged === 'true' });
      if (!task) return { ok: false, reply: t('tasks.intent.failed') };
      sync([task.id]);
      return { ok: true, reply: t('tasks.intent.created', { title: task.title }), id: task.id };
    }
    case 'search': {
      const q = (req.target ?? '').trim();
      const hits = q ? getGraph().search({ text: q, app: 'tasks', limit: 15 }).map((h) => s.get(h.entity.id)).filter((x): x is TaskItem => !!x) : sortTasks(s.all().filter((x) => inView(x, 'all', now)), 'all').slice(0, 15);
      return hits.length ? { ok: true, reply: t('tasks.intent.found', { count: hits.length }), output: hits.map(describe).join('\n') } : { ok: true, reply: t('tasks.intent.none') };
    }
    case 'summarize': {
      const c = counts(s.all(), now);
      const today = sortTasks(s.all().filter((x) => inView(x, 'today', now)), 'today');
      const overdue = today.filter((x) => (parseDue(x.due)?.day ?? '') < dayOf(now)).length;
      const lines = [t('tasks.intent.overview', { today: c.today, overdue, flagged: c.flagged, open: c.all }), ...today.slice(0, 15).map(describe)];
      return { ok: true, reply: t('tasks.intent.summary'), output: lines.join('\n') };
    }
    case 'open': {
      const task = req.target ? findTask(req.target) : null;
      const r = await launchApp('lithe:tasks', task ? [] : []);
      return r.ok ? { ok: true, reply: task ? t('tasks.intent.opened', { title: task.title }) : t('tasks.intent.openedApp'), ...(task ? { id: task.id } : {}) } : { ok: false, reply: t('tasks.intent.failed') };
    }
  }
}

export function startTasks(): void {
  // another process (or a hand edit) changes the file only through this service: nothing to watch
  const own = (e: Parameters<typeof fromApp>[0]) => fromApp(e, 'tasks');

  handle('tasks:add', (e, title, opts) => {
    if (!own(e) || !isStr(title, 600)) return null;
    const o = (opts && typeof opts === 'object' ? opts : {}) as Record<string, unknown>;
    const task = taskStore().add(title, {
      ...(isStr(o.notes, 4000) ? { notes: o.notes } : {}),
      ...(typeof o.due === 'string' ? { due: normalizeDue(o.due) } : {}),
      flagged: o.flagged === true,
    });
    if (task) sync([task.id]);
    return task;
  });
  handle('tasks:update', (e, id, patch) => {
    if (!own(e) || !isStr(id, 80) || !patch || typeof patch !== 'object') return null;
    const p = patch as Record<string, unknown>;
    const task = taskStore().update(id, {
      ...(isStr(p.title, 600) ? { title: p.title } : {}),
      ...(isStr(p.notes, 4000) ? { notes: p.notes } : {}),
      ...(p.due === null || typeof p.due === 'string' ? { due: p.due as string | null } : {}),
      ...(isBool(p.flagged) ? { flagged: p.flagged } : {}),
      ...(isBool(p.done) ? { done: p.done } : {}),
    });
    if (task) sync([id]);
    return task;
  });
  handle('tasks:remove', (e, id) => {
    if (!own(e) || !isStr(id, 80)) return false;
    const ok = taskStore().remove(id);
    if (ok) sync([id]);
    return ok;
  });
  handle('tasks:clear-done', (e) => {
    if (!own(e)) return 0;
    const gone = taskStore().clearDone();
    if (gone.length) sync(gone);
    return gone.length;
  });
  on('tasks:ready', () => undefined);
  list.set(taskStore().all());
  arm();
}

/** Registers the intents and brings the index up to date (the app is installed). */
export function activateTasks(): void {
  intents.register('tasks', { open: intent, search: intent, create: intent, summarize: intent });
  sync();
}
export function deactivateTasks(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}
