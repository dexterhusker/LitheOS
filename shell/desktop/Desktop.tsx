import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from 'react';
import { useSettings } from '@shared/app/mount';
import { formatDateTime } from '@shared/app/formats';
import { useTopic } from '@shared/app/hooks';
import { patternStyle, wallpaperLook } from '@shared/app/wallpaper';
import { DESKTOP_MARGIN, cellSize } from '@shared/desktopGrid';
import { fileKind } from '@shared/app/fileKind';
import { getLanguage, t, tn } from '@shared/i18n';
import type { DesktopItem, DesktopState, DisplayInfo, FileInfo, MenuEntry, Settings } from '@shared/ipc';
import { FileIcon, FolderIcon } from '@shared/ui/icons';

const lithe = window.lithe;
const EMPTY: DesktopState = { items: [], cols: 1, rows: 1 };
const NO_DISPLAY: DisplayInfo = {
  bounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
  workArea: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight },
};
const DRAG_THRESHOLD = 4;

interface Drag {
  names: string[];
  /** The item under the pointer, and whether Ctrl/Shift was held (for a click without drag). */
  clicked: string;
  additive: boolean;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  moved: boolean;
}

interface Band {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  base: Set<string>;
}

/**
 * The desktop: wallpaper plus the items of ~/Desktop on a grid (column 0 on the right, like
 * macOS). Click to select, drag to move (icons snap to the grid; drop on a folder to move
 * into it), drag on empty space to select several, double-click to open, right-click for menus.
 */
