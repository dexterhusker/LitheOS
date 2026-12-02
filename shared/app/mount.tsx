import { cloneElement, createContext, isValidElement, useContext, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '../theme/tokens.css';
import { setLanguage } from '../i18n';
import type { Settings } from '../ipc';
import { settingsDefaults } from '../settingsSchema';
import { RADII, glassAlpha } from '../theme/radii';
import { startTooltips } from './tooltips';

/**
 * Starts a window's page. Applies the settings (theme, accent, language) before the first
 * paint and again on every change, so all windows switch together and instantly.
 *
 *   mount(<Dock />, { transparent: true })
 */

const FALLBACK: Settings = settingsDefaults();

const SettingsContext = createContext<Settings>(FALLBACK);

/** The current settings (re-renders on change). */
export const useSettings = (): Settings => useContext(SettingsContext);

/** A font family for CSS (quoted), in front of the default list. */
const family = (name: string, fallback: string) => (name ? `'${name.replace(/'/g, '')}', ${fallback}` : fallback);
const SANS = "'Inter', 'SF Pro Text', system-ui, sans-serif";
const MONO = "'Noto Sans Mono', 'DejaVu Sans Mono', 'Liberation Mono', monospace";

function apply(s: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  // the look (Settings → Personalisation, Accessibility)
  const a = s.appearance;
  const solid = s.accessibility.reduceTransparency || s.accessibility.highContrast;
  const glass = solid ? 1 : glassAlpha(a.glass);
  root.style.setProperty('--lithe-glass', String(glass));
  root.style.setProperty('--lithe-popup-glass', String(solid ? 1 : Number((1 - (1 - glass) * 0.15).toFixed(3))));
  const r = RADII[a.corners];
  root.style.setProperty('--lithe-radius-sm', `${r.sm}px`);
  root.style.setProperty('--lithe-radius-md', `${r.md}px`);
  root.style.setProperty('--lithe-radius-lg', `${r.lg}px`);
  root.dataset.corners = a.corners;
  root.dataset.controls = a.controls;
  root.dataset.controlsSide = a.controlsLeft ? 'left' : 'right';
  root.dataset.contrast = s.accessibility.highContrast ? 'high' : 'normal';
  root.dataset.motion = s.accessibility.reduceMotion ? 'reduce' : 'full';
  root.style.setProperty('--lithe-font-sans', family(a.font, SANS));
  root.style.setProperty('--lithe-font-mono', family(a.monoFont, MONO));
  if (s.accent.startsWith('#')) {
    // a colour from the picker: the accent token itself, and text on it dark or light
    root.dataset.accent = 'custom';
    root.style.setProperty('--lithe-accent', s.accent);
    const n = parseInt(s.accent.slice(1), 16);
    const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    root.style.setProperty('--lithe-on-accent', lum > 0.62 ? 'var(--lithe-on-light-accent)' : 'var(--lithe-on-dark-accent)');
  } else {
    root.dataset.accent = s.accent;
    root.style.removeProperty('--lithe-accent');
    root.style.removeProperty('--lithe-on-accent');
  }
  setLanguage(s.language);
}

function Root({ initial, children }: { initial: Settings; children: ReactNode }) {
  const [settings, setSettings] = useState(initial);
  useEffect(
    () =>
      window.lithe?.settings.subscribe((s) => {
        apply(s);
        setSettings(s);
      }),
    []
  );
  // The whole page re-renders with the new language (t() is read while rendering); state is
  // kept. A copy of the element is needed: React skips an element it already rendered, so only
  // components that read the settings themselves would change otherwise.
  return (
    <SettingsContext.Provider value={settings}>{isValidElement(children) ? cloneElement(children) : children}</SettingsContext.Provider>
  );
}

export function mount(node: ReactNode, opts: { transparent?: boolean; tooltips?: boolean } = {}): void {
  const initial = window.lithe?.initialSettings ?? FALLBACK;
  apply(initial);
  if (opts.tooltips !== false) startTooltips(); // LitheOS's own tooltips, never Chromium's
  // See-through window: only when a compositor runs (otherwise it would be black).
  if (opts.transparent && window.lithe?.compositing) document.documentElement.classList.add('lithe-transparent');
  createRoot(document.getElementById('root')!).render(<Root initial={initial}>{node}</Root>);
}
