/**
 * Sunrise and sunset for a place and day (NOAA's simple solar position formulas; good to a
 * minute or two, which is plenty for switching the theme or night light). Null on days the
 * sun doesn't rise or set (polar day/night).
 */
export function sunTimes(day: Date, lat: number, lon: number): { sunrise: Date; sunset: Date } | null {
  const rad = Math.PI / 180;
  const start = Date.UTC(day.getFullYear(), 0, 0);
  const n = Math.floor((Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) - start) / 86_400_000);
  const gamma = ((2 * Math.PI) / 365) * (n - 1);
  const eqTime =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const cosHa = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  if (cosHa < -1 || cosHa > 1) return null;
  const ha = Math.acos(cosHa) / rad;
  const midnight = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  const at = (minutes: number) => new Date(midnight + minutes * 60_000);
  return { sunrise: at(720 - 4 * (lon + ha) - eqTime), sunset: at(720 - 4 * (lon - ha) - eqTime) };
}

/** ISO 6709 coordinates as zone1970.tab writes them ("+4024-00341") → [lat, lon]. */
export function parseIso6709(s: string): [number, number] | null {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?([+-])(\d{3})(\d{2})(\d{2})?$/.exec(s);
  if (!m) return null;
  const deg = (sign: string, d: string, mi: string, se?: string) => (sign === '-' ? -1 : 1) * (Number(d) + Number(mi) / 60 + Number(se ?? 0) / 3600);
  return [deg(m[1]!, m[2]!, m[3]!, m[4]), deg(m[5]!, m[6]!, m[7]!, m[8])];
}

/** "22:00" → minutes after midnight. */
export const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Is `now` inside the daily period from → to (which may cross midnight)? */
export function inPeriod(now: Date, from: string, to: string): boolean {
  const n = now.getHours() * 60 + now.getMinutes();
  const a = minutesOf(from);
  const b = minutesOf(to);
  return a <= b ? n >= a && n < b : n >= a || n < b;
}
