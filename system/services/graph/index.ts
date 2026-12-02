import path from 'node:path';
import { GRAPH_APPS, isGraphApp, type ContextReport, type GraphApp, type GraphHit } from '../../../shared/graph';
import { appIdOfContents } from '../../apps/appWindow';
import { DATA_HOME } from '../../env';
import { handle, isStr, on, topic } from '../../hub';
import { getWindowsState, onWindowsChange } from '../windows';
import { ContextTracker } from './awareness';
import { PersonalGraph } from './db';
import { IntentRegistry } from './intents';

/**
 * The Personal Graph and App Intents inside LitheOS (docs/litheos_app_suite_personal_graph_
 * architecture.md): the shared index, the apps' intents and what the focused window shows.
 * The database opens on first use (an idle desktop holds nothing); the apps write to it when
 * something is saved, Iris reads it through the tool runner (tools.ts → `app.intent`).
 */

export const GRAPH_FILE = path.join(DATA_HOME, 'lithe', 'personal-graph.db');

let db: PersonalGraph | null = null;
/** The index, opened on first use. */
export function getGraph(): PersonalGraph {
  return (db ??= new PersonalGraph(process.env.LITHE_GRAPH_DB || GRAPH_FILE));
}

export const intents = new IntentRegistry();
export const tracker = new ContextTracker();

/** Which graph apps are on (installed): an app that isn't has no intents and nothing in the index. */
const active = new Set<GraphApp>();
const changeListeners = new Set<() => void>();
/** The apps with a namespace and an Iris permission row right now. */
const appsTopic = topic<GraphApp[]>('graph:apps', []);
const publishApps = () => appsTopic.set(GRAPH_APPS.filter((a) => active.has(a)));
export const isGraphAppActive = (app: GraphApp): boolean => active.has(app);
export const activeGraphApps = (): GraphApp[] => GRAPH_APPS.filter((a) => active.has(a));
export const onGraphAppsChange = (cb: () => void): (() => void) => {
  changeListeners.add(cb);
  return () => changeListeners.delete(cb);
};

/** An app was installed (or the system started with it installed): its namespace and permission row appear. */
export function activateGraphApp(app: GraphApp): void {
  if (active.has(app)) return;
  active.add(app);
  publishApps();
  for (const cb of changeListeners) cb();
}

/** An app was removed. `purge`: its records leave the index too (only when its data is deleted). */
export function deactivateGraphApp(app: GraphApp, purge: boolean): void {
  if (!active.delete(app)) return;
  intents.unregister(app);
  if (purge) getGraph().clearApp(app);
  publishApps();
  for (const cb of changeListeners) cb();
}

export function startGraph(): void {
  // windows → what is on screen
  const sync = () => tracker.windows(getWindowsState());
  onWindowsChange(sync);
  sync();

  // An app page searches its own namespace (Notes' search box): never another app's records.
  handle('graph:search', (e, text, limit): GraphHit[] => {
    const id = appIdOfContents(e.sender);
    if (!id || !isGraphApp(id) || !isStr(text, 500)) return [];
    return getGraph().search({ text, app: id, limit: typeof limit === 'number' ? limit : 20 });
  });
  // An app window says what it shows (open file, selection). Only its own app id counts.
  on('graph:report', (e, report) => {
    const id = appIdOfContents(e.sender);
    if (!id || !report || typeof report !== 'object') return;
    const r = report as Record<string, unknown>;
    const clean: ContextReport = {};
    if ('item' in r && (r.item === null || typeof r.item === 'string')) clean.item = r.item as string | null;
    if ('selection' in r && (r.selection === null || typeof r.selection === 'string')) clean.selection = r.selection as string | null;
    tracker.report(`lithe:${id}`, clean);
  });
}

/** Whether an IPC call comes from a window of the given LitheOS app (an app's data is only for its own pages). */
export const fromApp = (e: { sender: import('electron').WebContents }, appId: string): boolean => appIdOfContents(e.sender) === appId;
