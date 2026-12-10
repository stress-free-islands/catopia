/**
 * Time-of-day and weather -> light, sky and haze colours. Presets supply the palette; this module
 * interpolates it by sun altitude so dawn, daylight, golden hour and night stay coherent across
 * the sky dome, the water, the fog and the scene lights.
 */
import * as THREE from 'three';
import { hourOf, sunAltitude, sunDir } from '../sim/clock';
import type { Preset } from '../sim/presets';
import { U } from './shared';

const ALT = [-18, -10, -4, 0, 6, 16, 40];
const BAND = [0, 0.1, 0.7, 1.0, 0.5, 0.08, 0];
const LIGHT_I = [1.05, 1.05, 0.4, 0.9, 2.1, 2.8, 3.1];
const HEMI_I = [1.0, 1.0, 1.05, 1.3, 1.7, 2.1, 2.3];
const CLOUD_B = [0.07, 0.08, 0.24, 0.62, 0.92, 1.0, 1.05];

interface Keys { zen: THREE.Color[]; hor: THREE.Color[]; light: THREE.Color[]; band: THREE.Color }
const keyCache = new Map<string, Keys>();
const MOON = new THREE.Color(0x9db4e8);
const NIGHT_AMBIENT = new THREE.Color(0x2f4a8c);

function keysFor(P: Preset, morning: boolean): Keys {
  const id = `${P.id}${morning ? 'am' : 'pm'}`;
  let k = keyCache.get(id);
  if (k) return k;
  const a = P.atmo;
  const c = (h: number) => new THREE.Color(h);
  const mix = (x: THREE.Color, y: THREE.Color, t: number) => x.clone().lerp(y, t);
  const night = c(a.nightZenith), nightH = c(a.nightHorizon), twi = c(a.twiZenith), twiH = c(a.twiHorizon);
  const day = c(a.dayZenith), dayH = c(a.dayHorizon);
  const lowH = c(morning ? a.dawnHorizon : a.duskHorizon);
  const band = c(morning ? a.dawnBand : a.duskBand);
  const gold = c(a.goldLight), white = c(0xfff3e2);
  k = {
    zen: [night, mix(night, twi, 0.35), twi, mix(twi, day, 0.45), mix(twi, day, 0.78), mix(twi, day, 0.96), day],
    hor: [nightH, mix(nightH, twiH, 0.35), twiH, lowH, mix(lowH, dayH, 0.2), mix(lowH, dayH, 0.8), dayH],
    light: [MOON, MOON, MOON, mix(gold, band, 0.5), gold, mix(gold, white, 0.65), white],
    band,
  };
  keyCache.set(id, k);
  return k;
}

/** Values the rest of the renderer reads each frame (colours live in the shared uniforms). */
export const atmo = {
  hour: 12, sunAlt: 45, night: 0,
  lightIntensity: 3, hemiIntensity: 1,
  hemiSky: new THREE.Color(), hemiGround: new THREE.Color(),
  cloud: 0.2, rain: 0, wind: 0.3, gust: 0.3, windDir: 0.6, rainbow: 0, aurora: 0, mist: 0,
};

const tmp: [number, number, number] = [0, 0, 0];
const grey = new THREE.Color();
const c1 = new THREE.Color();
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lum = (c: THREE.Color) => c.r * 0.3 + c.g * 0.5 + c.b * 0.2;

