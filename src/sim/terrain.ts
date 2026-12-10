/**
 * Seeded island generator shared by all four presets.
 * preset + seed + GEN_VERSION fully determine terrain, shoreline, fresh water, vegetation,
 * shelters, resources and scenic camera anchors. Pure TypeScript: it runs identically in the
 * simulation worker, on the main thread (for rendering) and headlessly in tests.
 */
import { Rng, hashString, clamp, clamp01, lerp, smoothstep } from './rng';
import { Noise2D } from './noise';
import { PRESETS, type FloraKind, type FloraRule, type Preset, type PresetId } from './presets';

export const GEN_VERSION = 1;
export const GRID = 160;
export const N = GRID + 1;
export const WORLD = 208;
export const CELL = WORLD / GRID;
export const HALF = WORLD / 2;
export const NO_WATER = -100;

export const BIOME = { sand: 0, grass: 1, rock: 2, meadow: 3, forest: 4, alt: 5, bed: 6 } as const;

export interface FloraItem {
  kind: FloraKind;
  x: number; y: number; z: number;
  s: number;   // scale
  r: number;   // rotation about Y
  v: number;   // variant seed 0..1
  c: number;   // tint seed 0..1
  lx: number; lz: number; // lean (palms bow toward the sea)
}
export interface Pond { x: number; z: number; r: number; level: number }
export interface Waterfall { x: number; z: number; top: number; bottom: number; dx: number; dz: number; width: number }
export interface Spot { x: number; z: number; label: string }
export interface FacingSpot extends Spot { fx: number; fz: number; fresh: boolean }
export interface Anchor { px: number; py: number; pz: number; lx: number; ly: number; lz: number; label: string }

export interface Island {
  presetId: PresetId;
  seed: string;
  version: number;
  attempt: number;
  height: Float32Array;   // N*N terrain height, sea level = 0
  water: Float32Array;    // N*N fresh-water surface level, NO_WATER where dry
  inland: Float32Array;   // N*N approximate signed distance inland (m)
  slope: Float32Array;    // N*N
  biome: Uint8Array;      // N*N
  walk: Uint8Array;       // N*N, 1 = part of the connected walkable habitat
  waterDist: Float32Array;// N*N distance to fresh water in cells (capped)
  flora: FloraItem[];
  ponds: Pond[];
  streams: Float32Array[];        // x, z, level triples
  waterfall: Waterfall | null;
  lagoon: { x: number; z: number; r: number } | null;
  peak: { x: number; z: number; h: number; r: number } | null;
  prey: Spot[];
  fish: FacingSpot[];
  drink: FacingSpot[];
  shelters: Spot[];
  vistas: Spot[];
  anchors: Anchor[];
  spawn: { x: number; z: number };
  maxH: number;
  walkCount: number;
  valid: boolean;
}

export const vx = (i: number) => i * CELL - HALF;
export const gi = (x: number) => clamp(Math.round((x + HALF) / CELL), 0, GRID);
export const vidx = (x: number, z: number) => gi(z) * N + gi(x);

/** Height on the exact triangles the renderer draws, so cats stand on the visible ground. */
export function triHeight(H: Float32Array, x: number, z: number): number {
  let fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
  fx = clamp(fx, 0, GRID - 1e-4);
  fz = clamp(fz, 0, GRID - 1e-4);
  const i = Math.floor(fx), j = Math.floor(fz);
  const u = fx - i, v = fz - j;
  const o = j * N + i;
  const h00 = H[o], h10 = H[o + 1], h01 = H[o + N], h11 = H[o + N + 1];
  if (((i + j) & 1) === 0) {
    return u > v ? h00 + u * (h10 - h00) + v * (h11 - h10) : h00 + u * (h11 - h01) + v * (h01 - h00);
  }
  return u + v < 1
    ? h00 + u * (h10 - h00) + v * (h01 - h00)
    : h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
}

export const heightAt = (isl: Island, x: number, z: number) => triHeight(isl.height, x, z);

/** Fresh-water surface at a point, or NO_WATER. */
export function freshAt(isl: Island, x: number, z: number): number {
  return isl.water[vidx(x, z)];
}

const smin = (a: number, b: number, k: number) => {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};

class SpatialHash {
  private cells = new Map<number, number[]>();
  constructor(private size: number) {}
  private key(cx: number, cz: number) { return (cx + 1024) * 4096 + (cz + 1024); }
  add(x: number, z: number) {
    const k = this.key(Math.floor(x / this.size), Math.floor(z / this.size));
    const c = this.cells.get(k);
    if (c) c.push(x, z); else this.cells.set(k, [x, z]);
  }
  near(x: number, z: number, r: number): boolean {
    const cx = Math.floor(x / this.size), cz = Math.floor(z / this.size);
    const n = Math.ceil(r / this.size), r2 = r * r;
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      const c = this.cells.get(this.key(cx + a, cz + b));
      if (!c) continue;
      for (let i = 0; i < c.length; i += 2) {
        const dx = c[i] - x, dz = c[i + 1] - z;
        if (dx * dx + dz * dz < r2) return true;
      }
    }
    return false;
  }
  count(x: number, z: number, r: number): number {
    const cx = Math.floor(x / this.size), cz = Math.floor(z / this.size);
    const n = Math.ceil(r / this.size), r2 = r * r;
    let k = 0;
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      const c = this.cells.get(this.key(cx + a, cz + b));
      if (!c) continue;
      for (let i = 0; i < c.length; i += 2) {
        const dx = c[i] - x, dz = c[i + 1] - z;
        if (dx * dx + dz * dz < r2) k++;
      }
    }
    return k;
  }
}

