/** Indexed skinned shells share smooth normals and inherited coat colours at both distances. */
import * as THREE from 'three';
import { phenotype, type Genome, type Phenotype, type Sex } from '../sim/genetics';

export const B = {
  ROOT: 0, HIPS: 1, SPINE: 2, HEAD: 3, EARL: 4, EARR: 5, EYEL: 6, EYER: 7,
  FLU: 8, FLL: 9, FRU: 10, FRL: 11, BLU: 12, BLL: 13, BRU: 14, BRL: 15, T1: 16, T2: 17, T3: 18, NECK: 19,
  BLK: 20, BRK: 21, BLP: 22, BRP: 23, FLP: 24, FRP: 25,
} as const;
export const BONE_COUNT = 26;
// The neck joint sits at the base of the neck and carries the head, so a turn of the head bends
// along the neck rather than hinging at the back of the skull. A hind leg is thigh (BLU, hip to
// knee), shin (BLK, knee to hock), foot (BLL, hock to the ball of the foot) and toes (BLP), which
// flex at the ball so the paw stays flat on the ground when the foot is laid down to sit. A front
// paw (FLP, FRP) likewise flexes at the wrist, so it lies flat when the forearm is laid along the
// ground, as a cat's does when it rests its head on its forelegs.
const PARENT = [-1, 0, 1, 19, 3, 3, 3, 3, 2, 8, 2, 10, 1, 20, 1, 21, 1, 16, 17, 2, 12, 14, 13, 15, 9, 11];

/**
 * The legs' joints, shared with the animator's IK. Front: the shoulder joint 0.19 up at the front
 * of the chest, the elbow set this far below and behind it, and the paw back under the shoulder.
 * Hind, as on a real cat, a zigzag: from the hip joint 0.19 up the thigh slopes down and forward
 * to the knee (stifle), which shows as a bump just below the belly at the back of the flank; the
 * shin slopes down and back to the hock, well behind; and the long foot runs down and a little
 * forward to the paw under the hip. Thigh, shin and foot are about 0.078, 0.087 and 0.078 long,
 * near a cat's femur : tibia : metatarsus-plus-toes. The hip joint sits at the back of the
 * pelvis, a little ahead of the tail root (HIP_Z; the rump ends at -0.218), so the thigh grows
 * out of the hip and the back of the thigh is the back of the cat.
 */
export const ELBOW_Y = 0.12, ELBOW_BACK = 0.036;
export const KNEE_Y = 0.135, KNEE_FWD = 0.055, HOCK_Y = 0.077, HOCK_BACK = 0.01;
export const SHOULDER_Z = 0.135, HIP_Z = -0.165;

/** Share of the full surface description kept at each level of detail. */
export const DETAIL = { near: 0.9, far: 0.33 } as const;

type Part = 'body' | 'throat' | 'head' | 'ear' | 'earIn' | 'leg' | 'paw' | 'tail' | 'muzzle' | 'chin' | 'nose' | 'mouth'
  | 'eye' | 'lid' | 'pupil' | 'glint' | 'whisker';
type Cols = Record<'ground' | 'mark' | 'patch' | 'patchMark' | 'pale' | 'eye' | 'nose' | 'earIn', THREE.Color>;
type P3 = [number, number, number];
type Skin = [number, number, number]; // bone a, bone b, weight of a

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const norm = (v: P3): P3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Catmull-Rom through rows of numbers as a continuous function of u in 0..1. */
function curve(keys: number[][]): (u: number) => number[] {
  const last = keys.length - 1;
  return (u) => {
    const v = Math.min(1, Math.max(0, u)) * last, k = Math.min(last - 1, Math.floor(v)), t = v - k;
    const p0 = keys[Math.max(0, k - 1)], p1 = keys[k], p2 = keys[k + 1], p3 = keys[Math.min(last, k + 2)];
    return p1.map((_, j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t * t * t));
  };
}
/** The same curve sampled at n + 1 even steps. */
function spline(keys: number[][], n: number): number[][] {
  const f = curve(keys);
  return Array.from({ length: n + 1 }, (_, i) => f(i / n));
}

const hash3 = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Smooth-ish 3D value noise for coat patches and spots. */
function noise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  let s = 0;
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
    s += hash3(xi + a, yi + b, zi + c) * (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (c ? fz : 1 - fz);
  }
  return s;
}

const WHITE = new THREE.Color(0xf6f2ea);
const PINK = new THREE.Color(0xe2a3a0);
const PUPIL = new THREE.Color(0x0d0d10);

