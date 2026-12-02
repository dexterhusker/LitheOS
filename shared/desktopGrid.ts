/**
 * The desktop icon grid, shared by system/ (which assigns cells) and the desktop page (which
 * draws them). Column 0 is at the right edge, like macOS; items fill columns top to bottom.
 */
export const DESKTOP_CELL_W = 96;
export const DESKTOP_CELL_H = 100;
export const DESKTOP_MARGIN = 14;

/** Cell size for the icon size chosen in Personalisation → Desktop & Dock. */
export function cellSize(iconSize: 'small' | 'medium' | 'large' = 'medium'): { w: number; h: number; icon: number } {
  const k = iconSize === 'small' ? 0.8 : iconSize === 'large' ? 1.2 : 1;
  return { w: Math.round(DESKTOP_CELL_W * k), h: Math.round(DESKTOP_CELL_H * k), icon: Math.round(60 * k) };
}

/**
 * "Free placement": a position is the same (column, row) pair but with fractions, so an icon
 * stays exactly where it was dropped. These are the largest values that keep it on screen.
 */
export function freeLimits(
  workArea: { width: number; height: number },
  iconSize: 'small' | 'medium' | 'large' = 'medium'
): { col: number; row: number } {
  const c = cellSize(iconSize);
  return {
    col: Math.max(0, (workArea.width - 2 * DESKTOP_MARGIN - c.w) / c.w),
    row: Math.max(0, (workArea.height - 2 * DESKTOP_MARGIN - c.h) / c.h),
  };
}

export function gridSize(
  workArea: { width: number; height: number },
  iconSize: 'small' | 'medium' | 'large' = 'medium'
): { cols: number; rows: number } {
  const c = cellSize(iconSize);
  return {
    cols: Math.max(1, Math.floor((workArea.width - 2 * DESKTOP_MARGIN) / c.w)),
    rows: Math.max(1, Math.floor((workArea.height - 2 * DESKTOP_MARGIN) / c.h)),
  };
}
