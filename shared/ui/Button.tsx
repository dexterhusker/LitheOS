import type { ComponentPropsWithRef, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'plain' | 'danger';

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:brightness-105 active:brightness-95',
  secondary: 'bg-control text-text hover:bg-pressed',
  plain: 'bg-transparent text-text hover:bg-hover active:bg-pressed',
  danger: 'bg-danger text-on-accent hover:brightness-105 active:brightness-95',
};

export function Button({
  variant = 'secondary',
  className = '',
  children,
  ...rest
}: ComponentPropsWithRef<'button'> & { variant?: Variant; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex h-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-medium transition-[filter,background-color] disabled:pointer-events-none disabled:opacity-40 ${variants[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A round button holding only an icon. */
export function IconButton({
  className = '',
  active = false,
  children,
  ...rest
}: ComponentPropsWithRef<'button'> & { active?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
        active ? 'bg-accent text-on-accent' : 'text-text hover:bg-hover active:bg-pressed'
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
