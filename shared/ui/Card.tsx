import { useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { ChevronRightIcon } from './icons';
import { Slider } from './Slider';

/** A rounded group of rows (Settings pages are made of these). */
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-[10px] border border-line bg-surface-solid [&>*+*]:border-t [&>*+*]:border-line ${className}`}>
      {children}
    </div>
  );
}

/**
 * One setting: an icon, a label with an optional description, and its control on the right.
 * With `onClick` the whole row is a button leading to a sub-page (chevron on the right).
 * `anchor` names the row for Settings' search and deep links (settings display#refresh-rate).
 */
export function Row({
  icon,
  label,
  description,
  children,
  onClick,
  anchor,
  disabled = false,
  badge,
}: {
  icon?: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
  anchor?: string;
  /** Greyed out (with `badge` saying why, e.g. the Coming later pill). */
  disabled?: boolean;
  /** Shown next to the label. */
  badge?: ReactNode;
}) {
  const body = (
    <>
      {icon && <span className="flex h-8 w-8 shrink-0 items-center justify-center text-muted">{icon}</span>}
      <span className={`min-w-0 flex-1 ${disabled ? 'opacity-50' : ''}`}>
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] text-text">{label}</span>
          {badge}
        </span>
        {description && <span className="block text-[12px] leading-snug text-muted">{description}</span>}
      </span>
      {children && <span className={`flex shrink-0 items-center gap-2 ${disabled ? 'pointer-events-none opacity-50' : ''}`}>{children}</span>}
      {onClick && <ChevronRightIcon size={15} className="shrink-0 text-muted" />}
    </>
  );
  const cls = 'lithe-row flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left';
  return onClick ? (
    <button type="button" className={`${cls} hover:bg-hover disabled:opacity-50`} onClick={onClick} data-anchor={anchor} disabled={disabled}>
      {body}
    </button>
  ) : (
    <div className={cls} data-anchor={anchor} aria-disabled={disabled || undefined}>
      {body}
    </div>
  );
}

export function SectionTitle({ children, anchor }: { children: ReactNode; anchor?: string }) {
  return (
    <h2 data-anchor={anchor} className="mb-2 mt-6 px-1 text-[13px] font-semibold text-text first:mt-0">
      {children}
    </h2>
  );
}

/** A short explanation under a card. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 px-1 text-[12px] leading-snug text-muted">{children}</p>;
}

/**
 * A row with a slider across it: label, slider, the value as text. `value` is 0-1; `text`
 * shows the real value (e.g. "4000 K").
 */
export function SliderRow({
  label,
  description,
  value,
  onChange,
  text,
  anchor,
  disabled,
  icon,
}: {
  label: string;
  description?: ReactNode;
  value: number;
  onChange: (v: number) => void;
  text?: ReactNode;
  anchor?: string;
  disabled?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div className="lithe-row flex flex-col gap-1.5 px-4 py-3" data-anchor={anchor}>
      <div className="flex items-baseline gap-3">
        <span className="flex-1 text-[13px] text-text">{label}</span>
        {text !== undefined && <span className="text-[12px] tabular-nums text-muted">{text}</span>}
      </div>
      <Slider label={label} value={value} onChange={onChange} disabled={disabled} icon={icon} />
      {description && <span className="text-[12px] leading-snug text-muted">{description}</span>}
    </div>
  );
}

/**
 * "Advanced": rows for people who want them, folded away by default. The label row says what
 * is inside, so nobody has to open it to find out.
 */
export function Disclosure({
  label = t('common.advanced'),
  description,
  children,
  anchor,
  defaultOpen = false,
}: {
  label?: string;
  description?: ReactNode;
  children: ReactNode;
  anchor?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-anchor={anchor}
        className="lithe-row flex min-h-[44px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-hover"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-text">{label}</span>
          {description && <span className="block text-[12px] leading-snug text-muted">{description}</span>}
        </span>
        <ChevronRightIcon size={15} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && children}
    </>
  );
}

/** A table of names and values (connection details, hardware). */
export function KeyValues({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <div className="lithe-row grid grid-cols-[minmax(120px,max-content)_1fr] gap-x-6 gap-y-1.5 px-4 py-3 text-[13px]">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <span className="text-muted">{k}</span>
          <span className="min-w-0 break-words text-text [user-select:text]">{v}</span>
        </div>
      ))}
    </div>
  );
}