/** The colour of one facet, from the cat's genes and where the facet sits on the body. */
function coat(ph: Phenotype, g: Genome, cols: Cols, part: Part, x: number, y: number, z: number): THREE.Color {
  const out = new THREE.Color();
  if (part === 'pupil') return out.copy(PUPIL);
  if (part === 'lid') return out.copy(PUPIL).lerp(cols.nose, 0.18);
  if (part === 'mouth') return out.copy(cols.nose).lerp(cols.pale, 0.4).multiplyScalar(0.78);   // the lip in the crease: lighter than the nose
  if (part === 'eye') return out.copy(cols.eye);
  if (part === 'nose') return out.copy(cols.nose);
  if (part === 'glint') return out.setRGB(3, 3, 3);
  if (part === 'whisker') return out.copy(WHITE).lerp(cols.ground, 0.63);
  if (part === 'earIn') return out.copy(ph.allWhite || ph.white > 0.5 ? PINK : cols.earIn);
  if (ph.allWhite) return out.copy(WHITE);
  const seed = g.mark * 37.7, ax = Math.abs(x), wl = ph.white;

  // White spotting, from mittens and bib up to a mostly-white "van" pattern.
  if (wl > 0) {
    let white = false;
    if (part === 'paw') white = true;
    else if ((part === 'muzzle' || part === 'chin') && wl > 0.2) white = true;
    else if (part === 'leg' && y < 0.03 + wl * 0.2) white = true;
    else if (part === 'throat' && wl > 0.3) white = true;
    else if (part === 'body' && wl > 0.3 && y < 0.19 + (wl - 0.3) * 0.1 && (z > 0.03 || wl > 0.5)) white = true;
    else if (part === 'head' && wl > 0.42 && z > 0.262 && (ax < 0.011 + (wl - 0.42) * 0.07 || y < 0.303)) white = true;
    else if (wl > 0.78) {
      const keep = part === 'tail' || part === 'ear' || (part === 'head' && y > 0.328) || (part === 'body' && noise(x * 9 + seed, y * 9, z * 9) > 0.62);
      white = !keep;
    }
    if (white) return out.copy(WHITE);
  }

  // Ground colour, with tortoiseshell / calico patches of the second colour.
  const k = ph.patch >= 0 ? smooth(0.45, 0.55, noise(x * 15 + seed, y * 15 + 3.3, z * 15 - seed)) : 0;
  out.copy(cols.ground).lerp(cols.patch, k);
  const mark = new THREE.Color().copy(cols.mark).lerp(cols.patchMark, k);

  if (ph.point) {
    const mask = part === 'ear' || part === 'tail' || part === 'paw' || part === 'muzzle' || part === 'chin' ? 1
      : part === 'leg' ? smooth(0.17, 0.08, y)
      : part === 'head' ? smooth(0.085, 0.042, Math.hypot(x, y - 0.306, z - 0.308)) : 0;
    return new THREE.Color().copy(cols.pale).lerp(ph.tabby ? mark : out, mask);
  }
  if (!ph.tabby) return out;

  let s = 0;
  if (ph.tabby === 1) {
    const flank = smooth(0.15, 0.6, Math.sin(z * 88 + Math.sin(y * 34 + seed) * 0.9 + seed));
    if (part === 'body' || part === 'throat') {
      s = flank * smooth(0.15, 0.2, y);
      s = Math.max(s, smooth(0.024, 0.008, ax) * smooth(0.262, 0.276, y) * smooth(0.19, 0.14, z)); // dark line down the spine
    } else if (part === 'leg') {
      // Rings low on the leg; shoulder and thigh carry on the body's stripes so they read as one animal.
      const rings = smooth(0.2, 0.6, Math.sin(y * 120 + seed));
      s = rings + (flank - rings) * smooth(0.13, 0.17, y);
    } else if (part === 'tail') s = smooth(0.05, 0.45, Math.sin(z * 95 + seed));
    else if (part === 'head') {
      const brow = smooth(0.338, 0.35, y) * smooth(0.1, 0.5, Math.sin(ax * 190 + 0.35));          // the forehead "M"
      const cheek = smooth(0.036, 0.046, ax) * smooth(0.288, 0.27, z) * smooth(0.3, 0.7, Math.sin(y * 300 + z * 110 + 1.2)) * smooth(0.345, 0.335, y);
      s = Math.max(brow * 0.68, cheek * 0.45);
    }
  } else {
    s = part === 'tail' ? smooth(0.1, 0.5, Math.sin(z * 95 + seed))
      : part === 'muzzle' || part === 'chin' ? 0
      : smooth(0.6, 0.68, noise(x * 50 + seed, y * 50, z * 42)) * (part === 'body' ? smooth(0.14, 0.18, y) : 1);
  }
  if (part === 'tail') s = Math.max(s, smooth(-0.14 - 0.3 * g.tail, -0.17 - 0.3 * g.tail, z)); // dark tail tip

  // Tabbies are paler underneath: chin, throat, belly and paws.
  const pale = part === 'chin' ? 0.6 : part === 'muzzle' ? 0.45 : part === 'throat' ? 0.4
    : part === 'body' ? 0.36 * smooth(0.2, 0.15, y) : part === 'paw' ? 0.15 : 0;
  return out.lerp(WHITE, pale).lerp(mark, s * (1 - pale));
}

/** Collects the cat's surfaces as shared-vertex shells, thinned to `detail`. */
class Shells {
  pos: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  parts: Part[] = [];
  idx: number[] = [];
  coatBlends: { vertex: number; flank: number; a: number; b: number; u: number; t: number }[] = [];
  constructor(private detail: number) {}

  vert(p: P3, part: Part, s: Skin): number {
    this.pos.push(p[0], p[1], p[2]);
    this.si.push(s[0], s[1], 0, 0);
    this.sw.push(s[2], 1 - s[2], 0, 0);
    this.parts.push(part);
    return this.parts.length - 1;
  }

