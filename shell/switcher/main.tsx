import { useEffect } from 'react';
import { mount } from '@shared/app/mount';
import { useTopic } from '@shared/app/hooks';
import type { SwitcherState } from '@shared/ipc';
import { AppIcon } from '@shared/ui/AppIcon';

const lithe = window.lithe;

/**
 * Alt+Tab's window (system/surfaces/switcher.ts): the open windows, the chosen one
 * highlighted. Alt going up switches; Esc cancels; Tab/arrows move; a click picks one.
 */
function Switcher() {
  const s = useTopic<SwitcherState | null>(lithe?.switcher, null);

  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Alt') lithe?.switcher.commit();
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape') lithe?.switcher.cancel();
      else if (e.key === 'Tab' || e.key === 'ArrowRight') lithe?.switcher.step(e.shiftKey ? -1 : 1);
      else if (e.key === 'ArrowLeft') lithe?.switcher.step(-1);
      else if (e.key === 'Enter') lithe?.switcher.commit();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keyup', up);
    window.addEventListener('keydown', down);
    return () => {
      window.removeEventListener('keyup', up);
      window.removeEventListener('keydown', down);
    };
  }, []);

  if (!s) return null;
  const thumbs = s.style === 'thumbnails';
  const glass = lithe?.compositing ?? false;
  return (
    <div className={`flex h-full w-full items-center justify-center overflow-hidden rounded-[var(--lithe-radius-lg)] border border-line p-3 text-text ${glass ? 'bg-popup' : 'bg-popup-solid'}`}>
      <div className="flex max-w-full gap-2 overflow-hidden p-0.5">
        {s.items.map((it, i) => (
          <button
            key={it.id}
            type="button"
            onClick={() => lithe?.switcher.commit(i)}
            className={`flex shrink-0 flex-col items-center gap-1.5 rounded-[var(--lithe-radius-md)] p-2 ${thumbs ? 'w-[188px]' : 'w-[96px]'} ${
              i === s.index ? 'bg-selection ring-2 ring-[var(--lithe-focus-ring)]' : ''
            }`}
          >
            {thumbs ? (
              <span className="relative flex h-[112px] w-full items-center justify-center overflow-hidden rounded-[8px] bg-control">
                {it.thumb ? <img src={it.thumb} alt="" className="max-h-full max-w-full object-contain" /> : <AppIcon src={it.icon} name={it.app} size={48} />}
                {it.thumb && (
                  <span className="absolute bottom-1 right-1">
                    <AppIcon src={it.icon} name={it.app} size={28} />
                  </span>
                )}
              </span>
            ) : (
              <AppIcon src={it.icon} name={it.app} size={56} />
            )}
            <span className={`w-full truncate text-center text-[12px] ${it.minimized ? 'text-muted' : ''}`}>{thumbs ? it.title || it.app : it.app}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

mount(<Switcher />, { transparent: true, tooltips: false });
