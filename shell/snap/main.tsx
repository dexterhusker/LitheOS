import { mount } from '@shared/app/mount';

/**
 * Where a dragged window will go when it is dropped on a screen edge (system/surfaces/snap.ts
 * sizes this window to that place). Only shown with a compositor: it is see-through.
 */
function Snap() {
  return <div className="h-full w-full rounded-[var(--lithe-radius-lg)] border-2 border-accent bg-selection" />;
}

mount(<Snap />, { transparent: true, tooltips: false });
