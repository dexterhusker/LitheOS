import { useSettings } from '../app/mount';
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useTopic } from '../app/hooks';
import { HEADER_HEIGHT } from '../frame';
import { t } from '../i18n';
import type { DragHandle, FrameState } from '../ipc';
import { CloseIcon, EnterFullScreenIcon, ExitFullScreenIcon, MinimizeIcon } from './icons';

const lithe = window.lithe;
const NO_FRAME: FrameState = { maximized: false, fullscreen: false, focused: true };

/** Elements that keep their own mouse behaviour inside the header. */
const INTERACTIVE = 'button, input, textarea, select, a, [role="tab"], [data-no-drag]';

/**
 * Starts a header/edge drag: system/ moves or resizes the window to follow the pointer
 * (screen coordinates), so a filled window can be dragged out and the window guard sees the
 * move. Moves are sent at most once per frame.
 */
function beginDrag(e: ReactMouseEvent, handle: DragHandle): void {
  if (e.button !== 0 || !lithe) return;
  if (handle === 'move' && (e.target as HTMLElement).closest(INTERACTIVE)) return;
  e.preventDefault();
  lithe.frame.drag('start', handle, e.screenX, e.screenY);
  let pending: { x: number; y: number } | null = null;
  let raf = 0;
  const move = (ev: MouseEvent) => {
    pending = { x: ev.screenX, y: ev.screenY };
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (pending) lithe.frame.drag('move', handle, pending.x, pending.y);
    });
  };
  const up = (ev: MouseEvent) => {
    cancelAnimationFrame(raf);
    lithe.frame.drag('move', handle, ev.screenX, ev.screenY);
    lithe.frame.drag('end', handle, ev.screenX, ev.screenY);
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/** The frame's state (maximised, full screen, focused). */
export const useFrame = () => useTopic(lithe?.frame.state, NO_FRAME);

/** Paths the app is opened with, now and later ("open this file too"). */
export function useOpenPaths(cb: (paths: string[]) => void): void {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => lithe?.frame.onOpen((p) => ref.current(p)), []);
}

const EDGES: { handle: DragHandle; className: string }[] = [
  { handle: 'n', className: 'left-2 right-2 top-0 h-[5px] cursor-ns-resize' },
  { handle: 's', className: 'bottom-0 left-2 right-2 h-[5px] cursor-ns-resize' },
  { handle: 'w', className: 'bottom-2 left-0 top-2 w-[5px] cursor-ew-resize' },
  { handle: 'e', className: 'bottom-2 right-0 top-2 w-[5px] cursor-ew-resize' },
  { handle: 'nw', className: 'left-0 top-0 h-3 w-3 cursor-nwse-resize' },
  { handle: 'ne', className: 'right-0 top-0 h-3 w-3 cursor-nesw-resize' },
  { handle: 'sw', className: 'bottom-0 left-0 h-3 w-3 cursor-nesw-resize' },
  { handle: 'se', className: 'bottom-0 right-0 h-3 w-3 cursor-nwse-resize' },
];

/**
 * The window of every LitheOS app: its own header with the controls on the right
 * (minimise | full screen | close), the title, and room for the app's toolbar (`left`,
 * `right`). The header moves the window and a double-click fills the screen; while full
 * screen the header doesn't move anything and only the same button exits.
 */
