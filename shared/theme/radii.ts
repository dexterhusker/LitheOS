import type { Corners } from '../settingsSchema';

/**
 * Corner radii for each "Corners" choice (Settings → Personalisation → Theme), in pixels:
 * sm = controls, md = cards and dock icons, lg = panels and the dock, window = other apps'
 * windows (picom). 'soft' is LitheOS's original look.
 */
export const RADII: Record<Corners, { sm: number; md: number; lg: number; window: number }> = {
  sharp: { sm: 3, md: 4, lg: 6, window: 4 },
  soft: { sm: 8, md: 12, lg: 18, window: 10 },
  round: { sm: 12, md: 16, lg: 24, window: 16 },
};

/**
 * Opacity of see-through surfaces for a glass level (0-100): 0 = solid, 100 = the most
 * see-through that still reads well (0.4). The installer's preview uses the same curve.
 */
export const glassAlpha = (glass: number): number => Number((1 - (glass / 100) * 0.6).toFixed(3));

/** picom's blur strength (1-10) for a glass level; 0 = no blur. */
export const glassBlur = (glass: number): number => (glass <= 0 ? 0 : Math.max(2, Math.round(glass / 14)));
