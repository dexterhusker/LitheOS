import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * The background of a popup, menu or dialog window. The window is exactly as big as the
 * panel: it measures itself and asks the system for that size. With a compositor the window is
 * see-through and picom rounds and shadows it; without one it is a plain square panel.
 */
export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useContentSize<HTMLDivElement>();
  const glass = window.lithe?.compositing ?? false;
  return (
    <div
      ref={ref}
      className={`inline-block overflow-hidden border border-line align-top text-text ${
        glass ? 'rounded-[10px] bg-popup' : 'bg-popup-solid'
      } ${className}`}
    >
      {children}
    </div>
  );
}

/** Reports the element's size to the system, which resizes the window to match. */
export function useContentSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      window.lithe?.shell.setSize({ width: Math.ceil(r.width), height: Math.ceil(r.height) });
    };
    report();
    const ro = new ResizeObserver(report);
    // border box: padding changes (the dock grows its top padding on hover) count too
    ro.observe(el, { box: 'border-box' });
    return () => ro.disconnect();
  }, []);
  return ref;
}