const TREES: FloraKind[] = ['palm', 'broadleaf', 'sakura', 'pine'];
const isBig = (k: FloraKind) => TREES.includes(k) || k === 'boulder';

const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
function compass(x: number, z: number): string {
  // +x is east, +z is south.
  const a = Math.atan2(z, x);
  return DIRS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}

/** A short human label for a location, used in memories and profiles. */
export function placeName(isl: Island, x: number, z: number): string {
  const P = PRESETS[isl.presetId];
  const wf = isl.waterfall;
  if (wf && Math.hypot(x - wf.x, z - wf.z) < 13) return 'the waterfall pool';
  for (let k = 0; k < isl.ponds.length; k++) {
    const p = isl.ponds[k];
    if (Math.hypot(x - p.x, z - p.z) < p.r + 6) {
      return isl.ponds.length > 1 ? `the ${compass(p.x, p.z)} pond` : 'the pond';
    }
  }
  const i = vidx(x, z);
  if (isl.waterDist[i] < 2.5) return 'the stream';
  const lg = isl.lagoon;
  const b = isl.biome[i];
  if (lg && Math.hypot(x - lg.x, z - lg.z) < lg.r + 12 && b === BIOME.sand) return 'the lagoon beach';
  const dir = compass(x, z);
  const far = Math.hypot(x, z) > 22;
  if (isl.height[i] > isl.maxH * 0.62) return `the ${P.names.high}`;
  if (b === BIOME.sand) return `the ${dir} ${P.names.shore}`;
  if (b === BIOME.rock) return `the ${dir} rocks`;
  if (b === BIOME.forest) return far ? `the ${dir} ${P.names.grove}` : `the ${P.names.grove}`;
  return far ? `the ${dir} meadow` : 'the heart of the island';
}

export function generateIsland(presetId: PresetId, seed: string): Island {
  let isl = build(presetId, seed, 0);
  for (let attempt = 1; attempt < 8 && !isl.valid; attempt++) isl = build(presetId, seed, attempt);
  return isl;
}

