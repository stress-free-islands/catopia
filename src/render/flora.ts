/** Procedural plants and rocks, faceted or soft. Each kind has a few variants; all are drawn instanced. */
import * as THREE from 'three';
import type { FloraKind, Palette, PresetId } from '../sim/presets';
import { Rng, hashString } from '../sim/rng';
import { Geo } from './geo';

export const VARIANTS: Record<FloraKind, number> = {
  palm: 3, broadleaf: 3, sakura: 3, pine: 3, bush: 3, fern: 2, grass: 3, flower: 3, rock: 3, boulder: 3, reed: 2,
};
export const CASTS_SHADOW: Record<FloraKind, boolean> = {
  palm: true, broadleaf: true, sakura: true, pine: true, bush: true, fern: false, grass: false, flower: false, rock: true, boulder: true, reed: false,
};

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const C = (h: number) => new THREE.Color(h);
const UP = V(0, 1, 0);

/** An arching leaf blade made of a few V-folded segments (palm fronds, ferns). */
function frond(g: Geo, base: THREE.Vector3, ang: number, len: number, lift: number, droop: number, width: number, segs: number,
  colA: THREE.Color, colB: THREE.Color, swayBase: number, swayTip: number) {
  const dir = V(Math.cos(ang), 0, Math.sin(ang));
  const side = V(-dir.z, 0, dir.x);
  const spine = (s: number) => base.clone().addScaledVector(dir, len * s).addScaledVector(UP, len * (lift * s - droop * s * s));
  const w = (s: number) => width * (Math.pow(Math.sin(Math.PI * Math.min(1, s * 0.96 + 0.04)), 0.8) * (1 - 0.3 * s) + 0.06);
  for (let i = 0; i < segs; i++) {
    const s0 = i / segs, s1 = (i + 1) / segs;
    const c0 = spine(s0), c1 = spine(s1);
    const w0 = w(s0), w1 = w(s1);
    const l0 = c0.clone().addScaledVector(side, w0).addScaledVector(UP, -w0 * 0.4), l1 = c1.clone().addScaledVector(side, w1).addScaledVector(UP, -w1 * 0.4);
    const r0 = c0.clone().addScaledVector(side, -w0).addScaledVector(UP, -w0 * 0.4), r1 = c1.clone().addScaledVector(side, -w1).addScaledVector(UP, -w1 * 0.4);
    const col = colA.clone().lerp(colB, s0);
    const sw0 = swayBase + (swayTip - swayBase) * s0, sw1 = swayBase + (swayTip - swayBase) * s1;
    g.quad(c0, c1, l1, l0, col, [sw0, sw1, sw1, sw0], 1);
    g.quad(c0, r0, r1, c1, col, [sw0, sw0, sw1, sw1], 1);
  }
}

