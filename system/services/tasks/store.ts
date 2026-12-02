import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphEntity, TaskItem } from '../../../shared/graph';
import { normalizeDue } from '../../../shared/tasks';

/**
 * Tasks on disk: one JSON file (~/.local/share/lithe/tasks/tasks.json), written whole and
 * atomically. Electron-free, so the tests drive it. Every change also says what to put in
 * (or take out of) the Personal Graph.
 */

const MAX_TASKS = 5000;
const MAX_TITLE = 300;
const MAX_NOTES = 4000;

export interface TaskPatch {
  title?: string;
  notes?: string;
  due?: string | null;
  flagged?: boolean;
  done?: boolean;
}

export class TaskStore {
  private tasks: TaskItem[] = [];

  constructor(
    private file: string,
    private now: () => number = Date.now
  ) {
    this.tasks = this.load();
  }

  private load(): TaskItem[] {
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as { tasks?: unknown };
      if (!Array.isArray(j.tasks)) return [];
      return j.tasks.flatMap((raw): TaskItem[] => {
        const t = raw as Partial<TaskItem>;
        if (typeof t.id !== 'string' || typeof t.title !== 'string' || !t.title) return [];
        return [
          {
            id: t.id,
            title: t.title.slice(0, MAX_TITLE),
            notes: typeof t.notes === 'string' ? t.notes.slice(0, MAX_NOTES) : '',
            due: normalizeDue(t.due ?? null),
            flagged: t.flagged === true,
            done: t.done === true,
            doneAt: typeof t.doneAt === 'number' ? t.doneAt : 0,
            created: typeof t.created === 'number' ? t.created : 0,
            fromNote: typeof t.fromNote === 'string' ? t.fromNote : null,
          },
        ];
      });
    } catch {
      return [];
    }
  }

  private save(): boolean {
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, tasks: this.tasks }, null, 1));
      renameSync(tmp, this.file);
      return true;
    } catch (e) {
      console.error('[tasks] cannot save:', (e as Error).message);
      return false;
    }
  }

  all(): TaskItem[] {
    return this.tasks.map((t) => ({ ...t }));
  }

  get(id: string): TaskItem | null {
    const t = this.tasks.find((x) => x.id === id);
    return t ? { ...t } : null;
  }

  add(title: string, o: { notes?: string; due?: string | null; flagged?: boolean; fromNote?: string | null } = {}): TaskItem | null {
    const clean = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
    if (!clean || this.tasks.length >= MAX_TASKS) return null;
    const t: TaskItem = {
      id: randomUUID(),
      title: clean,
      notes: (o.notes ?? '').slice(0, MAX_NOTES),
      due: normalizeDue(o.due ?? null),
      flagged: o.flagged === true,
      done: false,
      doneAt: 0,
      created: this.now(),
      fromNote: o.fromNote ?? null,
    };
    this.tasks.push(t);
    this.save();
    return { ...t };
  }

  update(id: string, patch: TaskPatch): TaskItem | null {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) return null;
    if (typeof patch.title === 'string') {
      const title = patch.title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
      if (title) t.title = title;
    }
    if (typeof patch.notes === 'string') t.notes = patch.notes.slice(0, MAX_NOTES);
    if (patch.due !== undefined) t.due = normalizeDue(patch.due);
    if (typeof patch.flagged === 'boolean') t.flagged = patch.flagged;
    if (typeof patch.done === 'boolean' && patch.done !== t.done) {
      t.done = patch.done;
      t.doneAt = patch.done ? this.now() : 0;
    }
    this.save();
    return { ...t };
  }

  remove(id: string): boolean {
    const n = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.id !== id);
    if (this.tasks.length === n) return false;
    this.save();
    return true;
  }

  /** Removes the finished ones; returns their ids. */
  clearDone(): string[] {
    const gone = this.tasks.filter((t) => t.done).map((t) => t.id);
    if (!gone.length) return [];
    this.tasks = this.tasks.filter((t) => !t.done);
    this.save();
    return gone;
  }

  /** A task as a Personal Graph record. */
  static entity(t: TaskItem): GraphEntity {
    return {
      id: t.id,
      app: 'tasks',
      kind: 'Task',
      title: t.title,
      body: [t.title, t.notes, t.due ? `due ${t.due}` : '', t.flagged ? 'flagged' : '', t.done ? 'done' : ''].filter(Boolean).join('\n'),
      meta: { due: t.due, flagged: t.flagged, done: t.done, fromNote: t.fromNote },
      updated: t.done ? t.doneAt : t.created,
    };
  }
}
