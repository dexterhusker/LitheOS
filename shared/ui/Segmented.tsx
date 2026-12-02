import type { ReactNode } from 'react';

/** A row of mutually exclusive buttons (light/dark, grid/list...). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-[8px] bg-control p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          data-tip={o.title}
          onClick={() => onChange(o.value)}
          className={`flex h-7 min-w-[34px] items-center justify-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors ${
            o.value === value ? 'bg-surface-solid text-text shadow-knob' : 'text-muted hover:text-text'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