export function buildFlora(kind: FloraKind, v: number, P: Palette, presetId: PresetId, soft = false): THREE.BufferGeometry {
  const rng = new Rng(hashString(`${kind}|${v}`));
  const g = new Geo(soft);
  const trunk = C(P.trunk), cA = C(P.canopyA), cB = C(P.canopyB);

  switch (kind) {
    case 'palm': {
      const h = 7.2 + v * 0.7, bend = [0.5, 1.6, 2.9][v];
      const pts: THREE.Vector3[] = [], radii: number[] = [];
      for (let i = 0; i <= 7; i++) {
        const t = i / 7;
        pts.push(V(bend * t * t, h * t, 0));
        radii.push(i === 0 ? 0.36 : 0.26 - t * 0.11);
      }
      const dark = trunk.clone().multiplyScalar(0.78);
      g.tube(pts, radii, 6, (t) => (Math.round(t * 7) % 2 ? trunk : dark), (p) => Math.pow(p.y / h, 2) * 0.22);
      const top = V(bend, h, 0);
      const tip = cA.clone().lerp(C(0xc9d46a), 0.35);
      for (let k = 0; k < 11; k++) {
        const a = (k / 11) * Math.PI * 2 + rng.range(-0.2, 0.2);
        const inner = k % 3 === 0;
        frond(g, top, a, rng.range(3.0, 3.9) * (inner ? 0.75 : 1), inner ? 0.9 : 0.45, inner ? 0.75 : 0.98, 0.5, 5, cB, inner ? tip : cA, 0.22, 0.75);
      }
      for (let k = 0; k < 3; k++) {
        const a = k * 2.1 + 0.4;
        g.blob(V(bend + Math.cos(a) * 0.24, h - 0.28, Math.sin(a) * 0.24), V(0.17, 0.19, 0.17), 0, k + 1, 0.08, () => C(0x6b4a2c), () => 0.2);
      }
      return g.build();
    }
    case 'broadleaf': {
      const h = 2.5 + v * 0.5;
      g.tube([V(0, 0, 0), V(0.12, h * 0.5, 0.05), V(0, h, 0)], [0.34, 0.24, 0.2], 6, () => trunk, (p) => (p.y / h) * 0.04);
      const n = 5 + v;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + rng.range(-0.4, 0.4);
        const d = k === 0 ? 0 : rng.range(0.8, 1.5);
        const cy = h + (k === 0 ? 1.9 : rng.range(0.5, 1.5));
        const base = cA.clone().lerp(cB, rng.next());
        g.blob(V(Math.cos(a) * d, cy, Math.sin(a) * d), V(rng.range(1.4, 2.0), rng.range(1.1, 1.5), rng.range(1.4, 2.0)), 1, k + v * 10, 0.17,
          (_c, nrm) => base.clone().multiplyScalar(0.86 + Math.max(0, nrm.y) * 0.24), (p) => 0.1 + Math.max(0, p.y - h) * 0.07, 1);
      }
      return g.build();
    }
    case 'sakura': {
      // A cherry in full bloom. The crown is many small clusters of blossom strung along and
      // around each bough rather than a few big lumps, so its outline is broken and soft; deeper
      // pink underneath, paler on top, white at the tips, with loose petals floating at the edges.
      g.tube([V(0, 0, 0), V(0.16, 0.9, 0.04), V(0.08, 1.7, 0.1)], [0.26, 0.19, 0.16], 6, () => trunk);
      const n = 3 + (v % 2);
      const white = C(0xfff3f6), deep = cA.clone().lerp(C(0xe88db2), 0.45);
      const bloom = (cen: THREE.Vector3, nrm: THREE.Vector3) => {
        const t = Math.abs(Math.sin(cen.x * 9.1 + cen.y * 5.3 + cen.z * 7.7));
        const up = nrm.y * 0.5 + 0.5;
        const c = t > 0.88 ? white.clone() : deep.clone().lerp(cB, up * 0.7 + t * 0.3);
        return c.multiplyScalar(0.9 + up * 0.14);
      };
      const sway = (p: THREE.Vector3) => 0.1 + Math.max(0, p.y - 2) * 0.07;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + rng.range(-0.3, 0.3) + v;
        const end = V(Math.cos(a) * rng.range(1.3, 1.9), rng.range(2.8, 3.5), Math.sin(a) * rng.range(1.3, 1.9));
        const mid = V(end.x * 0.45, 1.7 + (end.y - 1.7) * 0.6, end.z * 0.45);
        g.tube([V(0.08, 1.6, 0.1), mid, end], [0.13, 0.09, 0.05], 5, () => trunk, (p) => Math.max(0, p.y - 1.6) * 0.03);
        // Clusters: the fullest at the bough's tip, the rest strung back along it and lifted, each a little off the line.
        for (let b = 0; b < 5; b++) {
          const c = mid.clone().lerp(end, 1 - b * 0.17).add(V(rng.range(-0.5, 0.5), rng.range(0.15, 0.7), rng.range(-0.5, 0.5)));
          const r = b === 0 ? rng.range(0.85, 1.05) : rng.range(0.55, 0.8);
          g.blob(c, V(r * rng.range(1.0, 1.25), r * rng.range(0.7, 0.9), r * rng.range(1.0, 1.25)), 1, k * 11 + b + v * 5, 0.26, bloom, sway, 1);
        }
        // Loose petals at the edge of the blossom.
        for (let f = 0; f < 6; f++) {
          const c = end.clone().add(V(rng.range(-1.3, 1.3), rng.range(-0.6, 0.9), rng.range(-1.3, 1.3)));
          const s = 0.035, ax = rng.range(0, 6.28);
          const dx = V(Math.cos(ax) * s, rng.range(-0.03, 0.03), Math.sin(ax) * s), dz = V(-Math.sin(ax) * s, 0.02, Math.cos(ax) * s);
          g.quad(c.clone().sub(dx).sub(dz), c.clone().add(dx).sub(dz), c.clone().add(dx).add(dz), c.clone().sub(dx).add(dz), f % 3 ? cB : white, [0.3, 0.3, 0.3, 0.3], 1, 0.05);
        }
      }
      // The heart of the crown, filling in between the boughs.
      g.blob(V(0.05, 3.2, 0.08), V(1.1, 0.8, 1.1), 1, 99 + v, 0.22, bloom, sway, 1);
      return g.build();
    }
    case 'pine': {
      const h = 8 + v * 1.6, slim = v === 2 ? 0.78 : 1;
      g.tube([V(0, 0, 0), V(0, 2.2, 0)], [0.26, 0.2], 6, () => trunk);
      const tiers = 5;
      for (let k = 0; k < tiers; k++) {
        const y0 = 1.2 + (k * (h - 3.1)) / tiers;
        const r = 2.15 * (1 - k / (tiers + 0.7)) * slim;
        const ch = 2.7 - k * 0.12;
        const cone = new THREE.ConeGeometry(r, ch, 7, 1);
        const m = new THREE.Matrix4().makeRotationY(rng.range(0, 6.28)).setPosition(rng.range(-0.08, 0.08), y0 + ch / 2, rng.range(-0.08, 0.08));
        const base = cA.clone().lerp(cB, rng.next() * 0.8);
        g.add(cone, m, (_c, nrm) => base.clone().multiplyScalar(nrm.y < -0.5 ? 0.6 : 0.88 + Math.max(0, nrm.y) * 0.3), (p) => (p.y / h) * 0.1, 1);
        cone.dispose();
      }
      return g.build();
    }
    case 'bush': {
      const a = C(P.bushA), b = C(P.bushB);
      const n = 2 + v;
      for (let k = 0; k < n; k++) {
        const ang = (k / n) * Math.PI * 2 + v;
        const d = k === 0 ? 0 : rng.range(0.3, 0.55);
        const rad = rng.range(0.45, 0.68);
        g.blob(V(Math.cos(ang) * d, rad * 0.75, Math.sin(ang) * d), V(rad, rad * 0.85, rad), 0, k + v * 5, 0.2,
          (cen, nrm) => (v === 2 && nrm.y > 0.25 && Math.sin(cen.x * 31 + cen.z * 17) > -0.2 ? b : a).clone().multiplyScalar(0.85 + Math.max(0, nrm.y) * 0.25),
          (p) => p.y * 0.05, 1);
      }
      return g.build();
    }
    case 'fern': {
      const a = C(P.fern), b = a.clone().lerp(C(0xd6e27a), 0.3);
      const n = 6 + v;
      for (let k = 0; k < n; k++) {
        frond(g, V(0, 0.03, 0), (k / n) * Math.PI * 2 + rng.range(-0.2, 0.2), rng.range(0.6, 0.9), 1.0, 0.85, 0.16, 3, a, b, 0.01, 0.1);
      }
      return g.build(true);
    }
    case 'grass': {
      const base = C(P.blade), dark = base.clone().multiplyScalar(0.72);
      const n = 6 + v * 2;
      for (let k = 0; k < n; k++) {
        const a = rng.range(0, 6.28), d = rng.range(0, 0.14 + v * 0.03);
        const bx = Math.cos(a) * d, bz = Math.sin(a) * d;
        const hgt = rng.range(0.28, 0.5) + v * 0.07;
        const lean = rng.range(0.05, 0.2);
        const px = -Math.sin(a) * 0.035, pz = Math.cos(a) * 0.035;
        g.tri(V(bx - px, 0, bz - pz), V(bx + px, 0, bz + pz), V(bx + Math.cos(a) * lean, hgt, bz + Math.sin(a) * lean),
          dark.clone().lerp(base, rng.next()), [0, 0, 0.14], 1, 0.16);
      }
      return g.build(true);
    }
    case 'flower': {
      const stem = C(P.blade).multiplyScalar(0.75), white = C(0xffffff), centre = C(0xffd34d);
      const h = 0.3 + v * 0.05;
      g.tri(V(-0.012, 0, 0), V(0.012, 0, 0), V(0, h, 0), stem, [0, 0, 0.09]);
      g.tri(V(0, 0.02, 0), V(0.09, 0.1, 0.03), V(0.02, 0.12, -0.02), stem, [0, 0.02, 0.02]);
      if (v === 2) {
        // A spire of small blooms, like a lupin.
        for (let k = 0; k < 7; k++) {
          const y = h * 0.45 + k * 0.045, a = k * 2.4, r = 0.075 - k * 0.007;
          g.tri(V(0, y, 0), V(Math.cos(a) * r, y + 0.03, Math.sin(a) * r), V(Math.cos(a + 1.5) * r, y + 0.03, Math.sin(a + 1.5) * r), white, [0.06, 0.07, 0.07], 1, 0.2);
        }
      } else {
        const petals = v === 0 ? 5 : 6, r = 0.11 + v * 0.03;
        const c = V(0, h, 0);
        for (let k = 0; k < petals; k++) {
          const a = (k / petals) * Math.PI * 2;
          g.tri(c, V(Math.cos(a - 0.42) * r, h + 0.045, Math.sin(a - 0.42) * r), V(Math.cos(a + 0.42) * r, h + 0.045, Math.sin(a + 0.42) * r), white, [0.09, 0.09, 0.09], 1, 0.14);
        }
        g.tri(V(0.03, h + 0.03, 0), V(-0.015, h + 0.03, 0.026), V(-0.015, h + 0.03, -0.026), centre, [0.09, 0.09, 0.09]);
      }
      return g.build(true);
    }
    case 'reed': {
      const a = C(P.reed), dark = a.clone().multiplyScalar(0.75), brown = C(0x6a4a30);
      for (let k = 0; k < 6 + v * 2; k++) {
        const ang = rng.range(0, 6.28), d = rng.range(0, 0.16);
        const bx = Math.cos(ang) * d, bz = Math.sin(ang) * d;
        const hgt = rng.range(0.8, 1.35), lean = rng.range(0.03, 0.22);
        const tx = bx + Math.cos(ang) * lean, tz = bz + Math.sin(ang) * lean;
        g.tri(V(bx - 0.025, 0, bz), V(bx + 0.025, 0, bz), V(tx, hgt, tz), dark.clone().lerp(a, rng.next()), [0, 0, 0.2], 1);
        if (k < 2) g.tri(V(tx - 0.03, hgt - 0.02, tz), V(tx + 0.03, hgt - 0.02, tz), V(tx, hgt + 0.2, tz), brown, [0.19, 0.19, 0.22]);
      }
      return g.build(true);
    }
    case 'rock': {
      const a = C(P.rock), b = C(P.rockDark);
      g.blob(V(0, 0.16, 0), V(0.55, 0.36 + v * 0.06, 0.45), 0, v + 3, 0.24, (_c, n) => b.clone().lerp(a, Math.max(0, n.y) * 0.9 + 0.1));
      if (v === 1) g.blob(V(0.42, 0.1, 0.2), V(0.3, 0.22, 0.28), 0, 9, 0.24, (_c, n) => b.clone().lerp(a, Math.max(0, n.y)));
      return g.build();
    }
    case 'boulder': {
      const a = C(P.rock), b = C(P.rockDark);
      const mossy = presetId === 'northern' || presetId === 'sakura';
      const moss = C(P.forest).lerp(C(P.alt), presetId === 'northern' ? 0.45 : 0);
      g.blob(V(0, 0.5, 0), V(1.3, 0.95 + v * 0.18, 1.12), 1, v + 21, 0.2,
        (cen, n) => (mossy && n.y > 0.5 && Math.sin(cen.x * 5 + cen.z * 4) > -0.5 ? moss : b.clone().lerp(a, Math.max(0, n.y) * 0.85 + 0.1)));
      if (v !== 0) g.blob(V(1.05, 0.25, 0.5), V(0.62, 0.48, 0.55), 0, v + 40, 0.22, (_c, n) => b.clone().lerp(a, Math.max(0, n.y)));
      return g.build();
    }
  }
}