function build(presetId: PresetId, seed: string, attempt: number): Island {
  const P: Preset = PRESETS[presetId];
  const T = P.terrain;
  const rng = new Rng(hashString(`${presetId}|${seed}|${GEN_VERSION}|${attempt}`));
  const nCoast = new Noise2D(rng.u32());
  const nHill = new Noise2D(rng.u32());
  const nCliff = new Noise2D(rng.u32());
  const nCluster = new Noise2D(rng.u32());
  const nDetail = new Noise2D(rng.u32());

  const R = T.radius;
  const rot = T.lagoon ? rng.range(-0.28, 0.28) : rng.range(0, Math.PI * 2);
  const cr = Math.cos(rot), sr = Math.sin(rot);

  // The cove opens to the west so the sun sets over its mouth.
  const lagA = Math.PI + rot;
  const lagoon = T.lagoon
    ? { x: Math.cos(lagA) * R * 0.55, z: Math.sin(lagA) * R * 0.55, r: R * 0.47 }
    : null;

  const bays: { x: number; z: number; r: number }[] = [];
  const bayBase = rng.range(0, Math.PI * 2);
  for (let k = 0; k < T.bays; k++) {
    const a = bayBase + (k * Math.PI * 2) / T.bays + rng.range(-0.4, 0.4);
    const d = R * rng.range(0.96, 1.08);
    bays.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: R * rng.range(0.2, 0.29) });
  }

  let peak: Island['peak'] = null;
  if (T.peak > 0) {
    if (lagoon) {
      peak = { x: -Math.cos(lagA) * R * 0.42, z: -Math.sin(lagA) * R * 0.42, h: T.peak, r: T.peakRadius };
    } else {
      const a = rng.range(0, Math.PI * 2);
      peak = { x: Math.cos(a) * R * 0.14, z: Math.sin(a) * R * 0.14, h: T.peak * rng.range(0.9, 1.1), r: T.peakRadius };
    }
  }

  // Distance from the lagoon's centre, warped so its shoreline is a natural cove rather than a circle.
  const lagD = (x: number, z: number) => {
    if (!lagoon) return 1e9;
    const dx = x - lagoon.x, dz = z - lagoon.z, a = Math.atan2(dz, dx);
    return Math.hypot(dx, dz) * (1 + 0.1 * Math.sin(a * 2 + rot * 5 + 1.3) + 0.06 * Math.sin(a * 3 + 2.1))
      + nCoast.fbm(x / 30 + 31.7, z / 30 - 12.3, 3) * 7;
  };

  const landM = (x: number, z: number) => {
    const rx = x * cr + z * sr, rz = -x * sr + z * cr;
    const d = Math.hypot(rx / T.aspect, rz * T.aspect);
    let m = R - d + nCoast.fbm(x * T.coastFreq, z * T.coastFreq, 4) * T.coastAmp * R * 1.6;
    for (const b of bays) m = smin(m, Math.hypot(x - b.x, z - b.z) - b.r, 5);
    if (lagoon) m = smin(m, lagD(x, z) - lagoon.r, 5);
    return m;
  };

  const H = new Float32Array(N * N);
  const W = new Float32Array(N * N).fill(NO_WATER);
  const M = new Float32Array(N * N);
  const CM = new Float32Array(N * N);

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = vx(i), z = vx(j), o = j * N + i;
      const m = landM(x, z);
      M[o] = m;
      const lagness = lagoon
        ? smoothstep(lagoon.r + 9, lagoon.r - 3, lagD(x, z))
        : 0;
      let cm = T.cliff <= 0 ? 0 : smoothstep(-0.12, 0.12, nCliff.fbm(x / 70, z / 70, 2) - (1 - 2 * T.cliff));
      cm *= 1 - lagness;
      CM[o] = cm;
      const bw = lerp(T.beachWidth, 1.3, cm), bs = lerp(T.beachSlope, 0.85, cm);
      let h: number;
      if (m < 0) {
        const sh = lerp(T.shelf, 0.55, cm);
        h = Math.max(-10, m * sh * (1 + -m / 30));
        if (lagoon) h = lerp(h, Math.max(h, -2.3 + 0.3 * nDetail.get(x / 9, z / 9)), lagness);
      } else {
        const beachH = Math.min(m, bw) * bs;
        const t = smoothstep(bw, bw + 12, m);
        let hills = nHill.fbm(x * T.hillFreq, z * T.hillFreq, 4) * 0.5 + 0.5;
        if (T.ridged > 0) {
          const r = 1 - Math.abs(nHill.fbm(x * T.hillFreq * 1.3 + 40, z * T.hillFreq * 1.3 - 17, 4));
          hills = lerp(hills, r * r, T.ridged);
        }
        const far = smoothstep(bw, bw + 32, m);
        h = beachH + t * T.inland + far * T.hillAmp * Math.pow(clamp01(hills), 1.5)
          + cm * smoothstep(0, 3, m) * T.cliffH * (0.6 + 0.4 * hills);
        if (peak) {
          const dp = Math.hypot(x - peak.x, z - peak.z);
          h += peak.h * Math.exp(-(dp * dp) / (peak.r * peak.r)) * smoothstep(0, 14, m);
        }
        h += nDetail.get(x / 6, z / 6) * 0.1 * t;
      }
      H[o] = h;
    }
  }

  const forNear = (x: number, z: number, rad: number, fn: (o: number, d: number) => void) => {
    const i0 = Math.max(0, Math.floor((x - rad + HALF) / CELL)), i1 = Math.min(GRID, Math.ceil((x + rad + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((z - rad + HALF) / CELL)), j1 = Math.min(GRID, Math.ceil((z + rad + HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(vx(i) - x, vx(j) - z);
      if (d <= rad) fn(j * N + i, d);
    }
  };

  const rimLevel = (x: number, z: number, r: number) => {
    let level = Infinity, hi = -Infinity;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const h = triHeight(H, x + Math.cos(a) * (r + 1.7), z + Math.sin(a) * (r + 1.7));
      if (h < level) level = h;
      if (h > hi) hi = h;
    }
    return { level: level - 0.06, range: hi - level };
  };

  const ponds: Pond[] = [];
  const stampPond = (x: number, z: number, r: number, depth: number, bank: number, level: number) => {
    forNear(x, z, r + 16, (o, d) => {
      const target = d < r ? level - depth * (1 - (d / r) * (d / r)) : level + (d - r) * bank;
      if (H[o] > target) H[o] = target;
      if (d < r + 1.8 && H[o] < level - 0.02) W[o] = level;
    });
    ponds.push({ x, z, r, level });
  };

  // --- Waterfall (tropical): a raised rock shelf above a pool, on the peak's lagoon-facing flank.
  let waterfall: Waterfall | null = null;
  const streamStarts: { x: number; z: number; level: number }[] = [];
  if (T.waterfall && peak && lagoon) {
    let dx = lagoon.x - peak.x, dz = lagoon.z - peak.z;
    const dl = Math.hypot(dx, dz);
    dx /= dl; dz /= dl;
    const wx = peak.x + dx * peak.r * 0.72, wz = peak.z + dz * peak.r * 0.72;
    const cx = wx + dx * 5.6, cz = wz + dz * 5.6, pr = 4.6;
    const level = Math.max(0.8, rimLevel(cx, cz, pr).level);
    const top = level + 7.5;
    forNear(wx, wz, 18, (o) => {
      const px = vx(o % N) - wx, pz = vx(Math.floor(o / N)) - wz;
      const u = px * dx + pz * dz, v = Math.abs(-px * dz + pz * dx);
      if (u > 0.4) return;
      const f = (1 - smoothstep(4.5, 9, v)) * (1 - smoothstep(7, 13, -u));
      const raised = lerp(H[o], top, f);
      if (raised > H[o]) H[o] = raised;
    });
    stampPond(cx, cz, pr, 1.0, 3.5, level);
    // The spring that feeds the fall: a small basin sunk into the shelf behind the lip, its rim a
    // little proud of the rock, and from it a channel to the lip with a rounded bed, narrow at the
    // spring and widening to the lip, bowed gently to one side. The water lies half a metre below
    // the shelf, so the banks show either side of it instead of a flat strip laid on the rock.
    const upper = top - 0.5;
    const SR = 2.0, SB = 9.5, CL = SB - SR * 0.7;
    const qx = -dz, qz = dx, bow = dz >= 0 ? 1 : -1;
    const sx = wx - dx * SB, sz = wz - dz * SB;
    forNear(sx, sz, SR + 2.6, (o, d) => {
      const rim = top + 0.35 * (1 - smoothstep(SR, SR + 2.6, d));
      if (d >= SR && H[o] < rim) H[o] = rim;
    });
    forNear(sx, sz, SR, (o, d) => {
      const target = upper - 0.6 * (1 - (d / SR) * (d / SR));
      if (H[o] > target) H[o] = target;
      if (H[o] < upper - 0.02) W[o] = upper;
    });
    for (let s = 0.4; s <= CL; s += 0.5) {
      const k = s / CL, side = bow * Math.sin(k * Math.PI);
      const px = wx - dx * s + qx * side, pz = wz - dz * s + qz * side;
      const hw = lerp(1.6, 1.0, k);
      forNear(px, pz, hw + 1.2, (o, d) => {
        const target = d < hw ? upper + 0.25 - 0.75 * (1 - (d / hw) * (d / hw)) : upper + 0.25 + (d - hw) * 0.45;
        if (H[o] > target) H[o] = target;
        if (d < hw && H[o] < upper - 0.02) W[o] = upper;
      });
    }
    waterfall = { x: wx, z: wz, top: upper, bottom: level, dx, dz, width: 2.6 };
    streamStarts.push({ x: cx + dx * (pr - 0.4), z: cz + dz * (pr - 0.4), level });
  }

  // --- Ponds: flat, well-inland spots.
  for (let k = 0; k < T.ponds; k++) {
    let best: { x: number; z: number; r: number; level: number; score: number } | null = null;
    for (let t = 0; t < 260; t++) {
      const x = rng.range(-R, R), z = rng.range(-R, R);
      const r = rng.range(4.6, 7.2);
      const o = vidx(x, z);
      if (M[o] < T.beachWidth + 15 + r) continue;
      if (peak && Math.hypot(x - peak.x, z - peak.z) < peak.r * 1.15) continue;
      let ok = true;
      for (const p of ponds) if (Math.hypot(x - p.x, z - p.z) < 30) ok = false;
      if (!ok) continue;
      const rim = rimLevel(x, z, r);
      if (rim.level < 1.0 || rim.range > 2.2) continue;
      const score = -rim.range + rng.next() * 0.4 - CM[o];
      if (!best || score > best.score) best = { x, z, r, level: rim.level, score };
    }
    if (!best) continue;
    stampPond(best.x, best.z, best.r, 0.95, 0.32, best.level);
    if (streamStarts.length < T.streams) {
      const gx = landM(best.x + 2, best.z) - landM(best.x - 2, best.z);
      const gz = landM(best.x, best.z + 2) - landM(best.x, best.z - 2);
      const gl = Math.hypot(gx, gz) || 1;
      streamStarts.push({ x: best.x - (gx / gl) * (best.r - 0.5), z: best.z - (gz / gl) * (best.r - 0.5), level: best.level });
    }
  }

  // --- Streams: follow the land down to the sea with a gentle meander.
  const streams: Float32Array[] = [];
  const sd = new Float32Array(N * N).fill(1e9);
  const sl = new Float32Array(N * N);
  const SW = 1.5;
  for (const st of streamStarts) {
    const pts: number[] = [st.x, st.z, st.level];
    let x = st.x, z = st.z, lvl = st.level;
    const ph = rng.range(0, 6.28), me = rng.range(0.5, 0.8);
    for (let s = 0; s < 280; s++) {
      const gx = landM(x + 1.5, z) - landM(x - 1.5, z);
      const gz = landM(x, z + 1.5) - landM(x, z - 1.5);
      const a = Math.atan2(-gz, -gx) + Math.sin(s * 0.16 + ph) * me;
      x += Math.cos(a);
      z += Math.sin(a);
      if (Math.abs(x) > HALF - 4 || Math.abs(z) > HALF - 4) break;
      const h = triHeight(H, x, z);
      if (h < 0.02) { pts.push(x, z, 0); break; }
      const existing = W[vidx(x, z)];
      if (s > 7 && existing > NO_WATER / 2 && existing < lvl) { pts.push(x, z, existing); break; }
      lvl = Math.max(0.02, Math.min(lvl - 0.003, h - 0.28));
      pts.push(x, z, lvl);
    }
    for (let k = 0; k < pts.length; k += 3) {
      const px = pts[k], pz = pts[k + 1], pl = pts[k + 2];
      forNear(px, pz, SW + 3.2, (o, d) => {
        const target = d < SW ? pl - 0.32 * (1 - (d / SW) * (d / SW)) : pl + (d - SW) * 0.55;
        if (H[o] > target) H[o] = target;
        if (d < sd[o]) { sd[o] = d; sl[o] = pl; }
      });
    }
    streams.push(new Float32Array(pts));
  }
  for (let o = 0; o < N * N; o++) {
    if (sd[o] < SW + 0.55 && sl[o] >= 0.15 && H[o] < sl[o] - 0.015 && W[o] <= NO_WATER / 2) W[o] = sl[o];
  }

  // --- Derived fields.
  const slope = new Float32Array(N * N);
  let maxH = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = j * N + i;
    const hx = H[j * N + Math.min(GRID, i + 1)] - H[j * N + Math.max(0, i - 1)];
    const hz = H[Math.min(GRID, j + 1) * N + i] - H[Math.max(0, j - 1) * N + i];
    slope[o] = Math.hypot(hx, hz) / (2 * CELL);
    if (H[o] > maxH) maxH = H[o];
  }

  // Distance (in cells) to fresh water, by two chamfer sweeps.
  const WD = new Float32Array(N * N).fill(99);
  for (let o = 0; o < N * N; o++) if (W[o] > NO_WATER / 2) WD[o] = 0;
  const relax = (o: number, p: number, c: number) => { if (WD[p] + c < WD[o]) WD[o] = WD[p] + c; };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = j * N + i;
    if (i > 0) relax(o, o - 1, 1);
    if (j > 0) relax(o, o - N, 1);
    if (i > 0 && j > 0) relax(o, o - N - 1, 1.414);
    if (i < GRID && j > 0) relax(o, o - N + 1, 1.414);
  }
  for (let j = GRID; j >= 0; j--) for (let i = GRID; i >= 0; i--) {
    const o = j * N + i;
    if (i < GRID) relax(o, o + 1, 1);
    if (j < GRID) relax(o, o + N, 1);
    if (i < GRID && j < GRID) relax(o, o + N + 1, 1.414);
    if (i > 0 && j < GRID) relax(o, o + N - 1, 1.414);
  }

  const biome = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const o = j * N + i, x = vx(i), z = vx(j);
    const h = H[o], m = M[o], cm = CM[o];
    const bw = lerp(T.beachWidth, 1.3, cm);
    const cl = nCluster.fbm(x / 36, z / 36, 3);
    const jit = nDetail.get(x / 5 + 31, z / 5 - 8);
    let b: number = BIOME.grass;
    if (h < 0.02) b = cm > 0.5 || P.id === 'northern' ? (h > -1.2 && cm > 0.5 ? BIOME.rock : BIOME.sand) : BIOME.sand;
    else if (slope[o] > 0.78) b = BIOME.rock;
    else if (cm > 0.5 && m < 3.5) b = BIOME.rock;
    else if (W[o] > NO_WATER / 2 || WD[o] < 1.2) b = BIOME.bed;
    else if (m < bw + jit * 2.2 && h < bw * lerp(T.beachSlope, 0.85, cm) + 0.7) b = BIOME.sand;
    else if (T.ridged > 0 && h > maxH * 0.5 + jit * 2) b = BIOME.rock;
    else if (cl > 0.1) b = BIOME.forest;
    else if (cl < -0.13) b = BIOME.meadow;
    else if (nDetail.fbm(x / 22 - 60, z / 22 + 12, 2) > 0.28) b = BIOME.alt;
    biome[o] = b;
  }

  // --- Flora pass 1: trees and boulders (they shape navigation).
  const flora: FloraItem[] = [];
  const bigHash = new SpatialHash(4);
  const treeHash = new SpatialHash(4);
  const blocked = new Uint8Array(N * N);

  const zoneWeight = (rule: FloraRule, x: number, z: number): number => {
    const o = vidx(x, z);
    const h = H[o], m = M[o], b = biome[o], s = slope[o];
    if (W[o] > NO_WATER / 2) return 0;
    const tree = TREES.includes(rule.kind);
    if (rule.zone === 'shore') {
      if (h < -0.7 || m > 6 || m < -3 || s > 1.4) return 0;
      return b === BIOME.rock ? 1 : 0.22;
    }
    if (h < 0.18 || s > (tree ? 0.62 : 1.0)) return 0;
    const bw = lerp(T.beachWidth, 1.3, CM[o]);
    switch (rule.zone) {
      case 'beachEdge': {
        if (b === BIOME.rock) return 0;
        const t = (m - (bw - 5)) / 12;
        return t <= 0 || t >= 1 ? 0 : 1 - Math.abs(t * 2 - 1);
      }
      case 'grove': return b === BIOME.forest ? 1 : b === BIOME.grass || b === BIOME.alt ? 0.05 : 0;
      case 'inland': return b === BIOME.grass || b === BIOME.meadow || b === BIOME.alt ? 1 : b === BIOME.forest ? 0.6 : 0;
      case 'meadow': return b === BIOME.meadow ? 1 : b === BIOME.alt ? 0.5 : b === BIOME.grass ? 0.14 : 0;
      case 'waterside': return WD[o] >= 1 && WD[o] <= 3.4 ? 1 : 0;
      case 'high': return h > maxH * 0.42 && b !== BIOME.sand ? 1 : 0;
      default: return b === BIOME.sand ? 0.3 : 1;
    }
  };

  const place = (rule: FloraRule) => {
    const big = isBig(rule.kind);
    const own = new SpatialHash(Math.max(0.6, rule.minDist));
    let placed = 0;
    for (let t = 0; t < rule.count * 45 && placed < rule.count; t++) {
      const x = rng.range(-HALF + 6, HALF - 6), z = rng.range(-HALF + 6, HALF - 6);
      const w = zoneWeight(rule, x, z);
      if (w <= 0 || rng.next() > w) continue;
      if (own.near(x, z, rule.minDist)) continue;
      if (big && bigHash.near(x, z, 2.8)) continue;
      if (!big && rule.kind !== 'grass' && rule.kind !== 'flower' && bigHash.near(x, z, 0.9)) continue;
      const s = rng.range(rule.scale[0], rule.scale[1]);
      let lx = 0, lz = 0;
      if (rule.kind === 'palm') {
        const gx = landM(x + 2, z) - landM(x - 2, z), gz = landM(x, z + 2) - landM(x, z - 2);
        const gl = Math.hypot(gx, gz) || 1;
        const lean = rule.zone === 'beachEdge' ? rng.range(0.12, 0.42) : rng.range(0, 0.16);
        lx = (-gx / gl) * lean;
        lz = (-gz / gl) * lean;
      }
      flora.push({ kind: rule.kind, x, y: triHeight(H, x, z), z, s, r: rng.range(0, Math.PI * 2), v: rng.next(), c: rng.next(), lx, lz });
      own.add(x, z);
      if (big) {
        bigHash.add(x, z);
        if (rule.kind === 'boulder') forNear(x, z, s * 1.5, (o) => { blocked[o] = 1; });
        else { blocked[vidx(x, z)] = 1; treeHash.add(x, z); }
      }
      placed++;
    }
  };
  for (const rule of P.flora) if (isBig(rule.kind)) place(rule);

  // --- Walkable habitat: dry, gentle ground, kept to the largest connected component.
  const raw = new Uint8Array(N * N);
  for (let j = 2; j < GRID - 1; j++) for (let i = 2; i < GRID - 1; i++) {
    const o = j * N + i;
    const wet = W[o] > NO_WATER / 2 && W[o] - H[o] > 0.1;
    if (H[o] >= 0.1 && !wet && slope[o] <= 0.8 && !blocked[o]) raw[o] = 1;
  }
  const label = new Int32Array(N * N);
  let bestLabel = 0, bestSize = 0, nextLabel = 0;
  const queue = new Int32Array(N * N);
  for (let o = 0; o < N * N; o++) {
    if (!raw[o] || label[o]) continue;
    nextLabel++;
    let qh = 0, qt = 0, size = 0;
    queue[qt++] = o;
    label[o] = nextLabel;
    while (qh < qt) {
      const c = queue[qh++];
      size++;
      const nb = [c - 1, c + 1, c - N, c + N];
      for (const q of nb) if (raw[q] && !label[q]) { label[q] = nextLabel; queue[qt++] = q; }
    }
    if (size > bestSize) { bestSize = size; bestLabel = nextLabel; }
  }
  const walk = new Uint8Array(N * N);
  for (let o = 0; o < N * N; o++) if (label[o] === bestLabel && bestLabel) walk[o] = 1;

  // --- Flora pass 2: undergrowth, flowers, rocks, reeds.
  for (const rule of P.flora) if (!isBig(rule.kind)) place(rule);

  // --- Resources.
  const pos = (o: number): [number, number] => [vx(o % N), vx(Math.floor(o / N))];
  const spread = (cands: number[], k: number, minDist: number): number[] => {
    if (!cands.length) return [];
    const out = [cands[rng.int(0, cands.length - 1)]];
    const dist = new Float32Array(cands.length).fill(Infinity);
    while (out.length < k) {
      const [lx, lz] = pos(out[out.length - 1]);
      let bi = -1, bd = -1;
      for (let i = 0; i < cands.length; i++) {
        const [x, z] = pos(cands[i]);
        const d = Math.hypot(x - lx, z - lz);
        if (d < dist[i]) dist[i] = d;
        if (dist[i] > bd) { bd = dist[i]; bi = i; }
      }
      if (bd < minDist) break;
      out.push(cands[bi]);
    }
    return out;
  };

  const isl: Island = {
    presetId, seed, version: GEN_VERSION, attempt,
    height: H, water: W, inland: M, slope, biome, walk, waterDist: WD,
    flora, ponds, streams, waterfall, lagoon, peak,
    prey: [], fish: [], drink: [], shelters: [], vistas: [], anchors: [],
    spawn: { x: 0, z: 0 }, maxH, walkCount: bestSize, valid: false,
  };
  const spot = (o: number): Spot => { const [x, z] = pos(o); return { x, z, label: placeName(isl, x, z) }; };

  const preyC: number[] = [], seaC: number[] = [], drinkC: number[] = [], beachC: number[] = [];
  const seaFace = new Map<number, number>(), drinkFace = new Map<number, number>();
  for (let j = 3; j < GRID - 2; j++) for (let i = 3; i < GRID - 2; i++) {
    const o = j * N + i;
    if (!walk[o]) continue;
    const b = biome[o];
    if ((b === BIOME.grass || b === BIOME.meadow || b === BIOME.forest || b === BIOME.alt) && M[o] > T.beachWidth + 3 && (i + j) % 3 === 0) preyC.push(o);
    if (b === BIOME.sand && M[o] > 2 && M[o] < 9 && H[o] > 0.25) beachC.push(o);
    if (H[o] < 0.6) {
      let face = -1;
      for (let a = -2; a <= 2 && face < 0; a++) for (let c = -2; c <= 2; c++) {
        const q = o + a * N + c;
        if (H[q] < -0.25 && W[q] <= NO_WATER / 2) { face = q; break; }
      }
      if (face >= 0) { seaC.push(o); seaFace.set(o, face); }
    }
    if (WD[o] <= 1.5) {
      let face = -1, bd = 9;
      for (let a = -2; a <= 2; a++) for (let c = -2; c <= 2; c++) {
        const q = o + a * N + c;
        const d = Math.hypot(a, c);
        if (W[q] > NO_WATER / 2 && W[q] - H[q] > 0.03 && d < bd) { bd = d; face = q; }
      }
      if (face >= 0) { drinkC.push(o); drinkFace.set(o, face); }
    }
  }

  isl.prey = spread(preyC, 6, 16).map(spot);
  for (const o of spread(seaC, 7, 14)) {
    const [fx, fz] = pos(seaFace.get(o)!);
    isl.fish.push({ ...spot(o), fx, fz, fresh: false });
  }
  for (const o of spread(drinkC, 30, 5)) {
    const [fx, fz] = pos(drinkFace.get(o)!);
    isl.drink.push({ ...spot(o), fx, fz, fresh: true });
  }
  for (const p of ponds) {
    if (p.r < 4.5) continue;
    let best = -1, bd = 1e9;
    for (const o of drinkC) {
      const [x, z] = pos(o);
      const d = Math.abs(Math.hypot(x - p.x, z - p.z) - (p.r + 0.8));
      if (d < bd) { bd = d; best = o; }
    }
    if (best >= 0 && bd < 3) isl.fish.push({ ...spot(best), fx: p.x, fz: p.z, fresh: true });
  }

  const shelterC: number[] = [];
  for (const f of flora) {
    if (!isBig(f.kind)) continue;
    const grove = f.kind === 'boulder' ? f.s > 0.75 : treeHash.count(f.x, f.z, 7.5) >= 3;
    if (!grove) continue;
    const off = f.kind === 'boulder' ? f.s * 1.6 + 0.8 : 1.5;
    for (let k = 0; k < 6; k++) {
      const a = f.r + (k * Math.PI) / 3;
      const o = vidx(f.x + Math.cos(a) * off, f.z + Math.sin(a) * off);
      if (walk[o]) { shelterC.push(o); break; }
    }
  }
  isl.shelters = spread(shelterC, 12, 9).map(spot);

  // Vistas: the high ground, sunset-facing beaches, pond sides.
  const high: number[] = [];
  for (let o = 0; o < N * N; o++) if (walk[o] && H[o] > maxH * 0.45) high.push(o);
  high.sort((a, b) => H[b] - H[a]);
  const vistaIdx: number[] = [];
  for (const o of high) {
    const [x, z] = pos(o);
    if (vistaIdx.every((q) => { const [qx, qz] = pos(q); return Math.hypot(x - qx, z - qz) > 28; })) vistaIdx.push(o);
    if (vistaIdx.length >= 2) break;
  }
  const west = beachC.filter((o) => (lagoon ? Math.hypot(pos(o)[0] - lagoon.x, pos(o)[1] - lagoon.z) < lagoon.r + 9 : pos(o)[0] < -R * 0.25));
  for (const o of spread(west.length ? west : beachC, 3, 14)) vistaIdx.push(o);
  for (const o of spread(beachC, 2, 40)) vistaIdx.push(o);
  isl.vistas = vistaIdx.map(spot);

  // Spawn: a pleasant open spot — the cove beach when there is one, otherwise near the middle.
  {
    const sx = lagoon ? lagoon.x - Math.cos(lagA) * (lagoon.r + 7) : 0;
    const sz = lagoon ? lagoon.z - Math.sin(lagA) * (lagoon.r + 7) : 0;
    let best = -1, bd = 1e9;
    for (let pass = 0; pass < 2 && best < 0; pass++) {
      for (let o = 0; o < N * N; o++) {
        // First choice is dry, open ground a few steps from any fresh water.
        if (!walk[o] || slope[o] > 0.3 || (pass === 0 && (WD[o] < 5 || !walk[o - 2] || !walk[o + 2] || !walk[o - 2 * N] || !walk[o + 2 * N]))) continue;
        const [x, z] = pos(o);
        const d = Math.hypot(x - sx, z - sz);
        if (d < bd) { bd = d; best = o; }
      }
    }
    if (best >= 0) { const [x, z] = pos(best); isl.spawn = { x, z }; }
  }

  // --- Scenic camera anchors.
  const tryAnchor = (fx: number, fy: number, fz: number, dist: number, lift: number, pref: number, labelText: string) => {
    for (let k = 0; k < 16; k++) {
      const a = pref + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4;
      const px = fx + Math.cos(a) * dist, pz = fz + Math.sin(a) * dist;
      if (Math.abs(px) > HALF + 60 || Math.abs(pz) > HALF + 60) continue;
      const ground = Math.abs(px) < HALF && Math.abs(pz) < HALF ? Math.max(0, triHeight(H, px, pz)) : 0;
      const py = Math.max(ground + 1.3, fy + lift);
      if (treeHash.near(px, pz, 2.6)) continue;
      let clear = true;
      for (let s = 1; s < 14 && clear; s++) {
        const t = s / 14;
        const sx = lerp(px, fx, t), sz = lerp(pz, fz, t), sy = lerp(py, fy, t);
        if (Math.abs(sx) < HALF && Math.abs(sz) < HALF && triHeight(H, sx, sz) > sy - 0.35) clear = false;
      }
      if (!clear) continue;
      isl.anchors.push({ px, py, pz, lx: fx, ly: fy, lz: fz, label: labelText });
      return;
    }
  };
  const cy = Math.max(0, triHeight(H, 0, 0));
  if (lagoon) {
    // Hero view: low on the cove beach, looking out through the mouth toward the sunset.
    const bx = lagoon.x - Math.cos(lagA) * (lagoon.r + 4), bz = lagoon.z - Math.sin(lagA) * (lagoon.r + 4);
    isl.anchors.push({
      px: bx - Math.cos(lagA) * 6, py: Math.max(0, triHeight(H, bx - Math.cos(lagA) * 6, bz - Math.sin(lagA) * 6)) + 1.5,
      pz: bz - Math.sin(lagA) * 6, lx: lagoon.x + Math.cos(lagA) * lagoon.r, ly: 1.2, lz: lagoon.z + Math.sin(lagA) * lagoon.r, label: 'Cove at sunset',
    });
    tryAnchor(lagoon.x, 0.5, lagoon.z, lagoon.r + 26, 9, lagA + 0.7, 'Lagoon');
  }
  tryAnchor(0, cy + 2, 0, R * 1.75, 34, Math.PI * 0.72, 'Island overview');
  tryAnchor(0, cy + 3, 0, R * 1.45, 6, -0.5, 'From the sea');
  if (waterfall) {
    tryAnchor(waterfall.x + waterfall.dx * 4, (waterfall.top + waterfall.bottom) / 2, waterfall.z + waterfall.dz * 4, 15, -1.5, Math.atan2(waterfall.dz, waterfall.dx) + 0.35, 'Waterfall');
  }
  for (const p of ponds) if (!waterfall || Math.hypot(p.x - waterfall.x, p.z - waterfall.z) > 12) {
    tryAnchor(p.x, p.level + 0.4, p.z, p.r + 9, 2.4, rng.range(0, 6.28), 'Pond');
  }
  if (peak) tryAnchor(peak.x, maxH * 0.7, peak.z, 46, 3, Math.atan2(-peak.z, -peak.x) + 0.6, 'The heights');
  for (const v of isl.vistas.slice(0, 4)) {
    const vy = triHeight(H, v.x, v.z);
    tryAnchor(v.x, vy + 0.5, v.z, 9, 1.6, Math.atan2(v.z, v.x) + Math.PI + rng.range(-0.5, 0.5), 'Vista');
  }
  for (const p of isl.prey.slice(0, 3)) {
    tryAnchor(p.x, triHeight(H, p.x, p.z) + 0.5, p.z, 12, 2.2, rng.range(0, 6.28), 'Meadow');
  }

  isl.valid = bestSize >= 2000 && isl.drink.length >= 2 && isl.prey.length >= 3 && isl.fish.length >= 3
    && isl.shelters.length >= 2 && walk[vidx(isl.spawn.x, isl.spawn.z)] === 1;
  return isl;
}
