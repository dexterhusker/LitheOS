import { useEffect, useLayoutEffect, useState } from 'react';
import { useTopic } from '@shared/app/hooks';
import type { MenuItem, MenuRequest } from '@shared/ipc';
import { CheckIcon } from '@shared/ui/icons';
import { Panel } from '@shared/ui/Panel';

const lithe = window.lithe;

/**
 * Context/drop-down menu window. Whoever opened the menu gets the chosen item's id back
 * (or null when it closes without a choice). Arrow keys, Enter and Esc work too.
 */
export function Menu() {
  const req = useTopic<MenuRequest | null>(lithe?.shell.menuRequest, null);
  const [active, setActive] = useState(-1);
  const items = req?.items ?? [];
  const usable = items.map((it, i) => (it && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const hasChecks = items.some((it) => it?.checked !== undefined && it.checked);

  // New content: report the size even if it equals the last menu's (the window waits for it).
  useLayoutEffect(() => {
    setActive(-1);
    const el = document.getElementById('lithe-menu');
    if (el) {
      const r = el.getBoundingClientRect();
      lithe?.shell.setSize({ width: Math.ceil(r.width), height: Math.ceil(r.height) });
    }
  }, [req]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') lithe?.shell.answer(null);
      else if (e.key === 'Enter' && active >= 0) lithe?.shell.answer((items[active] as MenuItem).id);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const pos = usable.indexOf(active);
        const next = e.key === 'ArrowDown' ? usable[(pos + 1) % usable.length] : usable[(pos - 1 + usable.length) % usable.length];
        setActive(next ?? -1);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div id="lithe-menu" className="inline-block">
      <Panel className="min-w-[180px] max-w-[320px] py-1">
        {items.map((it, i) =>
          it === null ? (
            <div key={`sep${i}`} className="mx-2.5 my-1 h-px bg-line" />
          ) : (
            <button
              key={it.id}
              type="button"
              disabled={it.disabled}
              // only real pointer movement highlights (the menu often opens under a still pointer)
              onMouseMove={() => active !== i && setActive(it.disabled ? -1 : i)}
              onMouseLeave={() => setActive(-1)}
              onClick={() => lithe?.shell.answer(it.id)}
              className={`mx-1 flex w-[calc(100%-8px)] items-center gap-1.5 rounded-[5px] px-2 py-[3px] text-left text-[13px] disabled:opacity-40 ${
                active === i ? 'bg-accent text-on-accent' : it.danger ? 'text-danger' : 'text-text'
              }`}
            >
              {hasChecks && (
                <span className="flex w-3.5 shrink-0 justify-center">{it.checked && <CheckIcon size={13} />}</span>
              )}
              <span className="truncate">{it.label}</span>
            </button>
          )
        )}
      </Panel>
    </div>
  );
}
