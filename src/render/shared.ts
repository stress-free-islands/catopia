/** Uniforms, procedural textures and GLSL shared by the sky, water and vegetation shaders. */
import * as THREE from 'three';
import { Rng } from '../sim/rng';

/** One uniform object per value, shared by reference across every material that needs it. */
export const U = {
  time: { value: 0 },
  wind: { value: 0.3 },                            // the wind as felt this frame, gusting about the weather's steady value
  windVec: { value: new THREE.Vector2(1, 0) },
  sea: { value: 0.3 },                             // sea state 0..1: wind raises the swell, a rain squall more so
  rain: { value: 0 },
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  moonDir: { value: new THREE.Vector3(0, -1, 0) },
  lightDir: { value: new THREE.Vector3(0, 1, 0) },
  lightCol: { value: new THREE.Color(1, 1, 1) },
  zenith: { value: new THREE.Color(0.2, 0.4, 0.9) },
  horizon: { value: new THREE.Color(0.7, 0.8, 0.95) },
  bandCol: { value: new THREE.Color(1, 0.5, 0.3) },
  bandAmt: { value: 0 },
  glowCol: { value: new THREE.Color(1, 0.9, 0.7) },
  sunCol: { value: new THREE.Color(1, 1, 1) },
  cloudLit: { value: new THREE.Color(1, 1, 1) },
  cloudDark: { value: new THREE.Color(0.5, 0.55, 0.65) },
  cover: { value: 0.3 },
  cloudOff: { value: new THREE.Vector2() },
  stars: { value: 0 },
  aurora: { value: 0 },
  rainbow: { value: 0 },
  sunVis: { value: 1 },
  moonVis: { value: 0 },
  irr: { value: new THREE.Color(1, 1, 1) },       // approximate irradiance, tints unlit water & particles
  fogColor: { value: new THREE.Color(0.7, 0.8, 0.9) },
  fogDensity: { value: 0.0012 },
  specAmt: { value: 1 },
  noise: { value: null as THREE.Texture | null },
  waterNormal: { value: null as THREE.Texture | null },
};

function lattice(rng: Rng, n: number): Float32Array {
  const g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = rng.next();
  return g;
}

function sampleLattice(g: Float32Array, n: number, u: number, v: number): number {
  const x = u * n, y = v * n;
  const xi = Math.floor(x), yi = Math.floor(y);
  let fx = x - xi, fy = y - yi;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % n) + n) % n, x1 = (x0 + 1) % n, y0 = ((yi % n) + n) % n, y1 = (y0 + 1) % n;
  const a = g[y0 * n + x0], b = g[y0 * n + x1], c = g[y1 * n + x0], d = g[y1 * n + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

const SIZE = 256;

/** Tileable smooth value noise: R, G, B hold independent noise at 16, 32 and 64 features per tile. */
function makeNoise(): THREE.DataTexture {
  const rng = new Rng(20261207);
  const data = new Uint8Array(SIZE * SIZE * 4);
  const ls = [16, 32, 64].map((n) => ({ n, g: lattice(rng, n) }));
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const o = (y * SIZE + x) * 4;
    for (let k = 0; k < 3; k++) data[o + k] = Math.round(sampleLattice(ls[k].g, ls[k].n, x / SIZE, y / SIZE) * 255);
    data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Tileable ripple slopes (dh/dx, dh/dz in RG) from a few octaves of the same kind of noise. */
function makeWaterNormal(): THREE.DataTexture {
  const rng = new Rng(777);
  const octs = [8, 16, 32, 64].map((n, i) => ({ n, g: lattice(rng, n), a: 1 / (i + 1) }));
  const h = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    let s = 0;
    for (const o of octs) s += sampleLattice(o.g, o.n, x / SIZE, y / SIZE) * o.a;
    h[y * SIZE + x] = s;
  }
  const data = new Uint8Array(SIZE * SIZE * 4);
  const at = (x: number, y: number) => h[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const o = (y * SIZE + x) * 4;
    const dx = (at(x + 1, y) - at(x - 1, y)) * 6, dy = (at(x, y + 1) - at(x, y - 1)) * 6;
    data[o] = Math.round(Math.min(1, Math.max(0, dx * 0.5 + 0.5)) * 255);
    data[o + 1] = Math.round(Math.min(1, Math.max(0, dy * 0.5 + 0.5)) * 255);
    data[o + 2] = Math.round(Math.min(1, at(x, y) / 2.1) * 255);
    data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function ensureTextures() {
  if (!U.noise.value) U.noise.value = makeNoise();
  if (!U.waterNormal.value) U.waterNormal.value = makeWaterNormal();
}

/** Analytic sky colour for a direction. Used by the sky dome and by water reflections. */
export const SKY_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uBandCol;
uniform float uBandAmt;
uniform vec3 uGlowCol;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform float uCover;
uniform vec2 uCloudOff;
uniform sampler2D uNoise;

vec3 skyBase(vec3 d) {
  float y = max(d.y, 0.0);
  float t = pow(1.0 - y, 3.2);
  vec3 c = mix(uZenith, uHorizon, t);
  float cs = dot(d, uSunDir);
  float side = pow(clamp(cs * 0.5 + 0.5, 0.0, 1.0), 3.0);
  c = mix(c, uBandCol, uBandAmt * side * pow(1.0 - y, 7.0));
  float g = pow(max(cs, 0.0), 6.0) * 0.3 + pow(max(cs, 0.0), 48.0) * 0.7;
  c += uGlowCol * g * (0.3 + 0.7 * pow(1.0 - y, 2.0));
  return c;
}

float cloudFbm(vec2 p, int octaves) {
  float a = 0.5, s = 0.0, n = 0.0;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    if (i >= octaves) break;
    s += a * texture2D(uNoise, p).r;
    n += a;
    p = r * p * 2.02 + 0.37;
    a *= 0.5;
  }
  return s / n;
}

// Cheap cloud layer for reflections: coverage only, flat-lit.
vec3 skyReflect(vec3 d) {
  vec3 c = skyBase(d);
  float y = max(d.y, 0.0);
  vec2 uv = d.xz / (y + 0.12) * 0.1 + uCloudOff;
  float dens = cloudFbm(uv, 3);
  float cov = mix(0.74, 0.3, uCover);
  float a = smoothstep(cov, cov + 0.22, dens) * smoothstep(0.02, 0.22, y);
  return mix(c, mix(uCloudLit, uCloudDark, 0.45), a * 0.85);
}
`;

export const skyUniforms = () => ({
  uSunDir: U.sunDir, uZenith: U.zenith, uHorizon: U.horizon, uBandCol: U.bandCol, uBandAmt: U.bandAmt,
  uGlowCol: U.glowCol, uCloudLit: U.cloudLit, uCloudDark: U.cloudDark, uCover: U.cover, uCloudOff: U.cloudOff,
  uNoise: U.noise,
});

export const FOG_GLSL = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogDensity;
vec3 applyFog(vec3 col, float dist) {
  float f = 1.0 - exp(-dist * dist * uFogDensity * uFogDensity);
  return mix(col, uFogColor, f);
}
`;
