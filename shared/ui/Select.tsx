import { useRef, useState, type ReactNode } from 'react';
import { ChevronRightIcon } from './icons';

/** A click on the button of an open list closes it (blur) and must not open it again. */
const REOPEN_GUARD_MS = 300;

/**
 * A drop-down choice. The list is LitheOS's menu window (same look as every other menu),
 * opened under the button; the current choice is ticked. The arrow points up while the list
 * is open, and clicking the button again closes it.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled = false,
  placeholder,
  wide = false,
}: {
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Accessible name. */
  label: string;
  disabled?: boolean;
  placeholder?: ReactNode;
  /** Fill the width of its container (long labels: disks). */
  wide?: boolean;
}) {
  const current = options.find((o) => o.value === value);
  const [open, setOpen] = useState(false);
  const closedAt = useRef(0);
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      disabled={disabled}
      className={`flex h-8 min-w-[150px] ${wide ? 'w-full' : 'max-w-[280px]'} items-center justify-between gap-2 rounded-[7px] border border-line-strong px-3 text-[13px] text-text hover:bg-hover disabled:opacity-40 ${
        open ? 'bg-hover' : 'bg-field'
      }`}
      onClick={async (e) => {
        if (!window.lithe || open || Date.now() - closedAt.current < REOPEN_GUARD_MS) return;
        const r = e.currentTarget.getBoundingClientRect();
        setOpen(true);
        const choice = await window.lithe.shell.menu({
          items: options.slice(0, 60).map((o) => ({ id: o.value, label: o.label, checked: o.value === value })),
          anchor: { x: r.x, y: r.y, width: r.width, height: r.height },
          placement: 'below',
        });
        closedAt.current = Date.now();
        setOpen(false);
        if (choice !== null && choice !== value) onChange(choice as T);
      }}
    >
      <span className="truncate">{current?.label ?? placeholder ?? ''}</span>
      <ChevronRightIcon size={13} className={`shrink-0 text-muted transition-transform ${open ? '-rotate-90' : 'rotate-90'}`} />
    </button>
  );
}
