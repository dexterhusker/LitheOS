import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { useSettings } from '@shared/app/mount';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { AppInfo, MenuEntry, WindowsState } from '@shared/ipc';
import { AppIcon } from '@shared/ui/AppIcon';
import { GridIcon } from '@shared/ui/icons';
import { useContentSize } from '@shared/ui/Panel';

const lithe = window.lithe;
const NO_WINDOWS: WindowsState = { windows: [], activeId: null, frontApp: null, background: [] };

/**
 * Hovered icon grows to this, neighbours a little. The dock keeps room for it inside itself
 * (the window never grows on hover), and the gap between icons keeps them from overlapping.
 */
/** How much the icon under the pointer grows (Personalisation → Desktop & Dock). */
const MAX_SCALE = { low: 1.12, medium: 1.2, high: 1.38 } as const;
/** How high a launching icon jumps, as a share of the icon size. */
const BOUNCE = 0.45;
/** Space between the dock and the screen edge (inside the window when auto-hiding). */
const EDGE_GAP = 8;

interface Item {
  key: string;
  kind: 'launcher' | 'app' | 'window';
  /** App id, or the WM_CLASS of windows that match no installed app. */
  target: string;
  name: string;
  icon: string | null;
  running: boolean;
  pinned: boolean;
}

/**
 * The dock: launcher, pinned apps, then running apps that aren't pinned. Along the bottom, or
 * down the left or right edge (Settings → Personalisation). The window is as big as this
 * element (it reports its size); it only grows while an icon bounces. The hovered icon's name
 * is shown by the system in its own small window (system/surfaces/dock.ts).
 */
