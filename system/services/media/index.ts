import type { MediaState } from '../../../shared/ipc';
import { debounce, useFakes } from '../../env';
import { call, getAll, getSessionBus, onSignals } from '../../dbus';
import { handle, isStr, topic } from '../../hub';

/**
 * What is playing (MPRIS: any player on the session bus — Firefox, VLC, Rhythmbox...), and
 * play/pause/next/previous. The lock screen shows it (Personalisation → Lock Screen).
 * Watched through D-Bus signals: a player starting or stopping, its PropertiesChanged.
 */

const PREFIX = 'org.mpris.MediaPlayer2.';
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';

const state = topic<MediaState | null>('media', null);
let fakePlaying = true;

async function read(): Promise<void> {
  if (useFakes) {
    state.set({ player: 'fake', app: 'Music', title: 'Clair de lune', artist: 'Claude Debussy', playing: fakePlaying, canNext: true, canPrevious: true });
    return;
  }
  const bus = await getSessionBus();
  if (!bus) return;
  try {
    const [names] = (await call(bus, 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames')) as [string[]];
    const players = (names ?? []).filter((n) => n.startsWith(PREFIX));
    let best: MediaState | null = null;
    for (const p of players) {
      const props = await getAll(bus, p, PATH, PLAYER).catch(() => null);
      if (!props) continue;
      const meta = (props.Metadata ?? {}) as Record<string, unknown>;
      const status = props.PlaybackStatus as string;
      if (status === 'Stopped' && !meta['xesam:title']) continue;
      const root = await getAll(bus, p, PATH, 'org.mpris.MediaPlayer2').catch(() => ({}) as Record<string, unknown>);
      const s: MediaState = {
        player: p,
        app: String(root.Identity ?? p.slice(PREFIX.length)),
        title: String(meta['xesam:title'] ?? ''),
        artist: Array.isArray(meta['xesam:artist']) ? (meta['xesam:artist'] as string[]).join(', ') : '',
        playing: status === 'Playing',
        canNext: props.CanGoNext === true,
        canPrevious: props.CanGoPrevious === true,
      };
      // the one playing wins; else the first one with something loaded
      if (!best || (s.playing && !best.playing)) best = s;
    }
    state.set(best);
  } catch (e) {
    console.error('[media] cannot read players:', (e as Error).message);
  }
}

export const getMedia = (): MediaState | null => state.get();

export async function mediaCommand(what: 'PlayPause' | 'Next' | 'Previous'): Promise<boolean> {
  const s = state.get();
  if (!s) return false;
  if (useFakes) {
    if (what === 'PlayPause') fakePlaying = !fakePlaying;
    await read();
    return true;
  }
  const bus = await getSessionBus();
  if (!bus) return false;
  try {
    await call(bus, s.player, PATH, PLAYER, what);
    return true;
  } catch {
    return false;
  }
}

export function startMedia(): void {
  void read();
  if (useFakes) {
    handle('media:command', (_e, what) => (isStr(what) && ['PlayPause', 'Next', 'Previous'].includes(what) ? mediaCommand(what as 'PlayPause') : false));
    return;
  }
  void getSessionBus().then(async (bus) => {
    if (!bus) return;
    const soon = debounce(() => void read(), 250);
    // players appearing/leaving, and their properties changing
    await onSignals(bus, `type='signal',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0namespace='org.mpris.MediaPlayer2'`, () => true, soon).catch(() => undefined);
    await onSignals(bus, `type='signal',interface='org.freedesktop.DBus.Properties',path='${PATH}'`, () => true, soon).catch(() => undefined);
  });
  handle('media:command', (_e, what) => (isStr(what) && ['PlayPause', 'Next', 'Previous'].includes(what) ? mediaCommand(what as 'PlayPause') : false));
}