export function AppFrame({
  title,
  left,
  right,
  children,
  onClose,
}: {
  title: string;
  left?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  /** Asked before closing (e.g. unsaved changes); default: close. */
  onClose?: () => void;
}) {
  const frame = useFrame();
  const movable = !frame.fullscreen;
  useEffect(() => {
    document.title = title;
  }, [title]);

  const left_ = useSettings().appearance.controlsLeft;
  const controls = <WindowControls fullscreen={frame.fullscreen} onClose={onClose} left={left_} />;

  return (
    <div className={`relative flex h-full flex-col bg-bg text-text ${frame.focused ? '' : '[&_header]:opacity-90'}`}>
      <header
        className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-solid px-3"
        style={{ height: HEADER_HEIGHT }}
        onMouseDown={(e) => movable && beginDrag(e, 'move')}
        onDoubleClick={(e) => {
          if (movable && !(e.target as HTMLElement).closest(INTERACTIVE)) lithe?.frame.toggleMaximize();
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {left_ && controls}
          {left}
        </div>
        <div className={`pointer-events-none truncate text-[13px] font-semibold ${frame.focused ? 'text-text' : 'text-muted'}`}>
          {title}
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
          {right}
          {!left_ && controls}
        </div>
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
      {movable &&
        !frame.maximized &&
        EDGES.map((edge) => (
          <div key={edge.handle} className={`absolute z-50 ${edge.className}`} onMouseDown={(e) => beginDrag(e, edge.handle)} />
        ))}
    </div>
  );
}

/**
 * Minimise | full screen | close, in the style chosen in Settings → Personalisation → Theme:
 * minimal (round icon buttons), pills, dots (traffic lights) or hairline. On the left they
 * go close | minimise | full screen, as macOS has them.
 */
function WindowControls({ fullscreen, onClose, left }: { fullscreen: boolean; onClose?: () => void; left: boolean }) {
  const style = useSettings().appearance.controls;
  const fsLabel = fullscreen ? t('frame.exitFullScreen') : t('frame.fullScreen');
  const buttons = [
    { id: 'min', label: t('frame.minimize'), icon: <MinimizeIcon size={style === 'hairline' ? 13 : 15} />, act: () => lithe?.frame.minimize() },
    {
      id: 'full',
      label: fsLabel,
      icon: fullscreen ? <ExitFullScreenIcon size={style === 'hairline' ? 13 : 15} /> : <EnterFullScreenIcon size={style === 'hairline' ? 13 : 15} />,
      act: () => lithe?.frame.toggleFullScreen(),
    },
    { id: 'close', label: t('frame.close'), icon: <CloseIcon size={style === 'hairline' ? 13 : 15} />, act: () => (onClose ? onClose() : lithe?.frame.close()) },
  ];
  const ordered = left ? [buttons[2]!, buttons[0]!, buttons[1]!] : buttons;
  const cls = (id: string): string => {
    switch (style) {
      case 'pills':
        return `flex h-[18px] w-[30px] items-center justify-center rounded-full text-muted transition-colors ${
          id === 'close' ? 'bg-control hover:bg-danger hover:text-on-accent' : 'bg-control hover:bg-pressed hover:text-text'
        } [&_svg]:h-3 [&_svg]:w-3`;
      case 'dots':
        return `group flex h-[13px] w-[13px] items-center justify-center rounded-full border border-[var(--lithe-dot-border)] ${
          id === 'close' ? 'bg-[var(--lithe-dot-close)]' : id === 'min' ? 'bg-[var(--lithe-dot-min)]' : 'bg-[var(--lithe-dot-full)]'
        } text-[var(--lithe-dot-glyph)] [&_svg]:h-[9px] [&_svg]:w-[9px] [&_svg]:opacity-0 hover:[&_svg]:opacity-100`;
      case 'hairline':
        return `flex h-6 w-6 items-center justify-center text-muted transition-colors hover:text-text ${id === 'close' ? 'hover:!text-danger' : ''}`;
      default:
        return `flex h-7 w-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-text ${
          id === 'close' ? 'hover:!bg-danger hover:!text-on-accent' : ''
        }`;
    }
  };
  return (
    <div className={`flex items-center ${style === 'dots' ? 'gap-2 px-1' : style === 'pills' ? 'gap-1.5' : 'gap-0.5'} ${left ? 'mr-1' : 'ml-1'}`}>
      {ordered.map((b) => (
        <button key={b.id} type="button" className={cls(b.id)} aria-label={b.label} data-tip={b.label} onClick={b.act}>
          {b.icon}
        </button>
      ))}
    </div>
  );
}