export function Dock() {
  const settings = useSettings();
  const apps = useTopic<AppInfo[]>(lithe?.apps, []);
  const windows = useTopic(lithe?.windows, NO_WINDOWS);
  const hidden = useTopic<boolean>(lithe?.dock.hidden, false);
  const size = settings.dock.iconSize;
  const gap = Math.round(size / 6);
  const position = settings.dock.position;
  const vertical = position !== 'bottom';

  const [hover, setHover] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [pointer, setPointer] = useState<number | null>(null);
  const [launching, setLaunching] = useState<Set<string>>(new Set());

  const rootRef = useContentSize<HTMLDivElement>();
  const barRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());

  const items = useMemo<Item[]>(() => {
    const byId = new Map(apps.map((a) => [a.id, a]));
    const runningApps = new Set([...(windows.windows.map((w) => w.appId).filter(Boolean) as string[]), ...windows.background]);
    const out: Item[] = [
      { key: 'launcher', kind: 'launcher', target: '', name: t('dock.launcher'), icon: null, running: false, pinned: true },
    ];
    for (const id of settings.dock.pinned) {
      const a = byId.get(id);
      if (a) out.push({ key: id, kind: 'app', target: id, name: a.name, icon: a.icon, running: runningApps.has(id), pinned: true });
    }
    const seen = new Set(out.map((i) => i.key));
    for (const w of windows.windows) {
      const key = w.appId ?? `class:${w.wmClass}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = w.appId ? byId.get(w.appId) : undefined;
      out.push({
        key,
        kind: w.appId ? 'app' : 'window',
        target: w.appId ?? w.wmClass,
        name: a?.name ?? (w.wmClass || w.title),
        icon: a?.icon ?? w.icon,
        running: true,
        pinned: false,
      });
    }
    // kept running with no window: still in the Dock (click brings it back, right-click quits)
    for (const id of windows.background) {
      const a = byId.get(id);
      if (a && !seen.has(id)) out.push({ key: id, kind: 'app', target: id, name: a.name, icon: a.icon, running: true, pinned: false });
    }
    return out;
    // settings.language: the launcher label is translated here
  }, [apps, windows, settings.dock.pinned, settings.language]);

  // A launched app stops bouncing when its window appears (or after a while).
  useEffect(() => {
    if (!launching.size) return;
    const still = new Set([...launching].filter((k) => !items.find((i) => i.key === k)?.running));
    if (still.size !== launching.size) setLaunching(still);
  }, [items, launching]);

  // The resting thickness is what the screen reserves for the dock along its edge.
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      lithe?.dock.setRestSize(vertical ? r.width : r.height);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el, { box: 'border-box' });
    return () => ro.disconnect();
  }, [vertical]);

  const hovering = hover || menuFor !== null;
  useEffect(() => {
    lithe?.dock.setHover(hovering);
    if (!hovering) setPointer(null);
  }, [hovering]);

  /** How many windows each app (or WM_CLASS) has: several get previews on hover. */
  const windowCount = useMemo(() => {
    const n = new Map<string, number>();
    for (const w of windows.windows) {
      const k = w.appId ?? w.wmClass;
      n.set(k, (n.get(k) ?? 0) + 1);
    }
    return n;
  }, [windows]);

  /** The icon's span across the whole dock (the name and previews go outside the dock). */
  const spanOf = (item: Item) => {
    const el = itemRefs.current.get(item.key);
    const bar = barRef.current?.getBoundingClientRect();
    if (!el || !bar) return null;
    const r = el.getBoundingClientRect();
    return vertical
      ? { x: bar.x, y: r.y, width: bar.width, height: r.height }
      : { x: r.x, y: bar.y, width: r.width, height: bar.height };
  };

  const previewTimer = useRef<number | null>(null);
  const clearPreviewTimer = () => {
    if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
    previewTimer.current = null;
  };

  /** Hovering an icon: its name at once, or (several windows) their previews after a moment. */
  const onItemEnter = (item: Item) => {
    clearPreviewTimer();
    const span = spanOf(item);
    if (!lithe || !span || hidden || menuFor !== null) return;
    if (settings.dock.previews && item.kind !== 'launcher' && (windowCount.get(item.target) ?? 0) >= 2) {
      lithe.shell.tip(null);
      lithe.dock.preview(null);
      previewTimer.current = window.setTimeout(() => {
        previewTimer.current = null;
        const again = spanOf(item);
        if (again) lithe.dock.preview(item.target, again);
      }, 250);
      return;
    }
    lithe.dock.preview(null);
    lithe.shell.tip(item.name, span, position === 'bottom' ? 'above' : position === 'left' ? 'right' : 'left');
  };

  const maxScale = MAX_SCALE[settings.dock.magnifyStrength];
  const scaleOf = (key: string) => {
    if (!settings.dock.magnify || pointer === null || hidden) return 1;
    const el = itemRefs.current.get(key);
    if (!el) return 1;
    const r = el.getBoundingClientRect();
    const d = Math.abs(pointer - (vertical ? r.top + r.height / 2 : r.left + r.width / 2));
    const range = size * 1.6;
    if (d >= range) return 1;
    return 1 + (maxScale - 1) * ((Math.cos((Math.PI * d) / range) + 1) / 2);
  };

  const activate = async (item: Item) => {
    if (!lithe) return;
    if (item.kind === 'launcher') lithe.shell.toggle('launcher');
    else if (item.kind === 'window') lithe.windows.toggleClass(item.target);
    else {
      if (!item.running && settings.dock.bounce) setLaunching((s) => new Set(s).add(item.key));
      const res = await lithe.windows.toggleApp(item.target);
      if (!res.ok) setLaunching((s) => new Set([...s].filter((k) => k !== item.key)));
      else if (!item.running) {
        setTimeout(() => setLaunching((s) => new Set([...s].filter((k) => k !== item.key))), 8000);
      }
    }
  };

  const openMenu = async (e: MouseEvent<HTMLElement>, item: Item) => {
    e.preventDefault();
    if (!lithe || item.kind === 'launcher') return;
    const entries: MenuEntry[] = [];
    if (item.kind === 'app') {
      entries.push({ id: 'open', label: item.running ? t('dock.newWindow') : t('dock.open') });
      entries.push(null, { id: 'pin', label: t('dock.keepInDock'), checked: item.pinned });
    }
    if (item.running) entries.push(null, { id: 'quit', label: t('dock.quit') });
    while (entries[0] === null) entries.shift();
    const r = e.currentTarget.getBoundingClientRect();
    setMenuFor(item.key);
    clearPreviewTimer();
    lithe.shell.tip(null);
    lithe.dock.preview(null);
    const choice = await lithe.shell.menu({
      items: entries,
      anchor: { x: r.x, y: r.y, width: r.width, height: r.height },
      // beside the dock, towards the middle of the screen
      placement: position === 'left' ? 'right' : position === 'right' ? 'left' : 'above',
    });
    setMenuFor(null);
    if (choice === 'open') {
      if (!item.running && settings.dock.bounce) setLaunching((s) => new Set(s).add(item.key));
      void lithe.apps.launch(item.target, [], item.running);
    } else if (choice === 'pin') {
      if (item.pinned) lithe.dock.unpin(item.target);
      else lithe.dock.pin(item.target);
    } else if (choice === 'quit') lithe.windows.closeApp(item.target);
  };

  const glass = lithe?.compositing ?? false;
  // magnified icons grow away from the screen edge, into the dock's own padding on that side
  const growth = settings.dock.magnify ? Math.ceil(size * (maxScale - 1)) : 0;
  const inner = Math.max(6, growth);
  // while an icon bounces the window has room for the jump (only with see-through windows;
  // without a compositor that room would be a solid block)
  const bounce = Math.round(size * BOUNCE);
  const headroom = launching.size > 0 && glass && !hidden ? bounce + 4 : 0;
  const edgeGap = settings.dock.autoHide || settings.dock.smartHide ? EDGE_GAP : 0;

  // Content hangs from the screen edge, so nothing moves when the window grows for a bounce.
  const rootStyle: CSSProperties =
    position === 'bottom'
      ? { paddingTop: headroom, paddingBottom: edgeGap }
      : position === 'left'
        ? { paddingRight: headroom, paddingLeft: edgeGap }
        : { paddingLeft: headroom, paddingRight: edgeGap };
  // auto-hide: slide out over the screen edge, and back in
  rootStyle.transform = hidden
    ? position === 'bottom'
      ? 'translateY(100%)'
      : position === 'left'
        ? 'translateX(-100%)'
        : 'translateX(100%)'
    : 'none';
  const outer =
    position === 'bottom' ? 'items-end justify-center' : position === 'left' ? 'items-center justify-start' : 'items-center justify-end';
  const origin = position === 'bottom' ? 'bottom center' : position === 'left' ? 'center left' : 'center right';
  const barPadding =
    position === 'bottom'
      ? { paddingTop: inner }
      : position === 'left'
        ? { paddingRight: inner }
        : { paddingLeft: inner };
  const bounceTo = position === 'bottom' ? `translateY(-${bounce}px)` : position === 'left' ? `translateX(${bounce}px)` : `translateX(-${bounce}px)`;

  return (
    <div
      className={`flex h-full w-full ${outer}`}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => {
        setHover(false);
        clearPreviewTimer();
        lithe?.shell.tip(null);
        lithe?.dock.preview(null);
      }}
    >
      <div
        ref={rootRef}
        className={`inline-flex shrink-0 transition-[transform,opacity] duration-200 ease-out ${hidden ? 'opacity-0' : ''} ${
          vertical ? 'flex-row items-center' : 'flex-col items-center justify-end'
        } ${position === 'right' ? 'justify-end' : ''}`}
        style={rootStyle}
        onMouseMove={(e) => setPointer(vertical ? e.clientY : e.clientX)}
      >
        <div
          ref={barRef}
          className={`flex border border-line ${
            vertical ? `flex-col items-center py-1.5 ${position === 'left' ? 'pl-1' : 'pr-1'}` : 'items-end px-1.5 pb-1'
          } ${glass ? 'rounded-[var(--lithe-radius-lg)] bg-surface' : 'bg-surface-solid'}`}
          style={{ gap, ...barPadding }}
        >
          {items.map((item, i) => {
            const scale = scaleOf(item.key);
            const separator = i > 0 && !item.pinned && items[i - 1]!.pinned;
            const dot = <span className={`h-1 w-1 shrink-0 rounded-full bg-text ${item.running && settings.dock.showIndicators ? 'opacity-70' : 'opacity-0'}`} />;
            return (
              <div key={item.key} className={`flex ${vertical ? 'flex-col items-center' : 'items-end'}`} style={{ gap }}>
                {separator && (
                  <span className={vertical ? 'mx-2 h-px self-stretch bg-line-strong' : 'mb-2 w-px self-stretch bg-line-strong'} />
                )}
                <button
                  type="button"
                  ref={(el) => {
                    if (el) itemRefs.current.set(item.key, el);
                    else itemRefs.current.delete(item.key);
                  }}
                  aria-label={item.name}
                  onClick={() => void activate(item)}
                  onContextMenu={(e) => void openMenu(e, item)}
                  onMouseEnter={() => onItemEnter(item)}
                  className={`flex items-center gap-[3px] outline-none ${
                    position === 'bottom' ? 'flex-col' : position === 'left' ? 'flex-row-reverse' : 'flex-row'
                  }`}
                >
                  <span
                    className="flex items-center justify-center transition-transform duration-75 ease-out active:brightness-90"
                    style={
                      {
                        width: size,
                        height: size,
                        transform: `scale(${scale})`,
                        transformOrigin: origin,
                        '--lithe-bounce-to': bounceTo,
                        animation: launching.has(item.key) ? 'lithe-dock-bounce 0.75s ease-in-out infinite' : undefined,
                      } as CSSProperties
                    }
                  >
                    {item.kind === 'launcher' ? (
                      <span
                        className="flex h-full w-full items-center justify-center rounded-[22%] text-on-tile"
                        style={{ background: 'var(--lithe-icon-tile)' }}
                      >
                        <GridIcon size={Math.round(size * 0.55)} />
                      </span>
                    ) : (
                      <AppIcon src={item.icon} name={item.name} size={size} />
                    )}
                  </span>
                  {dot}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
