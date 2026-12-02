import { mount } from '@shared/app/mount';

/**
 * Settings → Display → Identify: a big number on each screen (system/services/display shows
 * one of these windows per screen). The number and the screen's name come in the URL's hash.
 */
function Identify() {
  const [n, ...name] = decodeURIComponent(location.hash.slice(1)).split(':');
  return (
    <div className="flex h-full w-full flex-col items-center justify-center rounded-[var(--lithe-radius-lg)] border border-line bg-popup-solid text-text shadow-panel">
      <span className="text-[96px] font-semibold leading-none text-accent">{n}</span>
      <span className="mt-2 max-w-full truncate px-3 text-[14px] text-muted">{name.join(':')}</span>
    </div>
  );
}

mount(<Identify />, { tooltips: false });