export function updateAtmosphere(
  P: Preset, simT: number,
  w: { cloud: number; rain: number; wind: number; windDir: number; rainbow: number; aurora: number },
  dt: number,
) {
  const hour = hourOf(simT);
  const lat = P.atmo.latitude;
  const alt = sunAltitude(hour, lat);
  atmo.hour = hour;
  atmo.sunAlt = alt;

  // Weather eases toward the simulation's values so changes read as gradual.
  const ease = 1 - Math.exp(-dt * 0.6);
  atmo.cloud += (w.cloud - atmo.cloud) * ease;
  atmo.rain += (w.rain - atmo.rain) * ease;
  atmo.wind += (w.wind - atmo.wind) * ease;
  atmo.rainbow += (w.rainbow - atmo.rainbow) * (1 - Math.exp(-dt * 0.25));
  atmo.aurora += (w.aurora - atmo.aurora) * (1 - Math.exp(-dt * 0.25));
  atmo.windDir = w.windDir;
  const cover = atmo.cloud, rain = atmo.rain;

  sunDir(hour, lat, tmp);
  U.sunDir.value.set(tmp[0], tmp[1], tmp[2]);
  sunDir(hour + 12.6, lat * 0.75, tmp);
  U.moonDir.value.set(tmp[0], tmp[1], tmp[2]);

  let i = 0;
  while (i < ALT.length - 2 && alt > ALT[i + 1]) i++;
  const t = sstep(ALT[i], ALT[i + 1], alt);
  const k = keysFor(P, hour < 12);
  const lerpN = (arr: number[]) => arr[i] + (arr[i + 1] - arr[i]) * t;

  const zen = U.zenith.value.lerpColors(k.zen[i], k.zen[i + 1], t);
  const hor = U.horizon.value.lerpColors(k.hor[i], k.hor[i + 1], t);
  const light = U.lightCol.value.lerpColors(k.light[i], k.light[i + 1], t);

  // Overcast pulls the sky toward a soft grey and dims direct light.
  const l = lum(hor) * 0.85 + lum(zen) * 0.15;
  grey.setRGB(l * 0.84, l * 0.88, l * 0.94);
  zen.lerp(c1.copy(grey).multiplyScalar(0.8), cover * cover * 0.8);
  hor.lerp(grey, cover * 0.6);
  zen.multiplyScalar(1 - rain * 0.25);
  hor.multiplyScalar(1 - rain * 0.2);

  const night = sstep(-2, -12, alt);
  atmo.night = night;
  atmo.lightIntensity = lerpN(LIGHT_I) * (1 - 0.7 * Math.pow(cover, 1.5));
  atmo.hemiIntensity = lerpN(HEMI_I) * (1 - 0.18 * cover - 0.1 * rain);

  const sunUp = alt > -4;
  const dir = U.lightDir.value.copy(sunUp ? U.sunDir.value : U.moonDir.value);
  dir.y = Math.max(dir.y, sunUp ? 0.09 : 0.3);
  dir.normalize();

  U.bandCol.value.copy(k.band);
  U.bandAmt.value = lerpN(BAND) * (1 - cover * 0.7);
  const sunColIdx = Math.max(i, 3);
  U.sunCol.value.lerpColors(k.light[sunColIdx], k.light[Math.min(6, sunColIdx + 1)], i >= 3 ? t : 0);
  U.glowCol.value.copy(U.sunCol.value).multiplyScalar(sstep(-14, 1, alt) * (1 - cover * 0.75) * (0.45 + 0.7 * lerpN(BAND)));
  // A low sun is a soft amber disc; only a high sun is blinding white.
  U.sunCol.value.multiplyScalar(0.2 + 0.8 * sstep(3, 26, alt));
  U.sunVis.value = sstep(-1.5, 0.6, alt) * (1 - sstep(0.55, 0.95, cover));
  U.moonVis.value = sstep(-4, -10, alt) * (1 - sstep(0.6, 0.95, cover));
  U.stars.value = sstep(-3, -13, alt) * (1 - cover);
  U.aurora.value = atmo.aurora * sstep(-6, -14, alt) * (1 - cover * 0.8);
  U.rainbow.value = atmo.rainbow * sstep(2, 6, alt) * (1 - sstep(38, 44, alt));
  U.cover.value = cover;

  const cb = lerpN(CLOUD_B);
  U.cloudLit.value.copy(hor).lerp(light, 0.6).multiplyScalar(cb * (1 - rain * 0.3));
  if (alt < -4) U.cloudLit.value.lerp(c1.copy(MOON).multiplyScalar(cb), 0.5);
  U.cloudDark.value.copy(zen).lerp(hor, 0.4).multiplyScalar(0.72 - cover * 0.2);

  const bump = Math.max(0, 1 - Math.abs(hour - 6.6) / 1.9);
  atmo.mist = (P.atmo.dawnMist - 1) * bump * bump * (3 - 2 * bump) * (1 - atmo.wind * 0.5);
  U.fogColor.value.copy(hor).lerp(zen, 0.15);
  U.fogDensity.value = P.atmo.fog * (1 + atmo.mist) * (1 + rain * 1.6 + cover * 0.3);

  // Sky fill, pulled part-way to neutral so shade reads as cool rather than blue.
  atmo.hemiSky.copy(zen).lerp(hor, 0.55);
  const hl = lum(atmo.hemiSky);
  atmo.hemiSky.lerp(c1.setRGB(hl, hl, hl), 0.35).add(c1.copy(NIGHT_AMBIENT).multiplyScalar(night));
  atmo.hemiGround.setRGB(0.5, 0.48, 0.36).lerp(hor, 0.35).multiplyScalar(0.72).add(c1.copy(NIGHT_AMBIENT).multiplyScalar(night * 0.5));

  U.irr.value.copy(light).multiplyScalar((atmo.lightIntensity * Math.max(dir.y, 0.06)) / Math.PI)
    .add(c1.copy(atmo.hemiSky).multiplyScalar((atmo.hemiIntensity / Math.PI) * 1.2));
  U.specAmt.value = (1 - cover * 0.85) * (sunUp ? sstep(-4, 2, alt) : 0.3);

  // The wind as felt: gusts, a slow irregular swell on the weather's steady value, so that grass,
  // rain, petals and water breathe together instead of leaning at one fixed angle; stronger winds
  // gust harder. The direction wanders a little too.
  gustT += dt;
  const gust = 0.5 + 0.5 * (0.6 * Math.sin(gustT * 0.31) + 0.4 * Math.sin(gustT * 0.73 + 2.1));
  atmo.gust = atmo.wind * (0.55 + 0.75 * gust);
  const dirNow = atmo.windDir + 0.12 * Math.sin(gustT * 0.17);
  U.wind.value = atmo.gust;
  U.windVec.value.set(Math.cos(dirNow), Math.sin(dirNow));
  // Sea state follows the steady wind (the sim already eases it over half an hour), and a rain
  // squall whips the water up further.
  U.sea.value = Math.min(1, atmo.wind * 0.9 + rain * 0.6);
  U.rain.value = rain;
  U.cloudOff.value.x += Math.cos(atmo.windDir) * dt * (0.0012 + atmo.wind * 0.004);
  U.cloudOff.value.y += Math.sin(atmo.windDir) * dt * (0.0012 + atmo.wind * 0.004);
}
let gustT = 0;