export function Desktop() {
  const settings = useSettings();
  const state = useTopic(lithe?.desktop, EMPTY);
  const display = useTopic(lithe?.display, NO_DISPLAY);
  const wallpaper = useTopic<string | null>(lithe?.wallpaper, null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // the desktop window covers the screen; icons live inside the work area
  const cell = cellSize(settings.desktop.iconSize);
  const DESKTOP_CELL_W = cell.w;
  const DESKTOP_CELL_H = cell.h;
  const wa = display.workArea;
  const origin = { x: wa.x - display.bounds.x, y: wa.y - display.bounds.y };
  const cellPos = (col: number, row: number) => ({
    x: origin.x + wa.width - DESKTOP_MARGIN - (col + 1) * DESKTOP_CELL_W,
    y: origin.y + DESKTOP_MARGIN + row * DESKTOP_CELL_H,
  });
  // grid: the nearest cell; free placement: exactly there (fractions of a cell)
  const snap = settings.desktop.arrange === 'grid' ? Math.round : (v: number) => v;
  const cellAt = (x: number, y: number) => ({
    col: snap((origin.x + wa.width - DESKTOP_MARGIN - DESKTOP_CELL_W - x) / DESKTOP_CELL_W),
    row: snap((y - origin.y - DESKTOP_MARGIN) / DESKTOP_CELL_H),
  });

  // when the rename field closes, keys go to the desktop again (F2, Delete, Enter...)
  useEffect(() => {
    if (renaming === null) rootRef.current?.focus();
  }, [renaming]);

  // forget selected names that no longer exist
  useEffect(() => {
    const names = new Set(state.items.map((i) => i.name));
    setSelected((s) => {
      const next = new Set([...s].filter((n) => names.has(n)));
      return next.size === s.size ? s : next;
    });
  }, [state.items]);

  const itemAtPoint = (x: number, y: number, exclude: string[]) =>
    state.items.find((it) => {
      if (exclude.includes(it.name)) return false;
      const p = cellPos(it.col, it.row);
      return x >= p.x && x < p.x + DESKTOP_CELL_W && y >= p.y && y < p.y + DESKTOP_CELL_H;
    });

  // ---------------------------------------------------------------- pointer

  useEffect(() => {
    if (!drag && !band) return;
    const onMove = (e: globalThis.MouseEvent) => {
      if (drag) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        setDrag({ ...drag, dx, dy, moved: drag.moved || Math.hypot(dx, dy) > DRAG_THRESHOLD });
      } else if (band) {
        const next = { ...band, x1: e.clientX, y1: e.clientY };
        setBand(next);
        const [l, r] = [Math.min(next.x0, next.x1), Math.max(next.x0, next.x1)];
        const [tp, b] = [Math.min(next.y0, next.y1), Math.max(next.y0, next.y1)];
        const hit = state.items
          .filter((it) => {
            const p = cellPos(it.col, it.row);
            return p.x + DESKTOP_CELL_W - 12 > l && p.x + 12 < r && p.y + DESKTOP_CELL_H - 12 > tp && p.y + 12 < b;
          })
          .map((it) => it.name);
        setSelected(new Set([...band.base, ...hit]));
      }
    };
    const onUp = (e: globalThis.MouseEvent) => {
      if (drag?.moved && lithe) {
        const target = itemAtPoint(e.clientX, e.clientY, drag.names);
        if (target?.kind === 'folder' && !target.virtual) {
          void lithe.desktop.moveInto(drag.names, target.name);
        } else {
          const moves = drag.names.map((name) => {
            const it = state.items.find((i) => i.name === name)!;
            const p = cellPos(it.col, it.row);
            return { name, ...cellAt(p.x + drag.dx, p.y + drag.dy) };
          });
          lithe.desktop.move(moves);
        }
      }
      // a plain click on an item of a multiple selection selects just that item
      if (drag && !drag.moved && !drag.additive) setSelected(new Set([drag.clicked]));
      setDrag(null);
      setBand(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  });

  const onItemDown = (e: MouseEvent, item: DesktopItem) => {
    if (e.button !== 0 || renaming === item.name) return;
    e.stopPropagation();
    rootRef.current?.focus();
    const additive = e.ctrlKey || e.shiftKey || e.metaKey;
    let sel = selected;
    if (additive) {
      sel = new Set(selected);
      if (sel.has(item.name)) sel.delete(item.name);
      else sel.add(item.name);
    } else if (!selected.has(item.name)) sel = new Set([item.name]);
    setSelected(sel);
    if (sel.has(item.name)) {
      setDrag({ names: [...sel], clicked: item.name, additive, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, moved: false });
    }
  };

  const onBackgroundDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    rootRef.current?.focus();
    if (renaming) return;
    const additive = e.ctrlKey || e.shiftKey || e.metaKey;
    const base = additive ? new Set(selected) : new Set<string>();
    setSelected(base);
    setBand({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, base });
  };

  // ---------------------------------------------------------------- actions

  const open = async (names: string[]) => {
    if (!lithe) return;
    for (const name of names) {
      const res = await lithe.desktop.open(name);
      if (res === 'untrusted') {
        const ok = await lithe.shell.dialog({
          kind: 'confirm',
          title: t('desktop.untrusted.title'),
          message: t('desktop.untrusted.message', { name }),
          confirmLabel: t('desktop.untrusted.confirm'),
          cancelLabel: t('common.cancel'),
        });
        if (ok) lithe.desktop.trustAndOpen(name);
      }
    }
  };

  const trash = (names: string[]) => {
    if (names.length) void lithe?.desktop.trash(names);
  };

  const showInfo = async (name: string) => {
    if (!lithe) return;
    const info = await lithe.desktop.info(name);
    if (!info) return;
    void lithe.shell.dialog({ kind: 'info', title: info.name, icon: info.icon, rows: infoRows(info, settings.time) });
  };

  const onItemMenu = async (e: MouseEvent, item: DesktopItem) => {
    e.preventDefault();
    e.stopPropagation();
    if (!lithe) return;
    let sel = selected;
    if (!selected.has(item.name)) {
      sel = new Set([item.name]);
      setSelected(sel);
    }
    const names = [...sel];
    const single = names.length === 1;
    // the home folder, the Trash and drives only open
    const places = names.some((n) => state.items.find((i) => i.name === n)?.virtual);
    const items: MenuEntry[] = places
      ? [{ id: 'open', label: t('desktop.open') }]
      : [
          { id: 'open', label: t('desktop.open') },
          null,
          { id: 'rename', label: t('desktop.rename'), disabled: !single },
          { id: 'info', label: t('desktop.info'), disabled: !single },
          null,
          { id: 'trash', label: t('desktop.trash'), danger: true },
        ];
    const choice = await lithe.shell.menu({ items, anchor: { x: e.clientX, y: e.clientY, width: 0, height: 0 }, placement: 'pointer' });
    if (choice === 'open') void open(names);
    else if (choice === 'rename') setRenaming(item.name);
    else if (choice === 'info') void showInfo(item.name);
    else if (choice === 'trash') trash(names);
  };

  const onBackgroundMenu = async (e: MouseEvent) => {
    e.preventDefault();
    if (!lithe) return;
    setSelected(new Set());
    const items: MenuEntry[] = [
      { id: 'folder', label: t('desktop.newFolder') },
      null,
      { id: 'wallpaper', label: t('desktop.changeWallpaper') },
    ];
    if (settings.wallpaper !== 'default') items.push({ id: 'defaultWallpaper', label: t('desktop.defaultWallpaper') });
    const at = { x: e.clientX, y: e.clientY };
    const choice = await lithe.shell.menu({ items, anchor: { ...at, width: 0, height: 0 }, placement: 'pointer' });
    if (choice === 'folder') {
      const cell = cellAt(at.x - DESKTOP_CELL_W / 2, at.y - DESKTOP_CELL_H / 2);
      const res = await lithe.desktop.newFolder(cell.col, cell.row);
      if (res.ok && res.name) {
        setSelected(new Set([res.name]));
        setRenaming(res.name);
      }
    } else if (choice === 'wallpaper') lithe.desktop.chooseWallpaper();
    else if (choice === 'defaultWallpaper') lithe.settings.set({ wallpaper: 'default' });
  };

  const onKey = (e: ReactKeyboardEvent) => {
    if (renaming) return;
    const names = [...selected];
    if (e.key === 'Enter' && names.length) void open(names);
    else if (e.key === 'F2' && names.length === 1 && !names[0]!.startsWith('::')) setRenaming(names[0]!);
    else if (e.key === 'Delete' && names.length) trash(names.filter((n) => !n.startsWith('::')));
    else if (e.key === 'Escape') setSelected(new Set());
    else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) setSelected(new Set(state.items.map((i) => i.name)));
    else return;
    e.preventDefault();
  };

  // ---------------------------------------------------------------- render

  const look = wallpaperLook(settings.wallpaper, wallpaper, { fit: settings.appearance.wallpaperFit, matte: settings.appearance.matte });
  const pattern = patternStyle(settings.appearance);
  const dropTarget = drag?.moved ? itemAtPoint(drag.startX + drag.dx, drag.startY + drag.dy, drag.names) : undefined;

  return (
    <main
      ref={rootRef}
      tabIndex={-1}
      className={`relative h-full w-full overflow-hidden outline-none ${look.className}`}
      style={look.style}
      onMouseDownCapture={() => lithe?.windows.desktopClicked()}
      onMouseDown={onBackgroundDown}
      onContextMenu={onBackgroundMenu}
      onKeyDown={onKey}
    >
      {pattern && <div style={pattern} aria-hidden />}
      {state.items.map((item) => {
        const p = cellPos(item.col, item.row);
        const isSel = selected.has(item.name);
        const dragging = drag?.moved && drag.names.includes(item.name);
        return (
          <div
            key={item.name}
            className="absolute flex flex-col items-center gap-1 pt-1"
            style={{
              left: p.x,
              top: p.y,
              width: DESKTOP_CELL_W,
              height: DESKTOP_CELL_H,
              transform: dragging ? `translate(${drag!.dx}px, ${drag!.dy}px)` : undefined,
              opacity: dragging ? 0.75 : 1,
              zIndex: dragging ? 10 : 1,
              transition: drag ? undefined : 'left 120ms ease-out, top 120ms ease-out',
            }}
            onMouseDown={(e) => onItemDown(e, item)}
            onDoubleClick={() => void open([item.name])}
            onContextMenu={(e) => void onItemMenu(e, item)}
          >
            <span
              style={{ width: cell.icon, height: cell.icon }}
              className={`flex items-center justify-center rounded-[8px] ${
                isSel || dropTarget?.name === item.name ? 'bg-selection ring-1 ring-[var(--lithe-focus-ring)]' : ''
              }`}
            >
              <ItemIcon item={item} />
            </span>
            {renaming === item.name ? (
              <RenameField
                initial={item.name}
                onDone={async (next) => {
                  if (next === null || next === item.name || !lithe) {
                    setRenaming(null);
                    return true;
                  }
                  const res = await lithe.desktop.rename(item.name, next);
                  if (res.ok) {
                    setRenaming(null);
                    setSelected(new Set([next]));
                    return true;
                  }
                  return false;
                }}
              />
            ) : (
              <span
                className={`line-clamp-2 max-w-[90px] break-words rounded-[4px] px-1 text-center text-[12px] leading-[1.25] ${
                  isSel
                    ? 'bg-accent text-on-accent'
                    : wallpaper
                      ? 'text-[var(--lithe-label-on-picture)] [text-shadow:var(--lithe-label-shadow-on-picture)]'
                      : 'text-text [text-shadow:var(--lithe-label-shadow)]'
                }`}
              >
                {item.label}
              </span>
            )}
          </div>
        );
      })}
      {band && (
        <div
          className="pointer-events-none absolute border border-accent bg-selection"
          style={{
            left: Math.min(band.x0, band.x1),
            top: Math.min(band.y0, band.y1),
            width: Math.abs(band.x1 - band.x0),
            height: Math.abs(band.y1 - band.y0),
          }}
        />
      )}
    </main>
  );
}

