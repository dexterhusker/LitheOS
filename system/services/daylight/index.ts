import { readFileSync, readlinkSync } from 'node:fs';
import { parseIso6709, sunTimes } from '../../../shared/sun';
import { getSettings, onSettingsChange, updateSettings } from '../settings';

/**
 * Day and night where the computer is: sunrise and sunset from the time zone's city
 * (/usr/share/zoneinfo/zone1970.tab has its coordinates). Used by the automatic theme
 * (Personalisation → Theme → Auto) and by night light.
 *
 * Changes are scheduled for the exact minute (a timer to the next sunrise or sunset), never
 * polled.
 */

const DEFAULT_PLACE: [number, number] = [41.39, 2.17]; // Barcelona, if the zone is unknown

function timeZone(): string {
  try {
    return readlinkSync('/etc/localtime').replace(/^.*zoneinfo\//, '');
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
}

let cache: { zone: string; at: [number, number] } | null = null;

/** Latitude and longitude of the time zone's main city. */
export function place(): [number, number] {
  const zone = timeZone();
  if (cache?.zone === zone) return cache.at;
  let at = DEFAULT_PLACE;
  try {
    for (const line of readFileSync('/usr/share/zoneinfo/zone1970.tab', 'utf8').split('\n')) {
      const [, coords, name] = line.split('\t');
      if (name === zone && coords) {
        at = parseIso6709(coords) ?? at;
        break;
      }
    }
  } catch {
    // no zone table (Windows development): the default place
  }
  cache = { zone, at };
  return at;
}

/** Is the sun up now (or at `when`)? */
export function isDaytime(when = new Date()): boolean {
  const [lat, lon] = place();
  const t = sunTimes(when, lat, lon);
  if (!t) return Math.abs(lat) < 66 || (when.getMonth() >= 3 && when.getMonth() <= 8) === lat > 0;
  return when >= t.sunrise && when < t.sunset;
}

/** The next sunrise or sunset after `now`. */
export function nextSunChange(now = new Date()): Date {
  const [lat, lon] = place();
  for (let d = 0; d < 3; d += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
    const t = sunTimes(day, lat, lon);
    if (!t) continue;
    for (const x of [t.sunrise, t.sunset]) if (x > now) return x;
  }
  return new Date(now.getTime() + 6 * 3600_000); // polar regions: look again later
}

/** Calls `cb` at every sunrise and sunset (and now). Returns a stop function. */
export function onSunChange(cb: () => void): () => void {
  let timer: NodeJS.Timeout | null = null;
  const schedule = () => {
    cb();
    const wait = Math.max(1000, Math.min(nextSunChange().getTime() - Date.now() + 1000, 2 ** 31 - 1));
    timer = setTimeout(schedule, wait);
  };
  schedule();
  return () => {
    if (timer) clearTimeout(timer);
  };
}

// ------------------------------------------------------------------ automatic theme

function applyAutoTheme(): void {
  const s = getSettings();
  if (s.themeMode !== 'auto') return;
  const theme = isDaytime() ? 'light' : 'dark';
  if (s.theme !== theme) updateSettings({ theme });
}

export function startDaylight(): void {
  let stop: (() => void) | null = null;
  const sync = () => {
    const auto = getSettings().themeMode === 'auto';
    if (auto && !stop) stop = onSunChange(applyAutoTheme);
    else if (!auto && stop) {
      stop();
      stop = null;
    }
  };
  sync();
  onSettingsChange((s, prev) => {
    if (s.themeMode !== prev.themeMode) sync();
  });
}
