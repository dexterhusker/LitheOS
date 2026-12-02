import { forwardRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { t } from '../i18n';
import { EyeIcon, EyeOffIcon } from './icons';

/**
 * Text input. `reveal` turns it into a password field with a show/hide button.
 */
export const TextField = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { reveal?: boolean; leading?: ReactNode; invalid?: boolean }
>(function TextField({ reveal = false, leading, invalid = false, className = '', type, ...rest }, ref) {
  const [shown, setShown] = useState(false);
  return (
    <div
      className={`flex h-8 items-center gap-1.5 rounded-[7px] border bg-field px-2 focus-within:outline focus-within:outline-2 focus-within:outline-[var(--lithe-focus-ring)] ${
        invalid ? 'border-danger' : 'border-line-strong'
      } ${className}`}
    >
      {leading && <span className="flex text-muted">{leading}</span>}
      <input
        ref={ref}
        type={reveal ? (shown ? 'text' : 'password') : type}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-muted"
        spellCheck={false}
        autoComplete="off"
        {...rest}
      />
      {reveal && (
        <button
          type="button"
          tabIndex={-1}
          className="flex text-muted hover:text-text"
          aria-label={shown ? t('common.hidePassword') : t('common.showPassword')}
          data-tip={shown ? t('common.hidePassword') : t('common.showPassword')}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
        </button>
      )}
    </div>
  );
});
