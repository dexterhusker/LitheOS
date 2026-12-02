import { useLayoutEffect, useRef } from 'react';
import { mount } from '@shared/app/mount';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { DockPreviews } from '@shared/ipc';
import { AppIcon } from '@shared/ui/AppIcon';
import { CloseIcon } from '@shared/ui/icons';

const lithe = window.lithe;

/**
 * The dock's window previews (system/surfaces/previews.ts): a picture of each window of the
 * hovered app. Click one to bring it forward, × to close it. The content changes while the
 * window is hidden, so the size is reported from a layout effect.
 */
function Previews() {
  const data = useTopic<DockPreviews | null>(lithe?.dock.previews, null);
  const ref = useRef<HTMLDivElement>(null);
  const glass = lithe?.compositing ?? false;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !data) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      lithe?.shell.setSize({ width: Math.ceil(r.width), height: Math.ceil(r.height) });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el, { box: 'border-box' });
    return () => ro.disconnect();
  }, [data]);

  if (!data) return <div ref={ref} />;
  const vertical = data.position !== 'bottom';
  return (
    <div
      ref={ref}
      onMouseEnter={() => lithe?.dock.previewHover(true)}
      onMouseLeave={() => lithe?.dock.previewHover(false)}
      // a row along a bottom dock (up to 5 per row), a column beside a side dock
      style={vertical ? undefined : { gridTemplateColumns: `repeat(${Math.min(5, data.items.length)}, 200px)` }}
      className={`inline-grid gap-2 border border-line p-2 align-top text-text ${vertical ? 'grid-cols-[200px]' : ''} ${
        glass ? 'rounded-[14px] bg-popup' : 'bg-popup-solid'
      }`}
    >
      {data.items.map((w) => (
        <div key={w.id} className="group relative w-[200px]">
          <button
            type="button"
            onClick={() => lithe?.dock.previewActivate(w.id)}
            className="flex w-full flex-col gap-1.5 rounded-[10px] p-1.5 text-left hover:bg-hover"
          >
            <span className="flex h-[118px] w-full items-center justify-center overflow-hidden rounded-[6px] bg-control">
              {w.thumb ? (
                <img src={w.thumb} alt="" className="max-h-full max-w-full object-contain" draggable={false} />
              ) : (
                <span className="flex flex-col items-center gap-1.5 text-[11px] text-muted">
                  <AppIcon src={data.icon} name={data.name} size={40} />
                  {w.minimized ? t('dock.minimised') : ''}
                </span>
              )}
            </span>
            <span className="w-full truncate px-0.5 text-[12px]">{w.title || data.name}</span>
          </button>
          <button
            type="button"
            aria-label={t('dock.closeWindow')}
            data-tip={t('dock.closeWindow')}
            onClick={() => lithe?.dock.previewClose(w.id)}
            className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-popup-solid text-text opacity-0 shadow-panel transition-opacity hover:bg-hover group-hover:opacity-100"
          >
            <CloseIcon size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}

mount(<Previews />, { transparent: true });
