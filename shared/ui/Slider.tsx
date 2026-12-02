import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A wide macOS-style slider (Control Centre volume/brightness): a rounded track that fills
 * with the accent colour, an optional icon inside on the left. Value 0-1.
 *
 * While the user drags, the slider shows its own value and ignores `value` updates: the
 * system answers each change a little later (PipeWire, logind), and those late, older values
 * must not pull the knob back from under the pointer. The drag is followed on the whole
 * window, so it keeps working outside the track and even if the browser cancels pointer
 * capture (VirtualBox's absolute pointer can be treated like pen input).
 */
export function Slider({
  value,
  onChange,
  label,
  icon,
  disabled = false,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const v = Math.min(1, Math.max(0, dragValue ?? value));

  /** The value whose knob centre is under clientX (14px from either end at 0 and 1). */
  const valueAt = (clientX: number): number | null => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width <= 28) return null;
    return Math.min(1, Math.max(0, (clientX - r.left - 14) / (r.width - 28)));
  };

  const dragging = dragValue !== null;
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const next = valueAt(e.clientX);
      if (next === null) return;
      setDragValue(next);
      onChangeRef.current(next);
    };
    const end = () => setDragValue(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', end);
    };
  }, [dragging]);

  return (
    <div
      ref={ref}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      // no panning gestures: pen and touch-like pointers drag the knob too
      style={{ touchAction: 'none' }}
      className={`relative h-7 w-full overflow-hidden rounded-full bg-control ${disabled ? 'opacity-40' : 'cursor-pointer'}`}
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // capture is a nicety; the window listeners above follow the drag anyway
        }
        const next = valueAt(e.clientX);
        if (next === null) return;
        setDragValue(next);
        onChange(next);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') onChange(Math.min(1, v + 0.05));
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') onChange(Math.max(0, v - 0.05));
        else return;
        e.preventDefault();
      }}
    >
      {/* the fill always covers the knob area (and the icon), so even 0 shows a round end */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-accent"
        style={{ width: `calc(28px + (100% - 28px) * ${v})` }}
      />
      <div
        className="pointer-events-none absolute top-[2px] h-6 w-6 rounded-full bg-knob shadow-knob"
        style={{ left: `calc(2px + (100% - 28px) * ${v})` }}
      />
      {icon && (
        <span className="pointer-events-none absolute left-[6px] top-1/2 flex -translate-y-1/2 text-on-accent">{icon}</span>
      )}
    </div>
  );
}
