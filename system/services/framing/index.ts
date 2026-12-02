import { screen } from 'electron';
import { EV, getX11, PROPERTY_NOTIFY, type X11 } from '../../x11client';
import { isLitheAppWindow, isShellWindow } from '../windows';
import { framedHints, isFixedSize, mustFrame } from './rule';

/**
 * Keeps other apps' windows inside LitheOS's frame: when a normal app window asks openbox for
 * no title bar without drawing one itself (rule.ts), that request is changed, and openbox
 * decorates the window. Watched through X property events.
 */

const NAMES = [
  '_NET_CLIENT_LIST', '_MOTIF_WM_HINTS', '_NET_WM_WINDOW_TYPE', '_NET_WM_WINDOW_TYPE_NORMAL', '_NET_WM_WINDOW_TYPE_DIALOG',
  '_NET_WM_WINDOW_TYPE_SPLASH', '_NET_WM_WINDOW_TYPE_UTILITY', 'WM_TRANSIENT_FOR', '_GTK_FRAME_EXTENTS', '_NET_WM_STATE',
  '_NET_WM_STATE_FULLSCREEN', '_NET_WM_STATE_SKIP_TASKBAR', 'WM_NORMAL_HINTS', '_NET_WM_PID',
];
const A: Record<string, number> = {};

/** An app that keeps asking is left alone after this many changes (no tug of war). */
const MAX_CHANGES = 3;
const changes = new Map<number, number>();
const seen = new Set<number>();
let x11: X11 | null = null;

async function typeName(types: number[]): Promise<string | null> {
  if (!types.length) return null;
  return NAMES.find((n) => n.startsWith('_NET_WM_WINDOW_TYPE_') && A[n] === types[0]) ?? 'other';
}

async function coversScreen(wid: number): Promise<boolean> {
  const g = await new Promise<{ width: number; height: number } | null>((resolve) =>
    x11!.X.GetGeometry(wid, (err, v) => resolve(err ? null : v))
  );
  if (!g) return false;
  return screen.getAllDisplays().some((d) => g.width >= d.bounds.width * d.scaleFactor && g.height >= d.bounds.height * d.scaleFactor);
}

async function check(wid: number): Promise<void> {
  const x = x11!;
  if ((changes.get(wid) ?? 0) >= MAX_CHANGES) return;
  try {
    const motif = await x.getWords(wid, A._MOTIF_WM_HINTS!);
    if (!motif.length) return;
    const [types, transient, gtkFrame, wmState, size, pid] = await Promise.all([
      x.getWords(wid, A._NET_WM_WINDOW_TYPE!),
      x.getWords(wid, A.WM_TRANSIENT_FOR!),
      x.getWords(wid, A._GTK_FRAME_EXTENTS!),
      x.getWords(wid, A._NET_WM_STATE!),
      x.getWords(wid, A.WM_NORMAL_HINTS!),
      x.getWords(wid, A._NET_WM_PID!),
    ]);
    const facts = {
      motif,
      type: await typeName(types),
      transient: transient.length > 0 && transient[0] !== 0,
      ownFrame: gtkFrame.length > 0,
      fullscreen: wmState.includes(A._NET_WM_STATE_FULLSCREEN!),
      skipTaskbar: wmState.includes(A._NET_WM_STATE_SKIP_TASKBAR!),
      fixedSize: isFixedSize(size),
      coversScreen: await coversScreen(wid),
      ours: pid[0] === process.pid || isLitheAppWindow(wid) || isShellWindow(wid),
    };
    if (!mustFrame(facts)) return;
    changes.set(wid, (changes.get(wid) ?? 0) + 1);
    const data = Buffer.alloc(20);
    framedHints(motif).forEach((v, i) => data.writeUInt32LE(v, i * 4));
    x.X.ChangeProperty(0, wid, A._MOTIF_WM_HINTS!, A._MOTIF_WM_HINTS!, 32, data);
    console.log(`[framing] window 0x${wid.toString(16)} asked for no title bar: framed`);
  } catch {
    // closed meanwhile
  }
}

async function readList(): Promise<void> {
  const x = x11!;
  const list = await x.getWords(x.root, A._NET_CLIENT_LIST!).catch(() => [] as number[]);
  const now = new Set(list);
  for (const wid of seen) {
    if (now.has(wid)) continue;
    seen.delete(wid);
    changes.delete(wid);
  }
  for (const wid of list) {
    if (seen.has(wid)) continue;
    seen.add(wid);
    x.select(wid, EV.PROPERTY_CHANGE); // some apps ask only after appearing
    void check(wid);
  }
}

export async function startFraming(): Promise<void> {
  x11 = await getX11();
  if (!x11) return;
  for (const n of NAMES) A[n] = await x11.atom(n);
  x11.onEvent((ev) => {
    if (ev.type !== PROPERTY_NOTIFY) return;
    if (ev.wid === x11!.root) {
      if (ev.atom === A._NET_CLIENT_LIST) void readList();
    } else if (ev.atom === A._MOTIF_WM_HINTS && seen.has(ev.wid)) void check(ev.wid);
  });
  x11.selectRoot(EV.PROPERTY_CHANGE);
  await readList();
}
