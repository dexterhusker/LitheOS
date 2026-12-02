import { useState } from 'react';

/**
 * An app's icon. Apps without a usable icon get a neutral tile with their initial, so the
 * dock and launcher never show a broken image.
 */
export function AppIcon({ src, name, size }: { src: string | null; name: string; size: number }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        width={size}
        height={size}
        className="shrink-0 object-contain"
        style={{ width: size, height: size }}
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[22%] font-semibold text-on-tile"
      style={{ width: size, height: size, background: 'var(--lithe-icon-tile)', fontSize: size * 0.42 }}
      aria-hidden
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}
