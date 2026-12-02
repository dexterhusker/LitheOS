import { useLayoutEffect } from 'react';
import { useTopic } from '@shared/app/hooks';
import { t } from '@shared/i18n';
import type { Toast } from '@shared/ipc';
import { AppIcon } from '@shared/ui/AppIcon';
import { CloseIcon } from '@shared/ui/icons';
import { useContentSize } from '@shared/ui/Panel';

const lithe = window.lithe;

/**
 * Notification toasts, newest on top. Click a toast to open its app; hovering pauses the
 * auto-dismiss timers. The window is exactly as big as this list.
 */
export function Toasts() {
  const toasts = useTopic<Toast[]>(lithe?.notifications, []);
  const ref = useContentSize<HTMLDivElement>();
  const glass = lithe?.compositing ?? false;

  // The window is hidden while there are no toasts, and a hidden page gets no ResizeObserver
  // callbacks: report the size of every new list directly.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) lithe?.shell.setSize({ width: Math.ceil(r.width), height: Math.ceil(r.height) });
  }, [toasts, ref]);

  return (
    <div
      ref={ref}
      className="flex w-[360px] flex-col gap-2"
      onMouseEnter={() => lithe?.notifications.hold(true)}
      onMouseLeave={() => lithe?.notifications.hold(false)}
    >
      {toasts.map((n) => (
        <div
          key={n.id}
          role="button"
          tabIndex={-1}
          onClick={() => lithe?.notifications.invoke(n.id, 'default')}
          className={`group relative flex cursor-default gap-3 border border-line p-3 text-text ${
            glass ? 'rounded-[14px] bg-popup' : 'bg-popup-solid'
          }`}
          style={{ animation: 'lithe-slide-in 180ms ease-out' }}
        >
          <AppIcon src={n.icon} name={n.appName || n.title} size={36} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="truncate text-[13px] font-semibold">{n.title || n.appName}</span>
              {n.appName && n.title && <span className="ml-auto shrink-0 text-[11px] text-muted">{n.appName}</span>}
            </div>
            {n.body && <p className="line-clamp-3 whitespace-pre-line text-[12px] text-muted">{n.body}</p>}
            {n.actions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {n.actions.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      lithe?.notifications.invoke(n.id, a.key);
                    }}
                    className="rounded-[6px] bg-control px-2.5 py-1 text-[12px] font-medium hover:bg-pressed"
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-label={t('notifications.dismiss')}
            onClick={(e) => {
              e.stopPropagation();
              lithe?.notifications.dismiss(n.id);
            }}
            className="absolute left-1 top-1 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-popup-solid text-muted opacity-0 transition-opacity group-hover:opacity-100"
          >
            <CloseIcon size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