  /**
   * A closed-around surface described as `rings` rings of `sides` points, optionally sealed with a
   * pole vertex at either end. Only a spread of the rings and sides is kept, according to the level
   * of detail; short stacks (such as the eye's colour bands) keep every ring.
   */
  surface(o: {
    rings: number; sides: number;
    at: (i: number, a: number) => P3;
    part: Part | ((i: number, a: number) => Part);
    skin: (p: P3, i: number) => Skin;
    omitQuad?: (row: number, column: number, rows: number, sides: number) => boolean;
    start?: P3 | 'flat' | 'open'; end?: P3 | 'flat' | 'open';
  }) {
    const v0 = this.parts.length, t0 = this.idx.length;
    const partOf = (i: number, a: number) => (typeof o.part === 'function' ? o.part(i, a) : o.part);
    const R = o.rings > 6 ? Math.max(3, Math.round(o.rings * this.detail)) : o.rings;
    const S = Math.max(5, Math.round(o.sides * this.detail));
    const grid: number[][] = [];
    for (let r = 0; r < R; r++) {
      const i = R === o.rings ? r : Math.round((r * (o.rings - 1)) / (R - 1));
      const ring: number[] = [];
      for (let k = 0; k < S; k++) {
        const a = ((k + 0.5) / S) * Math.PI * 2;
        const p = o.at(i, a);
        ring.push(this.vert(p, partOf(i, a), o.skin(p, i)));
      }
      grid.push(ring);
    }
    for (let i = 0; i < R - 1; i++) for (let k = 0; k < S; k++) {
      if (o.omitQuad?.(i, k, R, S)) continue;
      const a = grid[i][k], b = grid[i][(k + 1) % S], c = grid[i + 1][(k + 1) % S], d = grid[i + 1][k];
      this.idx.push(a, b, c, a, c, d);
    }
    const seal = (ring: number[], i: number, how: P3 | 'flat' | 'open' | undefined, flip: boolean) => {
      if (how === 'open') return;
      let p: P3;
      if (Array.isArray(how)) p = how;
      else {
        p = [0, 0, 0];
        for (const q of ring) { p[0] += this.pos[q * 3] / ring.length; p[1] += this.pos[q * 3 + 1] / ring.length; p[2] += this.pos[q * 3 + 2] / ring.length; }
      }
      const c = this.vert(p, partOf(i, 0), o.skin(p, i));
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k], b = ring[(k + 1) % ring.length];
        if (flip) this.idx.push(c, b, a); else this.idx.push(c, a, b);
      }
    };
    seal(grid[0], 0, o.start, true);
    seal(grid[R - 1], o.rings - 1, o.end, false);

    // Orient outward: compare face normals with the direction away from the shell's centre.
    const n = this.parts.length - v0, P = this.pos;
    let cx = 0, cy = 0, cz = 0;
    for (let q = v0; q < v0 + n; q++) { cx += P[q * 3] / n; cy += P[q * 3 + 1] / n; cz += P[q * 3 + 2] / n; }
    let facing = 0;
    for (let t = t0; t < this.idx.length; t += 3) {
      const a = this.idx[t] * 3, b = this.idx[t + 1] * 3, c = this.idx[t + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      facing += (uy * vz - uz * vy) * ((P[a] + P[b] + P[c]) / 3 - cx) + (uz * vx - ux * vz) * ((P[a + 1] + P[b + 1] + P[c + 1]) / 3 - cy)
        + (ux * vy - uy * vx) * ((P[a + 2] + P[b + 2] + P[c + 2]) / 3 - cz);
    }
    if (facing < 0) for (let t = t0; t < this.idx.length; t += 3) { const s = this.idx[t + 1]; this.idx[t + 1] = this.idx[t + 2]; this.idx[t + 2] = s; }
    return grid;
  }

  /** An ellipsoid with its poles on the Z axis. `warp` can reshape it. */
  blob(c: P3, r: P3, rings: number, sides: number, part: Part, skin: Skin, warp?: (p: P3) => void) {
    const mk = (lat: number, a: number): P3 => {
      const s = Math.sin(lat);
      const p: P3 = [c[0] + Math.cos(a) * r[0] * s, c[1] + Math.sin(a) * r[1] * s, c[2] - Math.cos(lat) * r[2]];
      warp?.(p);
      return p;
    };
    this.surface({
      rings, sides, part, skin: () => skin,
      at: (i, a) => mk((Math.PI * (i + 1)) / (rings + 1), a),
      start: mk(0, 0), end: mk(Math.PI, 0),
    });
  }

  quad(a: P3, b: P3, c: P3, d: P3, part: Part, skin: Skin) {
    const i = [a, b, c, d].map((p) => this.vert(p, part, skin));
    this.idx.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  }


  geometry(paint: (part: Part, x: number, y: number, z: number) => THREE.Color): THREE.BufferGeometry {
    const colors = new Float32Array(this.pos.length);
    this.parts.forEach((part, i) => {
      const k = i * 3;
      const x = this.pos[k], y = this.pos[k + 1], z = this.pos[k + 2];
      const color = paint(part, x, y, z);
      if (part === 'head' && z > 0.28 && y < 0.314) {
        const pad = smooth(0.28, 0.31, z) * smooth(0.314, 0.296, y);
        color.lerp(paint('muzzle', x, y, z), pad);
      }
      color.toArray(colors, k);
    });
    // Carry stripes along the bend instead of re-sampling a high-frequency
    // pattern on increasingly narrow rings around each joint.
    for (const { vertex, flank, a, b, u, t } of this.coatBlends) {
      for (let c = 0; c < 3; c++) {
        const leg = colors[3 * a + c] * (1 - u) + colors[3 * b + c] * u;
        colors[3 * vertex + c] = colors[3 * flank + c] * (1 - t) + leg * t;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.idx);
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    geo.computeVertexNormals();
    return geo;
  }
}

