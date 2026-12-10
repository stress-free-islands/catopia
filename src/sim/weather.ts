/** Mild, seeded weather that follows the world clock: clouds, passing rain, wind, rainbows, aurora. */
import { clamp01, type Rng } from './rng';
import { DAY, HOUR, dayOf, hourOf, sunAltitude } from './clock';
import type { Preset } from './presets';
import type { WeatherState } from './types';

export function initialWeather(rng: Rng): WeatherState {
  return {
    regime: 0, cloud: 0.15, rain: 0, wind: 0.3, windDir: rng.range(0, Math.PI * 2),
    tCloud: 0.15, tRain: 0, tWind: 0.3, next: 3 * HOUR, rainbowUntil: -1, aurora: 0, auroraDay: -1,
  };
}

/** Advance weather by dt island-seconds. Returns 'rainbow' | 'aurora' when one begins. */
export function stepWeather(w: WeatherState, t: number, dt: number, rng: Rng, P: Preset): 'rainbow' | 'aurora' | null {
  let happened: 'rainbow' | 'aurora' | null = null;
  const hour = hourOf(t);

  if (t >= w.next) {
    const wasRain = w.regime === 3;
    const { cloud, rain } = P.weather;
    // Regime weights: clear, fair, cloudy, rain. Rain rarely follows rain.
    const weights = [
      1.2 * (1 - cloud), 1.0, 0.9 * cloud + 0.15,
      wasRain ? 0.05 : rain * (w.regime === 2 ? 1.6 : 0.6),
    ];
    w.regime = rng.weighted(weights);
    if (w.regime === 0) { w.tCloud = rng.range(0.02, 0.18); w.tRain = 0; w.next = t + rng.range(3, 8) * HOUR; }
    else if (w.regime === 1) { w.tCloud = rng.range(0.25, 0.5); w.tRain = 0; w.next = t + rng.range(2, 6) * HOUR; }
    else if (w.regime === 2) { w.tCloud = rng.range(0.6, 0.85); w.tRain = 0; w.next = t + rng.range(1.5, 4) * HOUR; }
    else { w.tCloud = rng.range(0.85, 1); w.tRain = rng.range(0.45, 1); w.next = t + rng.range(0.6, 2.2) * HOUR; }
    // Rain comes with wind: a squall is never still, and the sea gets up with it.
    w.tWind = w.regime === 3
      ? clamp01(Math.max(0.55, P.weather.wind * rng.range(0.9, 1.6) + 0.25))
      : clamp01(P.weather.wind * rng.range(0.4, 1.5));
    w.windDir += rng.range(-0.6, 0.6);
    if (wasRain && w.regime !== 3) {
      const alt = sunAltitude(hour, P.atmo.latitude);
      if (alt > 4 && alt < 42 && rng.chance(0.75)) {
        w.rainbowUntil = t + rng.range(0.6, 1.4) * HOUR;
        happened = 'rainbow';
      }
    }
  }

  // Aurora: at most one roll per night, only for presets that allow it.
  const day = dayOf(t);
  const night = hour > 21 || hour < 3.5;
  if (P.atmo.aurora > 0 && night) {
    const nightId = hour > 12 ? day : day - 1;
    if (w.auroraDay !== nightId) {
      w.auroraDay = nightId;
      if (rng.chance(P.atmo.aurora)) { w.aurora = rng.range(0.5, 1); happened = happened ?? 'aurora'; }
      else w.aurora = 0;
    }
  } else if (!night) {
    w.aurora = 0;
  }

  const k = (tau: number) => 1 - Math.exp(-dt / tau);
  w.cloud += (w.tCloud - w.cloud) * k(40 * 60);
  w.rain += ((w.cloud > 0.6 ? w.tRain : 0) - w.rain) * k(14 * 60);
  w.wind += (w.tWind - w.wind) * k(30 * 60);
  return happened;
}

export const rainbowVisible = (w: WeatherState, t: number) => t < w.rainbowUntil;
export const SECONDS_PER_DAY = DAY;
