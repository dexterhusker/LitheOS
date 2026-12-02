import { useLayoutEffect, useRef } from 'react';
import { mount } from '@shared/app/mount';
import { useTopic } from '@shared/app/hooks';

const lithe = window.lithe;

/**
 * The tooltip window's page (system/surfaces/tip.ts). The text changes while the window is
 * hidden, when no ResizeObserver runs: the size is reported from a layout effect.
 */
function Tip() {
  const text = useTopic<string | null>(lithe?.shell.tipText, null);
  const ref = useRef<HTMLDivElement>(null);
  const glass = lithe?.compositing ?? false;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !text) return;
    const r = el.getBoundingClientRect();
    lithe?.shell.setSize({ width: Math.ceil(r.width), height: Math.ceil(r.height) });
  }, [text]);

  return (
    <div
      ref={ref}
      className={`inline-block max-w-[360px] border border-line px-2.5 py-[3px] align-top text-[12px] leading-[18px] text-text ${
        glass ? 'rounded-[10px] bg-popup' : 'bg-popup-solid'
      }`}
    >
      {text ?? ''}
    </div>
  );
}

mount(<Tip />, { transparent: true, tooltips: false });
