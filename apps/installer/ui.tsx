import type { ReactNode } from 'react';
import { t } from '@shared/i18n';
import { CheckIcon } from '@shared/ui/icons';
import { ComingLaterPill } from '@shared/ui/Pills';

/** "Coming later": parts of the installer that are shown but don't work yet. */
export function Later({ className = '' }: { className?: string }) {
  return <ComingLaterPill className={className} text={t('inst.later')} />;
}

export function StageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-5">
      <h1 className="text-[26px] font-semibold tracking-tight text-text">{title}</h1>
      {subtitle && <p className="mt-1 max-w-[680px] text-[14px] leading-relaxed text-muted">{subtitle}</p>}
    </div>
  );
}

/** A panel on the dotted canvas. */
export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-[14px] border border-line bg-surface-solid p-4 ${className}`}>{children}</section>;
}

export function PanelTitle({ icon, children, extra }: { icon?: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-text">
      {icon && <span className="text-accent">{icon}</span>}
      <span className="flex-1">{children}</span>
      {extra}
    </h2>
  );
}

/** A big selectable card (modes, editions). */
export function ChoiceCard({
  selected,
  disabled,
  onClick,
  children,
  className = '',
}: {
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      className={`relative flex flex-col items-start rounded-[14px] border p-4 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        selected ? 'border-accent bg-selection' : 'border-line bg-surface-solid hover:bg-hover'
      } ${className}`}
    >
      {selected && (
        <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-on-accent">
          <CheckIcon size={12} />
        </span>
      )}
      {children}
    </button>
  );
}

/** Small pill buttons, one chosen (formats, presets). */
export function Pills<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={`h-7 rounded-full border px-3 text-[12px] font-medium disabled:opacity-40 ${
            o.value === value ? 'border-accent bg-accent text-on-accent' : 'border-line-strong text-text hover:bg-hover'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A level pill (security levels). */
export function LevelPill({ level, label }: { level: number; label: string }) {
  const tone =
    level >= 3
      ? 'bg-[var(--lithe-success-soft)] text-success'
      : level === 2
        ? 'bg-selection text-accent'
        : level === 1
          ? 'bg-[var(--lithe-warning-soft)] text-warning'
          : 'bg-[var(--lithe-danger-soft)] text-danger';
  return <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${tone}`}>{label}</span>;
}
