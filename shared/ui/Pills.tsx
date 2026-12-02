import type { ReactNode } from 'react';
import { t } from '../i18n';
import { CheckIcon } from './icons';

/**
 * "Coming later": a setting that is shown but can't work yet (its system part doesn't exist
 * yet). Always next to a disabled control, never on a working one.
 */
export function ComingLaterPill({ className = '', text }: { className?: string; text?: string }) {
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full border border-line-strong px-2 text-[10.5px] font-semibold uppercase tracking-wide text-muted ${className}`}
    >
      {text ?? t('common.comingLater')}
    </span>
  );
}

/** A small status badge (Supported, Healthy, Native...). */
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }) {
  const tones = {
    neutral: 'bg-control text-muted',
    accent: 'bg-selection text-accent',
    success: 'bg-[var(--lithe-success-soft)] text-success',
    warning: 'bg-[var(--lithe-warning-soft)] text-warning',
    danger: 'bg-[var(--lithe-danger-soft)] text-danger',
  } as const;
  return (
    <span className={`inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * Big selectable cards with a picture of each choice (window buttons, wallpapers' patterns,
 * security levels). Keyboard: arrows move between them.
 */
export function ChoiceCards<T extends string | number>({
  value,
  options,
  onChange,
  label,
  columns = 4,
}: {
  value: T;
  options: { value: T; label: string; description?: string; preview?: ReactNode; disabled?: boolean }[];
  onChange: (value: T) => void;
  label: string;
  columns?: number;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="lithe-row grid gap-2.5 p-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={`relative flex min-w-0 flex-col items-stretch gap-1.5 rounded-[10px] border p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
              selected ? 'border-accent bg-selection' : 'border-line hover:bg-hover'
            }`}
          >
            {o.preview && <span className="flex h-[54px] items-center justify-center overflow-hidden rounded-[6px] bg-bg">{o.preview}</span>}
            <span className="flex items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-text">{o.label}</span>
              {selected && (
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent">
                  <CheckIcon size={10} />
                </span>
              )}
            </span>
            {o.description && <span className="text-[11px] leading-snug text-muted">{o.description}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A square check box with its label. */
export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`flex cursor-pointer items-center gap-2 text-[13px] ${disabled ? 'pointer-events-none opacity-45' : ''}`}>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
          checked ? 'border-accent bg-accent text-on-accent' : 'border-line-strong bg-field'
        }`}
      >
        {checked && <CheckIcon size={11} />}
      </button>
      {label}
    </label>
  );
}

/**
 * A bar made of parts (disk usage) or one level (input level, battery health). Values are
 * shares of `total`; colours are tokens.
 */
export function Meter({
  parts,
  total,
  height = 8,
  label,
}: {
  parts: { value: number; color: string; label?: string }[];
  total: number;
  height?: number;
  label?: string;
}) {
  return (
    <div role="meter" aria-label={label} className="flex w-full overflow-hidden rounded-full bg-control" style={{ height }}>
      {parts.map((p, i) => (
        <span
          key={i}
          data-tip={p.label}
          className="h-full transition-[width] duration-300"
          style={{ width: `${total > 0 ? Math.max(0, Math.min(100, (p.value / total) * 100)) : 0}%`, background: p.color }}
        />
      ))}
    </div>
  );
}