function ItemIcon({ item }: { item: DesktopItem }) {
  const [broken, setBroken] = useState(false);
  if (item.icon && !broken) {
    return (
      <img
        src={item.icon}
        alt=""
        draggable={false}
        className="max-h-[87%] max-w-[87%] object-contain"
        onError={() => setBroken(true)}
      />
    );
  }
  return item.kind === 'folder' ? (
    <FolderIcon size={48} className="text-accent" />
  ) : (
    <FileIcon size={48} className="text-muted" />
  );
}

/** Inline rename: Enter saves, Esc cancels, clicking elsewhere saves. A taken name shakes. */
function RenameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => Promise<boolean> }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);

  const shake = () => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.animate(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }],
      { duration: 300 }
    );
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // select the name without the extension, like other desktops
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);

  const commit = async (v: string | null) => {
    if (busy.current) return;
    const name = v?.trim() ?? null;
    if (name !== null && (!name || name.includes('/'))) {
      shake();
      return;
    }
    busy.current = true;
    const ok = await onDone(name);
    busy.current = false;
    if (!ok) shake();
  };

  return (
    <textarea
      ref={ref}
      value={value}
      rows={2}
      spellCheck={false}
      aria-label={t('desktop.rename')}
      onChange={(e) => setValue(e.target.value.replace(/\n/g, ''))}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          void commit(value);
        } else if (e.key === 'Escape') void commit(null);
      }}
      onBlur={() => void commit(value)}
      className="w-[92px] resize-none rounded-[4px] border border-accent bg-field px-1 text-center text-[12px] leading-[1.25] text-text outline-none"
    />
  );
}

function infoRows(info: FileInfo, time: Settings['time']): [string, string][] {
  const lang = getLanguage();
  const kind =
    info.kind === 'folder'
      ? t('info.kind.folder')
      : info.kind === 'app'
        ? t('info.kind.app')
        : `${fileKind(info.mime, info.name)} (${info.mime})`;
  const size =
    info.kind === 'folder'
      ? tn('info.items', info.size)
      : info.size < 1000
        ? tn('info.bytes', info.size)
        : new Intl.NumberFormat(lang, {
            style: 'unit',
            unit: info.size < 1e6 ? 'kilobyte' : info.size < 1e9 ? 'megabyte' : 'gigabyte',
            maximumFractionDigits: 1,
          }).format(info.size / (info.size < 1e6 ? 1e3 : info.size < 1e9 ? 1e6 : 1e9));
  const where = info.path.slice(0, info.path.lastIndexOf('/')) || '/';
  const modified = formatDateTime(new Date(info.modified), time, lang);
  return [
    [t('info.kind'), kind],
    [t('info.size'), size],
    [t('info.where'), where],
    [t('info.modified'), modified],
  ];
}
