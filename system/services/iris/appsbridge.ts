import { isGraphApp, type AppAccessMap, type GraphApp } from '../../../shared/graph';
import { translate } from '../../../shared/i18n';
import { getSettings } from '../settings';
import { activeGraphApps, intents, tracker } from '../graph';
import { describeContext } from '../graph/awareness';
import { storeBridge } from '../store';
import { systemHost } from './host';
import type { AppsBridge } from './tools';

/**
 * What the app tools reach in LitheOS: which apps are installed and the user's Allow / Ask /
 * Block for each (settings.iris.apps), the apps' intents, what the focused window shows, and
 * the Store. Only this file knows the desktop; tools.ts takes it in as `ctx.apps`.
 */

const accessMap = (): AppAccessMap => ({ ...getSettings().iris.apps });

export const appsBridge: AppsBridge = {
  state: () => ({ access: accessMap(), active: activeGraphApps() }),
  intent: (req) => intents.invoke(req, translate(getSettings().language, 'iris.reply.intent.unavailable')),
  screen() {
    const snap = tracker.snapshot();
    const id = snap.appId?.startsWith('lithe:') ? snap.appId.slice('lithe:'.length) : null;
    const app: GraphApp | null = id && isGraphApp(id) ? id : null;
    // an app the user has blocked for Iris tells it nothing about what it shows
    if (app && accessMap()[app] === 'block') return { app, text: '' };
    return { app, text: describeContext(snap, (appId) => systemHost.appName(appId)) };
  },
  store: storeBridge,
};
