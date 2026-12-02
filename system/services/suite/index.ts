import { GRAPH_APPS, isGraphApp, type GraphApp } from '../../../shared/graph';
import { nativeById } from '../../../shared/store';
import { optionalApps, syncLitheApp } from '../../apps';
import { activateMonitor, startActivity } from '../activity';
import { activateGraphApp, deactivateGraphApp, startGraph } from '../graph';
import { activateNotes, deactivateNotes, startNotes } from '../notes';
import { activatePreview, startPreview } from '../preview';
import { activateStore, setNativeHooks, startStore } from '../store';
import { isNativeInstalled } from '../store/native';
import { activateTasks, deactivateTasks, startTasks } from '../tasks';

/**
 * LitheOS's own app suite (Notes, Tasks, Monitor, Preview, the Store): starts their services and
 * keeps "installed" and "active" together. An app that is installed has its Personal Graph
 * namespace, its intents and its row in IrisAI → Permissions; removing it takes them away.
 */

const ACTIVATE: Record<GraphApp, () => void> = {
  notes: activateNotes,
  tasks: activateTasks,
  monitor: activateMonitor,
  preview: activatePreview,
  store: activateStore,
};

/** An app is installed (or was, when LitheOS started): its namespace and intents come on. */
export function activateApp(id: string): void {
  const app = nativeById(id)?.graph;
  if (!app || !isGraphApp(app)) return;
  activateGraphApp(app);
  ACTIVATE[app]();
}

export function deactivateApp(id: string, purge: boolean): void {
  const app = nativeById(id)?.graph;
  if (!app || !isGraphApp(app)) return;
  if (app === 'notes') deactivateNotes();
  if (app === 'tasks') deactivateTasks();
  deactivateGraphApp(app, purge);
}

export function startSuite(): void {
  startGraph();
  startNotes();
  startTasks();
  startActivity();
  startPreview();
  startStore();
  setNativeHooks({ activate: activateApp, deactivate: deactivateApp });
  for (const id of optionalApps()) syncLitheApp(id);
  for (const app of GRAPH_APPS) {
    const id = app;
    if (isNativeInstalled(id)) activateApp(id);
  }
}