let material: THREE.MeshLambertMaterial | null = null;
export function catMaterial(): THREE.MeshLambertMaterial {
  if (material) return material;
  material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  // Soft grazing light gives the coat a velvet edge without extra shells or passes.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float edge = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
      outgoingLight += (outgoingLight + 0.055) * vec3(0.48, 0.42, 0.38) * edge * edge;
      #include <opaque_fragment>
    `);
  };
  return material;
}

/**
 * The cat's mesh at one level of detail, and the rest position of each bone. The bones do not
 * depend on the level of detail, so geometries of the same cat are interchangeable on one rig.
 */
function shape(genome: Genome, sex: Sex, detail: number): { geometry: THREE.BufferGeometry; pivots: P3[] } {
  const ph = phenotype(genome, sex);
  // Lift the darkest coats a little (in linear light) so black cats keep their facets in shade.
  const c = (h: number) => {
    const col = new THREE.Color(h);
    const lum = col.r * 0.3 + col.g * 0.5 + col.b * 0.2;
    return lum < 0.06 ? col.multiplyScalar(0.8).addScalar(0.03 * (1 - lum / 0.06)) : col;
  };
  const ground = c(ph.ground);
  const cols: Cols = {
    ground, mark: c(ph.mark), patch: c(ph.patch >= 0 ? ph.patch : 0), patchMark: c(ph.patchMark >= 0 ? ph.patchMark : 0),
    pale: c(0xefe6d8).lerp(ground, 0.16), eye: c(ph.eye), nose: c(ph.nose), earIn: c(0xd9a0a0).lerp(ground, 0.3),
  };
  const g = new Shells(detail);
  const fine = detail > 0.4;          // close-up extras: pupils, catch-lights, whiskers, whisker pads
  const fl = ph.long ? 1.31 : 1.14;      // long hair: a fuller outline everywhere
  const hw = ph.long ? 1.1 : 1;
  const tailL = 0.1 * genome.tail;
  const earH = 0.07 * genome.ear;
  const FX = 0.045, HX = 0.05, FZ = SHOULDER_Z, HZ = HIP_Z;   // leg roots
  const HAM = 0.6, FLANK = 0.4;   // how far the upper back and front of a thigh are held to the hips rather than the femur
  // The hind leg comes in below the hip: the knee sits a little inboard of it and the hock and
  // foot further still, so from behind the feet stand under the hips rather than at their width.
  const HXK = HX - 0.009, HXL = HX - 0.0135;

  // Head, built the way a cat's is: a near-round skull about as wide as it is long, with a small
  // muzzle set low on the front that is only a fifth or so of the head's length.
  const head: Skin = [B.HEAD, B.HEAD, 1];
  const SK = { y: 0.321, z: 0.251, rx: 0.06 * hw, ry: 0.049, rz: 0.052 };
  /** One ring of the skull, u = 0 at the back to 1 at the front: z, centre height, half-width, half-height. */
  const skull = (u: number): number[] => {
    const t = 0.14 + (Math.PI - 0.28) * u, st = Math.sin(t);
    return [SK.z - SK.rz * Math.cos(t), SK.y - 0.004 * smooth(0.5, 1, u), SK.rx * st, SK.ry * st];
  };
  const headAt = (u: number, a: number): P3 => {
    const [z, yc, rx, ry] = skull(u), sa = Math.sin(a);
    // The cheeks start at the widest ring of the skull and are fullest under the eyes; starting
    // behind it they stepped out from the neck's last ring.
    const cheek = Math.max(0, 1 - ((sa + 0.45) / 0.5) ** 2) * smooth(0.247, 0.272, z) * smooth(0.3, 0.278, z);
    // The jaw fills out toward the front so the skull's underside meets the bottom of the
    // muzzle shell at its rear ring instead of stepping up above it.
    const jaw = 0.93 + 0.17 * smooth(0.255, 0.283, z);
    const x = Math.cos(a) * rx * (1 + 0.13 * cheek), y = yc + sa * ry * (sa < 0 ? jaw : 1);
    // The bridge of the nose: the front of the skull is pushed forward along the midline between
    // the eyes, so the face is a convex cap from brow to muzzle instead of a flat front between
    // cheek bulges that the eyes sat in like two dishes.
    const bridge = 0.0045 * Math.max(0, 1 - (x / 0.021) ** 2) * smooth(0.345, 0.318, y) * smooth(0.292, 0.306, y) * smooth(0.27, 0.293, z);
    return [x, y, z + bridge];
  };
  // One uninterrupted skin from rump to face. Tilt each ring by giving
  // the nape and bib different depths, leaving space under the jaw.
  // Rows: centre z, centre y, width radius, height radius, backward tilt.
  const trunk = spline([
    [-0.218, 0.238, 0.016, 0.02, 0], [-0.196, 0.233, 0.046, 0.05, 0],
    [-0.14, 0.221, 0.06, 0.066, 0], [-0.055, 0.224, 0.054, 0.058, 0],
    [0.03, 0.213, 0.061, 0.072, 0], [0.105, 0.214, 0.059, 0.075, 0.012],
    [0.137, 0.226, 0.052, 0.063, 0.033], [0.159, 0.253, 0.044, 0.044, 0.037],
    // The neck widens toward the skull over its whole upper half, and its underside deepens a
    // little, so the head grows out of it. Narrowest right behind the skull, it left the back
    // of the cheeks and jaw overhanging like the rim of a bowl on a stem.
    [0.178, 0.2775, 0.039, 0.0335, 0.031], [0.195, 0.296, 0.041, 0.032, 0.026],
    [0.21, 0.309, 0.048, 0.039, 0.018], [0.228, 0.318, SK.rx * 0.91, 0.045, 0.008],
  ], 55);
  const join = trunk.length;
  const faceSteps = 12;
  // Leave four openings in the lower flanks. Boundaries snap to the
  // sampled grid so both levels of detail have a closed, shared seam.
  const sockets = [1, -1].flatMap(side => [true, false].map(front => ({
    side, front, back: 0, fore: 0, inner: 0, outer: 0,
  })));
  const trunkGrid = g.surface({
    omitQuad: (r, k, rows, sides) => {
      if (!r && !k) for (const socket of sockets) {
        const row = (i: number) => Math.round(i * (rows - 1) / (join + faceSteps));
        const col = (a: number) => Math.round(a * sides / (2 * Math.PI) - 0.5);
        const right = socket.side > 0;
        socket.back = row(socket.front ? 22 : 5);
        socket.fore = row(socket.front ? 32 : 14);
        socket.inner = col(right ? -1.22 : Math.PI + 1.22);
        socket.outer = col(right ? 0.25 : Math.PI - 0.25);
      }
      return sockets.some(({ back, fore, outer, inner }) => {
        const column = outer >= 0 && inner < 0 && k > sides * 0.5 ? k - sides : k;
        return r >= back && r < fore && column >= Math.min(inner, outer) && column < Math.max(inner, outer);
      });
    },
    rings: join + faceSteps + 1, sides: 28,
    end: [0, SK.y - 0.004, SK.z + SK.rz],
    part: (i, a) => i >= join - 5 ? 'head'
      : i >= 29 && Math.sin(a) < -0.2 ? 'throat' : 'body',
    at: (i, a) => {
      if (i >= join) return headAt(0.5 + (i - join) / (2 * faceSteps), a);
      const [z, y, rx0, ry0, tilt] = trunk[i];
      // Behind the hips the rings follow the back half of an ellipsoid (centre z -0.14, half-length
      // 0.0806), so the rump closes in a round cap at the tail root rather than a straight cone
      // that read as a dish around the tail.
      const cap = z < -0.14 ? Math.sqrt(Math.max(0, 1 - ((z + 0.14) / 0.0806) ** 2)) : 1;
      const rx = cap < 1 ? 0.06 * cap : rx0, ry = cap < 1 ? 0.066 * cap : ry0;
      const sa = Math.sin(a);
      const fullness = 1 + (fl - 1) * (1 - smooth(30, 49, i));
      const pear = 0.12 * (1 - smooth(28, 42, i));
      return [Math.cos(a) * rx * fullness * (1 - pear * sa), y + sa * ry * fullness, z - tilt * sa];
    },
    skin: (p, i) => {
      if (i <= 25) return [B.SPINE, B.HIPS, smooth(-0.09, 0.09, p[2])];
      if (i <= 39) return [B.NECK, B.SPINE, smooth(26, 39, i)];
      return [B.HEAD, B.NECK, smooth(39, 54, i)];
    },
  });
  /** Depth of the face at (x, y): where the front of the skull surface sits, found by bisection along the skull. */
  const faceZ = (x: number, y: number): number => {
    const inside = (u: number) => {
      const [, yc, rx, ry] = skull(u);
      const p = headAt(u, Math.atan2((y - yc) / (ry * (y < yc ? 0.93 : 1)), x / rx));
      return Math.hypot(x, y - yc) < Math.hypot(p[0], p[1] - yc);
    };
    let lo = 0.5, hi = 1;
    if (!inside(lo)) return skull(lo)[0];
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (inside(m)) lo = m; else hi = m; }
    return skull(lo)[0];
  };

  // Muzzle: a short, broad, blunt shell under the eyes whose top continues the slope of the
  // forehead as the bridge of the nose, then whisker pads, a chin and a small triangular nose.
  // A cat's nose sits only a little ahead of its eyes, and the front of the muzzle is broad and
  // rounded rather than pointed.
  // Up close the muzzle shell ends behind the whisker pads and chin, which form the front; far
  // off it runs to the tip on its own.
  const snout = spline([[0.28, 0.299, 0.029, 0.024], [0.294, 0.2985, 0.0265, 0.021], [0.303, 0.298, 0.023, 0.018], [0.309, 0.2975, 0.018, 0.014]], 7);
  g.surface({
    rings: snout.length, sides: 14, skin: () => head, start: 'open', end: [0, 0.2975, fine ? 0.3118 : 0.3158],
    part: (_, a) => (Math.sin(a) > 0.3 ? 'head' : Math.sin(a) < -0.5 ? 'chin' : 'muzzle'),
    at: (i, a) => [Math.cos(a) * snout[i][2], snout[i][1] + Math.sin(a) * snout[i][3], snout[i][0]],
  });
  if (fine) {
    // The two whisker pads and the chin pad press together as on a real cat: the mouth is the
    // crease where they meet, with the philtrum the valley between the pads, so no line is drawn.
    const padC: P3 = [0.0105, 0.2925, 0.3055], padR: P3 = [0.0128, 0.0104, 0.01];
    const chinC: P3 = [0, 0.2855, 0.304], chinR: P3 = [0.01, 0.0084, 0.0092];   // as tall as it is deep: round from the side
    for (const s of [1, -1]) g.blob([s * padC[0], padC[1], padC[2]], padR, 6, 10, 'muzzle', head);
    g.blob(chinC, chinR, 5, 8, 'chin', head);
    // The lip is a fine light line laid in the crease where each pad meets the chin, found by
    // bisection on the two ellipsoids, and the philtrum the valley between the pads up to the nose.
    const frontOf = (c: P3, r: P3, x: number, y: number) => {
      const q = 1 - ((Math.abs(x) - c[0]) / r[0]) ** 2 - ((y - c[1]) / r[1]) ** 2;
      return q < 0 ? -1 : c[2] + r[2] * Math.sqrt(q);
    };
    const crease = (x: number): P3 => {
      let lo = chinC[1], hi = padC[1];
      for (let i = 0; i < 24; i++) {
        const y = (lo + hi) / 2;
        if (frontOf(padC, padR, x, y) > frontOf(chinC, chinR, x, y)) hi = y; else lo = y;
      }
      return [x, lo, Math.max(frontOf(padC, padR, x, lo), frontOf(chinC, chinR, x, lo)) + 0.0003];
    };
    const w = 0.00045;
    for (const side of [1, -1]) {
      const pts = Array.from({ length: 7 }, (_, i) => crease(side * i * 0.0015));
      for (let i = 0; i < 6; i++) g.quad([pts[i][0], pts[i][1] - w, pts[i][2]], [pts[i + 1][0], pts[i + 1][1] - w, pts[i + 1][2]],
        [pts[i + 1][0], pts[i + 1][1] + w, pts[i + 1][2]], [pts[i][0], pts[i][1] + w, pts[i][2]], 'mouth', head);
    }
    const top = crease(0)[1];
    const valley = (y: number): P3 => [0, y, frontOf(padC, padR, 0, y) + 0.0003];
    for (let i = 0; i < 4; i++) {
      const a = valley(top + (0.2983 - top) * i / 4), b = valley(top + (0.2983 - top) * (i + 1) / 4);
      g.quad([-w, a[1], a[2]], [w, a[1], a[2]], [w, b[1], b[2]], [-w, b[1], b[2]], 'mouth', head);
    }
  }
  g.blob([0, 0.3035, fine ? 0.3118 : 0.3152], [0.0076, 0.0052, 0.0038], fine ? 4 : 2, 8, 'nose', head, (p) => { if (p[1] < 0.3035) p[0] *= 0.5; });

  const eyeC: P3 = [0.0262, 0.3232, 0];
  eyeC[2] = faceZ(eyeC[0], eyeC[1]);
  for (const s of [1, -1]) {
    // Ears: broad triangular cups with a thick rounded back, tilted outward and opening forward
    // and outward, each on its own bone.
    const bone: Skin = [s > 0 ? B.EARL : B.EARR, B.HEAD, 1];
    const O: P3 = [s * 0.034, 0.352, 0.246];
    const U = norm([s * 0.36, 1, -0.1]);
    const W = norm(cross(U, [s * 0.68, 0, 1]));   // the cup opens forward and about 35° outward
    const F = cross(W, U);
    const H = 0.012 + earH * 0.62, en = 9;
    g.surface({
      rings: en, sides: 12, skin: () => bone, start: 'flat',
      end: [O[0] + U[0] * H * 1.02, O[1] + U[1] * H * 1.02, O[2] + U[2] * H * 1.02],
      part: (i, a) => (Math.sin(a) > 0.25 && i > 2 && i < en - 1 ? 'earIn' : 'ear'),
      at: (i, a) => {
        const f = -0.3 + (1.27 * i) / (en - 1), ff = Math.max(0, f);
        const w = 0.0235 * (1 - Math.pow(ff, 1.7)) + 0.0015, sa = Math.sin(a);
        const lw = Math.cos(a) * w, lf = sa > 0 ? -0.0055 * (1 - ff) * sa : sa * (0.023 * (1 - ff) ** 1.6 + 0.003);   // a deep, rounded back at the base
        return [O[0] + U[0] * f * H + W[0] * lw + F[0] * lf, O[1] + U[1] * f * H + W[1] * lw + F[1] * lf, O[2] + U[2] * f * H + W[2] * lw + F[2] * lf];
      },
    });

    // Eyes: almond-shaped and slightly slanted, laid onto the face so they follow its curve.
    const eb: Skin = [s > 0 ? B.EYEL : B.EYER, B.HEAD, 1];
    const d = 0.002;
    const N = norm([-(faceZ(eyeC[0] + d, eyeC[1]) - faceZ(eyeC[0] - d, eyeC[1])) / (2 * d), -(faceZ(eyeC[0], eyeC[1] + d) - faceZ(eyeC[0], eyeC[1] - d)) / (2 * d), 1]);
    const T1 = norm([N[2], 0, -N[0]]), T2 = cross(N, T1);
    const onFace = (lx: number, ly: number, h: number): P3 => {
      const x = eyeC[0] + T1[0] * lx + T2[0] * ly, y = eyeC[1] + T1[1] * lx + T2[1] * ly;
      return [s * (x + N[0] * h), y + N[1] * h, faceZ(x, y) + N[2] * h];
    };
    const ea = 0.0155, ebh = 0.0137, tilt = 0.09;
    const dome = (f: number) => 0.001 + 0.0024 * (1 - Math.min(1, f) ** 2);
    const almond = (a: number, f: number, h: number): P3 => {
      const lx = Math.cos(a) * ea * f, ly = Math.sin(a) * ebh * f * (1 - 0.08 * Math.cos(a) ** 2);
      return onFace(lx * Math.cos(tilt) - ly * Math.sin(tilt), lx * Math.sin(tilt) + ly * Math.cos(tilt), h);
    };
    // Iris out to the rim, then a dark lid band that tucks just under the face, so the eye is a dome on it rather than in a hollow. A band takes its colour from its inner ring.
    const rf = fine ? [0.55, 1, 1, 1.3] : [1, 1, 1.3], rp: Part[] = fine ? ['eye', 'eye', 'lid', 'lid'] : ['eye', 'lid', 'lid'];
    g.surface({
      rings: rf.length, sides: 18, skin: () => eb, end: 'open', start: onFace(0, 0, dome(0)),
      part: (i) => rp[i],
      at: (i, a) => almond(a, rf[i], i === rf.length - 1 ? -0.001 : dome(rf[i])),
    });
    if (fine) {
      g.surface({                                        // dilated pupil
        rings: 2, sides: 22, skin: () => eb, end: 'open', part: 'pupil', start: onFace(0, 0, dome(0) + 0.0005),
        at: (i, a) => {
          const f = i ? 1 : 0.55, lx = Math.cos(a) * ea * 0.74 * f, ly = Math.sin(a) * ebh * 0.86 * f * (1 - 0.08 * Math.cos(a) ** 2);
          return onFace(lx, ly, dome(Math.hypot(lx / ea, ly / ebh)) + 0.0005);
        },
      });
      g.surface({                                        // catch-light, on the same side of both eyes
        rings: 2, sides: 12, skin: () => eb, end: 'open', part: 'glint', start: onFace(s * 0.0038, 0.0042, 0.0042),
        at: (i, a) => onFace(s * 0.0038 + Math.cos(a) * 0.0033 * (i ? 1 : 0.6), 0.0042 + Math.sin(a) * 0.0033 * (i ? 1 : 0.6), 0.004),
      });
      for (let j = 0; j < 4; j++) {                      // whiskers
        const y0 = 0.2905 + j * 0.0028, y1 = 0.2875 + (j - 1.5) * 0.014, w = 0.0008;
        g.quad([s * 0.018, y0 - w, 0.3128], [s * 0.079, y1 - w * 0.3, 0.295], [s * 0.079, y1 + w * 0.3, 0.295], [s * 0.018, y0 + w, 0.3128], 'whisker', head);
      }
    }
  }

  // Legs. Rows are height, half-width, half-depth, fore-aft offset, sideways offset. Front, as on
  // a real cat: the shoulder blade rises flush up the side of the chest to the withers; from the
  // point of the shoulder at the front of the chest the upper arm slopes down and back to an elbow
  // that sits against the chest, its point showing at the back; from there a slimmer forearm runs
  // down and a little forward to a narrow wrist and a small paw under the shoulder. The front leg
  // is therefore jointed at the elbow (ELBOW_Y, ELBOW_BACK: see the pivots). Hind: a broad thigh
  // sloping forward to the knee, a slimmer shin sloping back to the hock, and the long foot; the
  // rows follow that zigzag (KNEE_Y, KNEE_FWD, HOCK_Y, HOCK_BACK).
  for (const { side: s, front, back, fore, inner, outer } of sockets) {
    const up = front ? (s > 0 ? B.FLU : B.FRU) : s > 0 ? B.BLU : B.BRU;
    const lo = up + 1;
    const kn = s > 0 ? B.BLK : B.BRK, toe = front ? (s > 0 ? B.FLP : B.FRP) : s > 0 ? B.BLP : B.BRP;
    const x = s * (front ? FX : HX), z = front ? FZ : HZ;
    const prof = spline(front
      ? [[0.282, 0.006, 0.016, -0.006, -0.02], [0.262, 0.017, 0.036, -0.004, -0.014], [0.232, 0.0225, 0.042, -0.001, -0.01], [0.2, 0.023, 0.037, 0.002, -0.008],
        [0.165, 0.021, 0.031, -0.014, -0.008], [0.138, 0.0185, 0.026, -0.028, -0.009], [0.12, 0.0165, 0.022, -0.036, -0.01], [0.095, 0.0148, 0.0168, -0.027, -0.011],
        [0.06, 0.0138, 0.0142, -0.015, -0.012], [0.03, 0.0134, 0.0136, -0.005, -0.013], [0.013, 0.0144, 0.0152, 0, -0.013]]
      : [[0.278, 0.008, 0.02, -0.004, -0.014], [0.258, 0.019, 0.05, 0, -0.012], [0.215, 0.0245, 0.064, 0.012, -0.007], [0.175, 0.0235, 0.056, 0.03, -0.006],
        [0.145, 0.021, 0.04, 0.046, -0.008], [0.125, 0.0185, 0.028, 0.045, -0.01], [0.1, 0.0165, 0.021, 0.015, -0.012], [0.077, 0.015, 0.0175, -0.01, -0.013],
        [0.045, 0.015, 0.0165, -0.003, -0.014], [0.013, 0.0155, 0.017, -0.001, -0.014]], 24);
    // Follow the socket from the outside toward the chest, around
    // the inside and back. The left leg traverses it in reverse.
    let rim: number[] = [];
    const columns = trunkGrid[0].length;
    const at = (row: number, col: number) => trunkGrid[row][(col + columns) % columns];
    const mid = Math.round((back + fore) / 2);
    for (let r = mid; r < fore; r++) rim.push(at(r, outer));
    for (let k = outer; k !== inner; k -= s) rim.push(at(fore, k));
    for (let r = fore; r > back; r--) rim.push(at(r, inner));
    for (let k = inner; k !== outer; k += s) rim.push(at(back, k));
    for (let r = back; r < mid; r++) rim.push(at(r, outer));
    if (s < 0) rim.reverse();

    // Begin at the upper arm / thigh. The shoulder blade and haunch
    // are now formed by the flank itself.
    // Join below the brisket so the inner arm cannot fold back up
    // through the belly when the spine pitches into a seated pose.
    const lower = prof.slice(front ? 15 : 9);
    const tube = g.surface({
      rings: lower.length, sides: 16, part: 'leg', start: 'open',
      at: (i, a) => [x + s * lower[i][4] + Math.cos(a) * lower[i][1] * fl, lower[i][0], z + lower[i][3] + Math.sin(a) * lower[i][2] * fl],
      skin: (p) => (front ? (p[1] > 0.045 ? [up, lo, smooth(ELBOW_Y - 0.022, ELBOW_Y + 0.025, p[1])] : [lo, toe, smooth(0.014, 0.04, p[1])])
        : p[1] > 0.105 ? [up, kn, smooth(KNEE_Y - 0.02, KNEE_Y + 0.02, p[1])]
        : p[1] > 0.045 ? [kn, lo, smooth(HOCK_Y - 0.017, HOCK_Y + 0.018, p[1])] : [lo, toe, smooth(0.014, 0.04, p[1])]),
    });
    const ring = tube[0];
    if (!front) {
      // The upper thigh hangs from the pelvis as much as from the femur: its back is held partway
      // to the hips, easing off toward the knee, and its front a little less. Carried wholly by
      // the thigh bone, the back swung out behind the rump as a rigid corner when the leg
      // stretched back in a walk or gallop, a triangle of haunch standing clear of the body, and
      // the front rode up over the flank as a flap when the leg was gathered under or tucked.
      for (const row of tube) for (const q of row) {
        const y = g.pos[3 * q + 1], behind = (z + 0.19 - y) - g.pos[3 * q + 2];   // behind the line from hip to knee
        const hold = HAM * smooth(0, 0.04, behind) * smooth(0.11, 0.175, y) + FLANK * smooth(0.02, 0.06, -behind) * smooth(0.125, 0.175, y);
        if (hold <= 0) continue;
        g.sw[4 * q] *= 1 - hold; g.sw[4 * q + 1] *= 1 - hold;
        g.si[4 * q + 2] = B.HIPS; g.sw[4 * q + 2] = hold;
      }
    }
    // Triangulate the annulus in angular order, reusing both loops.
    const offset = s > 0 ? 0 : Math.floor(ring.length / 2);
    const foot = (j: number) => ring[(j + offset) % ring.length];
    // Round the outside of each muscle and distribute the swing over
    // several rows. Sample the same coat field as the surrounding flank.
    const boundary = rim;
    for (const t of (fine ? [0.28, 0.55, 0.8] : [0.5])) {
      const next = boundary.map((v, i) => {
        const u = i * ring.length / rim.length;
        const j = Math.floor(u);
        const blend = (axis: number) => {
          const a = g.pos[3 * foot(j) + axis], b = g.pos[3 * foot(j + 1) + axis];
          return g.pos[3 * v + axis] * (1 - t) + (a + (b - a) * (u - j)) * t;
        };
        const fullness = Math.max(0, Math.cos(2 * Math.PI * i / rim.length));
        const bulge = (front ? 0.006 : 0.012) * fullness * Math.sin(Math.PI * t);
        // Toward the leg the skin turns from the body to the upper leg, as far as the leg's own
        // top ring follows it there (the back of a thigh is held partway to the hips).
        const limb = (q: number) => g.si[4 * q] === up ? g.sw[4 * q] : 0;
        const reach = limb(foot(j)) + (limb(foot(j + 1)) - limb(foot(j))) * (u - j);
        const vertex = g.vert([blend(0) + s * bulge, blend(1), blend(2)], 'leg',
          [up, front ? B.SPINE : B.HIPS, t * (front ? 1 : reach)]);
        if (front) {
          // Match the forearm rotation at the elbow rather than jumping
          // from an upper-arm-only influence to a flexed forearm.
          const elbow = smooth(ELBOW_Y - 0.022, ELBOW_Y + 0.025, lower[0][0]);
          g.si[4 * vertex + 2] = lo;
          g.sw[4 * vertex] = t * elbow;
          g.sw[4 * vertex + 2] = t * (1 - elbow);
        }
        g.coatBlends.push({ vertex, flank: v, a: foot(j), b: foot(j + 1), u: u - j, t });
        return vertex;
      });
      for (let i = 0; i < rim.length; i++) {
        const j = (i + 1) % rim.length;
        g.idx.push(rim[i], rim[j], next[j], rim[i], next[j], next[i]);
      }
      rim = next;
    }
    for (let i = 0, j = 0; i < rim.length || j < ring.length;) {
      const a = rim[i % rim.length], b = foot(j);
      if ((i + 1) * ring.length <= (j + 1) * rim.length) {
        g.idx.push(a, rim[++i % rim.length], b);
      } else {
        g.idx.push(a, foot(++j), b);
      }
    }
    // The paw reaches forward from the foot of the leg, which meets its rear half; a hind paw is a
    // little longer and narrower than a front one.
    g.blob([x + s * (front ? -0.013 : -0.014), 0.0138, z + (front ? 0.008 : 0.013)], front ? [0.0172 * fl, 0.0128, 0.024 * fl] : [0.0168 * fl, 0.0132, 0.027 * fl], fine ? 5 : 2, 10, 'paw', [toe, toe, 1]);
  }

  // Tail: slim and evenly tapered with a rounded tip; long-haired cats carry a plume.
  const tr = (ph.long ? 1.9 : 1) * 0.0148;
  const tn = 26;
  g.surface({
    rings: tn, sides: 10, part: 'tail',
    end: [0, 0.245, -0.195 - 3.02 * tailL],
    at: (i, a) => {
      const s = (i / (tn - 1)) * 2.96;
      const tipRound = s > 2.6 ? Math.sqrt(Math.max(0.02, 1 - ((s - 2.6) / 0.4) ** 2)) : 1;
      const r = tr * (1 - 0.11 * s) * (ph.long ? 1 + 0.35 * Math.sin((Math.PI * s) / 3) : 1) * tipRound;
      return [Math.cos(a) * r, 0.245 + Math.sin(a) * r, -0.195 - s * tailL];
    },
    skin: (p) => {
      const s = (-0.2 - p[2]) / tailL;
      const j = Math.min(1, Math.max(0, Math.floor(s - 0.5)));
      return [B.T1 + j + 1, B.T1 + j, smooth(0, 1, s - 0.5 - j)];
    },
  });

  const pivots: P3[] = [
    [0, 0, 0], [0, 0.215, -0.13], [0, 0.215, 0], [0, 0.275, 0.19],
    [0.036, 0.356, 0.246], [-0.036, 0.356, 0.246], [eyeC[0], eyeC[1], eyeC[2]], [-eyeC[0], eyeC[1], eyeC[2]],
    [FX, 0.19, FZ], [FX, ELBOW_Y, FZ - ELBOW_BACK], [-FX, 0.19, FZ], [-FX, ELBOW_Y, FZ - ELBOW_BACK],
    [HX, 0.19, HZ], [HXL, HOCK_Y, HZ - HOCK_BACK], [-HX, 0.19, HZ], [-HXL, HOCK_Y, HZ - HOCK_BACK],
    [0, 0.245, -0.2], [0, 0.245, -0.2 - tailL], [0, 0.245, -0.2 - tailL * 2],
    [0, 0.245, 0.13],
    [HXK, KNEE_Y, HZ + KNEE_FWD], [-HXK, KNEE_Y, HZ + KNEE_FWD],
    [HXL, 0.014, HZ], [-HXL, 0.014, HZ],
    [FX, 0.014, FZ], [-FX, 0.014, FZ],
  ];
  return { geometry: g.geometry((part, x, y, z) => coat(ph, genome, cols, part, x, y, z)), pivots };
}

/** Just the mesh data for a cat at the given level of detail, to swap onto an existing rig. */
export function catGeometry(genome: Genome, sex: Sex, detail: number): THREE.BufferGeometry {
  return shape(genome, sex, detail).geometry;
}

export interface CatBuild { mesh: THREE.SkinnedMesh; bones: THREE.Bone[] }

/** A rigged cat at the distant level of detail. */
export function buildCat(genome: Genome, sex: Sex): CatBuild {
  const { geometry, pivots } = shape(genome, sex, DETAIL.far);
  return rigCat(geometry, pivots, catMaterial());
}

/** Hang a cat mesh on a fresh skeleton whose joints rest at `pivots` (shared with the low-poly cat). */
export function rigCat(geometry: THREE.BufferGeometry, pivots: number[][], material: THREE.Material): CatBuild {
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < BONE_COUNT; i++) bones.push(new THREE.Bone());
  for (let i = 0; i < BONE_COUNT; i++) {
    const p = PARENT[i];
    bones[i].position.set(pivots[i][0] - (p >= 0 ? pivots[p][0] : 0), pivots[i][1] - (p >= 0 ? pivots[p][1] : 0), pivots[i][2] - (p >= 0 ? pivots[p][2] : 0));
    if (p >= 0) bones[p].add(bones[i]);
  }
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, bones };
}
