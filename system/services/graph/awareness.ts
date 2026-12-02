import { EMPTY_CONTEXT, type ContextReport, type ScreenContext } from '../../../shared/graph';

/**
 * Onscreen awareness: what the window the user was last working in shows (which app, its
 * title, the open document, the selected text), so "summarize this" needs no copy-paste.
 *
 * The quick search and IrisAI take the keyboard focus when they open, so "the focused window"
 * is the last real app window that had it. Apps report only what they choose to (a file path,
 * a selection); nothing is read from other programs. Electron-free.
 */

const MAX_SELECTION = 2000;
const MAX_ITEM = 4096;
/** A report older than this stops counting as what is on screen (the app stopped reporting). */
const STALE_MS = 6 * 60 * 60 * 1000;

interface WindowLike {
  id: number;
  appId: string | null;
  title: string;
}

export class ContextTracker {
  private last: { id: number; appId: string | null; title: string } | null = null;
  private reports = new Map<string, ContextReport & { at: number }>();
  private open = new Set<number>();

  constructor(private now: () => number = Date.now) {}

  /** The windows service's state: who has the focus and which windows exist. */
  windows(state: { windows: WindowLike[]; activeId: number | null }): void {
    this.open = new Set(state.windows.map((w) => w.id));
    const active = state.activeId === null ? null : state.windows.find((w) => w.id === state.activeId);
    if (active) this.last = { id: active.id, appId: active.appId, title: active.title };
    else if (this.last) {
      const still = state.windows.find((w) => w.id === this.last!.id);
      if (!still) this.last = null;
      else this.last = { id: still.id, appId: still.appId, title: still.title };
    }
  }

  /** An app window says what it shows now. A cleared field (null) means nothing. */
  report(appId: string, r: ContextReport): void {
    const prev = this.reports.get(appId) ?? { at: 0 };
    const next: ContextReport & { at: number } = { ...prev, at: this.now() };
    if (r.item !== undefined) next.item = typeof r.item === 'string' ? r.item.slice(0, MAX_ITEM) : null;
    if (r.selection !== undefined) next.selection = typeof r.selection === 'string' && r.selection ? r.selection.slice(0, MAX_SELECTION) : null;
    this.reports.set(appId, next);
  }

  /** An app's last window closed: what it said no longer applies. */
  forget(appId: string): void {
    this.reports.delete(appId);
  }

  snapshot(): ScreenContext {
    const w = this.last;
    if (!w || !this.open.has(w.id)) return { ...EMPTY_CONTEXT, at: this.now() };
    const r = w.appId ? this.reports.get(w.appId) : undefined;
    const fresh = r && this.now() - r.at < STALE_MS;
    return { appId: w.appId, title: w.title, item: fresh ? (r.item ?? null) : null, selection: fresh ? (r.selection ?? null) : null, at: this.now() };
  }
}

/** The snapshot as a few lines for a model's prompt or a tool's answer (nothing when nothing is on screen). */
export function describeContext(c: ScreenContext, appName: (id: string) => string | null): string {
  if (!c.appId) return '';
  const lines = [`App: ${appName(c.appId) ?? c.appId}`, `Window: ${c.title}`];
  if (c.item) lines.push(`Open item: ${c.item}`);
  if (c.selection) lines.push(`Selected text: ${c.selection}`);
  return lines.join('\n');
}
