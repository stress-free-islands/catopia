/** World clock and the sun's path. Shared by the simulation (behaviour) and the renderer (light). */

export const HOUR = 3600;
export const DAY = 86400;
export const YEAR_DAYS = 360;
export const YEAR = DAY * YEAR_DAYS;
/** Default pace: one real hour is one island day, i.e. island time runs 24x real time. */
export const BASE_RATE = 24;
/** A new world begins just before sunrise on day 1. */
export const START_HOUR = 5.6;

export const hourOf = (t: number) => (((t / HOUR + START_HOUR) % 24) + 24) % 24;
export const dayOf = (t: number) => Math.floor((t / HOUR + START_HOUR) / 24);

export interface CalendarDate { year: number; day: number; hour: number; minute: number; season: string }
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

export function calendar(t: number): CalendarDate {
  const d = dayOf(t);
  const h = hourOf(t);
  const dayInYear = ((d % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS;
  return {
    year: Math.floor(d / YEAR_DAYS) + 1,
    day: dayInYear + 1,
    hour: Math.floor(h),
    minute: Math.floor((h % 1) * 60),
    season: SEASONS[Math.floor(dayInYear / 90)],
  };
}

/**
 * Sun direction in world space (+x east, +y up, +z south) for an equinox-like day:
 * sunrise at 06:00 in the east, sunset at 18:00 in the west. Latitude tilts the arc.
 */
export function sunDir(hour: number, latitudeDeg: number, out: [number, number, number] = [0, 0, 0]) {
  const ha = ((hour - 12) / 24) * Math.PI * 2;
  const lat = (latitudeDeg * Math.PI) / 180;
  out[0] = -Math.sin(ha);
  out[1] = Math.cos(lat) * Math.cos(ha);
  out[2] = Math.sin(lat) * Math.cos(ha);
  return out;
}

/** Sun altitude in degrees. */
export function sunAltitude(hour: number, latitudeDeg: number): number {
  const ha = ((hour - 12) / 24) * Math.PI * 2;
  return (Math.asin(Math.cos((latitudeDeg * Math.PI) / 180) * Math.cos(ha)) * 180) / Math.PI;
}

/** 0 at night, 1 in full day, smooth through twilight. */
export function daylight(hour: number, latitudeDeg: number): number {
  const a = sunAltitude(hour, latitudeDeg);
  const t = Math.min(1, Math.max(0, (a + 8) / 16));
  return t * t * (3 - 2 * t);
}

/** 1 around sunrise and sunset, when the light is warm and low. */
export function goldenHour(hour: number, latitudeDeg: number): number {
  const a = sunAltitude(hour, latitudeDeg);
  return Math.max(0, 1 - Math.abs(a - 5) / 9);
}
