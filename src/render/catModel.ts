/**
 * Procedural low-poly cat: one flat-shaded skinned mesh (a single draw call per cat) on a 19-bone
 * rig. The shape follows a real cat's build: a round head with a short muzzle on a short neck, a
 * deep chest and tucked waist, slim legs with elbow and hock, a thin tail, almond eyes. Every facet
 * is one flat colour painted from the cat's genome, so each individual is recognisable and kittens
 * visibly take after their parents.
 *
 * The cat is described once, as smooth surfaces, and thinned out to a chosen level of detail, so a
 * distant cat and a close one are the same animal with fewer or more facets.
 */
import * as THREE from 'three';
import { phenotype, type Genome, type Phenotype, type Sex } from '../sim/genetics';
import { softLight } from './soft';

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
export const DETAIL = { near: 0.5, nearSoft: 0.75, far: 0.25 } as const;   // the soft look rounds the nearest cats' outlines a little further

type Part = 'body' | 'throat' | 'head' | 'ear' | 'earIn' | 'leg' | 'paw' | 'tail' | 'muzzle' | 'chin' | 'nose'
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
  if (part === 'eye') return out.copy(cols.eye);
  if (part === 'nose') return out.copy(cols.nose);
  if (part === 'glint' || part === 'whisker') return out.copy(WHITE);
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
      s = Math.max(brow, cheek);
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

/** The fur parts the soft shader paints per pixel, in the order of the `aPart` attribute. */
const FUR: Part[] = ['body', 'throat', 'head', 'ear', 'leg', 'paw', 'tail', 'muzzle', 'chin', 'eye', 'earIn'];   // 9 stands for every eye part

/**
 * coat() again, in GLSL, for the soft look: the same markings painted per pixel from the rest
 * position, so stripes and patches stay sharp on a smooth body at any level of detail.
 */
const COAT_GLSL = /* glsl */ `
uniform vec3 uGround, uMark, uPatch, uPatchMark, uPale, uWhite, uEye, uLid, uEarIn;
uniform vec4 uCoat;    // white extent (2: all white), tabby (0 solid, 1 striped, 2 spotted), point, has patches
uniform vec3 uCoat2;   // seed of the markings, tail length, fur length (1 short-haired, longer for a long-haired cat)
float sm(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float hash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vnoise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  float s = 0.0;
  for (int a = 0; a < 2; a++) for (int b = 0; b < 2; b++) for (int c = 0; c < 2; c++) {
    vec3 o = vec3(float(a), float(b), float(c));
    s += hash3(i + o) * mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y) * mix(1.0 - f.z, f.z, o.z);
  }
  return s;
}
vec3 coat(int part, vec3 p) {
  float x = p.x, y = p.y, z = p.z, ax = abs(x), wl = uCoat.x, seed = uCoat2.x, tail = uCoat2.y;
  int tabby = int(uCoat.y + 0.5);
  bool point = uCoat.z > 0.5, hasPatch = uCoat.w > 0.5;
  bool body = part == 0, throat = part == 1, head = part == 2, ear = part == 3, leg = part == 4, paw = part == 5, tl = part == 6, muzzle = part == 7, chin = part == 8;
  if (wl > 1.5) return uWhite;
  if (wl > 0.0) {
    bool white = false;
    if (paw) white = true;
    else if ((muzzle || chin) && wl > 0.2) white = true;
    else if (leg && y < 0.03 + wl * 0.2) white = true;
    else if (throat && wl > 0.3) white = true;
    else if (body && wl > 0.3 && y < 0.19 + (wl - 0.3) * 0.1 && (z > 0.03 || wl > 0.5)) white = true;
    else if (head && wl > 0.42 && z > 0.262 && (ax < 0.011 + (wl - 0.42) * 0.07 || y < 0.303)) white = true;
    else if (wl > 0.78) {
      bool keep = tl || ear || (head && y > 0.328) || (body && vnoise(vec3(x * 9.0 + seed, y * 9.0, z * 9.0)) > 0.62);
      white = !keep;
    }
    if (white) return uWhite;
  }
  float k = hasPatch ? sm(0.45, 0.55, vnoise(vec3(x * 15.0 + seed, y * 15.0 + 3.3, z * 15.0 - seed))) : 0.0;
  vec3 base = mix(uGround, uPatch, k), mark = mix(uMark, uPatchMark, k);
  if (point) {
    float mask = (ear || tl || paw || muzzle || chin) ? 1.0 : leg ? sm(0.17, 0.08, y) : head ? sm(0.085, 0.042, length(vec3(x, y - 0.306, z - 0.308))) : 0.0;
    return mix(uPale, tabby > 0 ? mark : base, mask);
  }
  if (tabby == 0) return base;
  float s = 0.0;
  if (tabby == 1) {
    float flank = sm(0.15, 0.6, sin(z * 88.0 + sin(y * 34.0 + seed) * 0.9 + seed));
    if (body || throat) {
      s = flank * sm(0.15, 0.2, y);
      s = max(s, sm(0.024, 0.008, ax) * sm(0.262, 0.276, y) * sm(0.19, 0.14, z));
    } else if (leg) {
      float rings = sm(0.2, 0.6, sin(y * 120.0 + seed));
      s = rings + (flank - rings) * sm(0.13, 0.17, y);
    } else if (tl) s = sm(0.05, 0.45, sin(z * 95.0 + seed));
    else if (head) {
      float brow = sm(0.338, 0.35, y) * sm(0.1, 0.5, sin(ax * 190.0 + 0.35));
      float cheek = sm(0.036, 0.046, ax) * sm(0.288, 0.27, z) * sm(0.3, 0.7, sin(y * 300.0 + z * 110.0 + 1.2)) * sm(0.345, 0.335, y);
      s = max(brow, cheek);
    }
  } else {
    s = tl ? sm(0.1, 0.5, sin(z * 95.0 + seed)) : (muzzle || chin) ? 0.0
      : sm(0.6, 0.68, vnoise(vec3(x * 50.0 + seed, y * 50.0, z * 42.0))) * (body ? sm(0.14, 0.18, y) : 1.0);
  }
  if (tl) s = max(s, sm(-0.14 - 0.3 * tail, -0.17 - 0.3 * tail, z));
  float pale = chin ? 0.6 : muzzle ? 0.45 : throat ? 0.4 : body ? 0.36 * sm(0.2, 0.15, y) : paw ? 0.15 : 0.0;
  return mix(mix(base, uWhite, pale), mark, s * (1.0 - pale));
}
// Fur: hairs lie along the body toward the tail, down the legs and up the ears. Two octaves of
// noise stretched along that flow give single hairs and tufts; they fade out once a hair is
// smaller than a pixel. At a marking's edge the hairs of both colours mingle, so stripes and
// patches have a hairy rather than a painted edge, and each hair is a little lighter or darker
// than its neighbours.
// The eye, painted from its position in the eye's frame (x, y in units of the almond's half
// axes; z the side): the iris out to the almond rim, a vertical slit pupil, a catch-light on
// the same side of both eyes, a dark lid band, and the head's fur beyond it. The constants
// match the model's (EA, EB: half axes; the almond is tilted 0.2 rad).
const float EA = 0.0138, EB = 0.0108;
vec3 eyePaint(vec3 e, vec3 headFur) {
  float lx = e.x * EA, ly = e.y * EB, ct = cos(0.2), st = sin(0.2);
  float u0 = (lx * ct + ly * st) / EA, v0 = (-lx * st + ly * ct) / EB;
  float ca = cos(atan(v0, u0));
  float f = length(vec2(u0, v0 / (1.0 - 0.3 * ca * ca)));          // 1 at the iris rim
  float aa = fwidth(f) * 0.7 + 0.01;
  float pr = length(vec2(e.x / 0.3, e.y / 0.86));                   // 1 at the pupil's edge
  float gr = length(vec2((e.x - e.z * 0.275) / 0.196, (e.y - 0.389) / 0.25));   // 1 at the catch-light's edge
  float paa = fwidth(pr) * 0.7 + 0.02;
  vec3 iris = uEye * mix(1.2, 0.72, smoothstep(0.25, 1.0, f));
  vec3 c = mix(iris, vec3(0.004, 0.004, 0.005), 1.0 - smoothstep(1.0 - paa, 1.0 + paa, pr));
  c = mix(c, uWhite, (1.0 - smoothstep(0.85, 1.15, gr)) * 0.9);
  c = mix(c, uLid, smoothstep(1.0 - aa, 1.0 + aa, f));
  return mix(c, headFur, smoothstep(1.1, 1.24, f));
}
vec3 fur(int part, vec3 p, out float strand) {
  bool leg = part == 4 || part == 5, ear = part == 3 || part == 10;
  float len = uCoat2.z;
  vec3 q = (leg || ear) ? vec3(p.x, p.y * 0.045 / len, p.z) : vec3(p.x, p.y, p.z * 0.045 / len);
  float f = 400.0;
  float hairs = vnoise(q * f), tufts = vnoise(q * f * 0.31 + 7.1);
  float px = fwidth(p.x + p.y + p.z) * f;
  float vis = 1.0 - smoothstep(0.5, 2.5, px);
  strand = mix(0.5, hairs * 0.6 + tufts * 0.4, vis);
  if (part == 10) return uEarIn * (0.93 + 0.14 * strand);
  vec3 across = ((leg || ear) ? vec3(0.0, 0.006, 0.0) : vec3(0.0, 0.0, 0.006)) * len;
  vec3 jitter = (vec3(vnoise(p * 140.0), vnoise(p * 140.0 + 3.0), vnoise(p * 140.0 + 9.0)) - 0.5) * 0.006 * len * vis;
  vec3 c = coat(part, p + jitter + across * (strand - 0.5) * 2.0);
  return c * (0.93 + 0.14 * strand);
}
`;

/** Collects the cat's surfaces as shared-vertex shells, thinned to `detail`, then facets them. */
class Shells {
  pos: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  parts: Part[] = [];
  eye: number[] = [];   // per vertex: position in the eye's own frame (0 off the eyes), for the soft look's painted eyes
  idx: number[] = [];
  constructor(private detail: number) {}

  private vert(p: P3, part: Part, s: Skin, eye: P3 = [0, 0, 0]): number {
    this.pos.push(p[0], p[1], p[2]);
    this.si.push(s[0], s[1], 0, 0);
    this.sw.push(s[2], 1 - s[2], 0, 0);
    this.parts.push(part);
    this.eye.push(eye[0], eye[1], eye[2]);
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
    start?: P3 | 'flat' | 'open'; end?: P3 | 'flat' | 'open';
    eye?: (i: number, a: number) => P3;   // the eye frame coordinate of a point (i = -1: the pole)
    minSides?: number;
  }) {
    const v0 = this.parts.length, t0 = this.idx.length;
    const partOf = (i: number, a: number) => (typeof o.part === 'function' ? o.part(i, a) : o.part);
    const R = o.rings > 6 ? Math.max(3, Math.round(o.rings * this.detail)) : o.rings;
    const S = Math.max(o.minSides ?? 5, Math.round(o.sides * this.detail));
    const grid: number[][] = [];
    for (let r = 0; r < R; r++) {
      const i = R === o.rings ? r : Math.round((r * (o.rings - 1)) / (R - 1));
      const ring: number[] = [];
      for (let k = 0; k < S; k++) {
        const a = ((k + 0.5) / S) * Math.PI * 2;
        const p = o.at(i, a);
        ring.push(this.vert(p, partOf(i, a), o.skin(p, i), o.eye?.(i, a)));
      }
      grid.push(ring);
    }
    for (let i = 0; i < R - 1; i++) for (let k = 0; k < S; k++) {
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
      const c = this.vert(p, partOf(i, 0), o.skin(p, i), o.eye?.(-1, 0));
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

  /**
   * The finished geometry. Low-poly: every triangle stands alone with one flat colour, painted at
   * its centre. Soft: the same triangles with normals averaged over each shell, and the coat
   * painted at each vertex so markings blend across the fur; the features of the face (eyes,
   * nose, whiskers) keep one colour per facet so they stay crisp.
   */
  geometry(paint: (part: Part, x: number, y: number, z: number) => THREE.Color, soft = false): THREE.BufferGeometry {
    const n = this.idx.length, P = this.pos, V = P.length / 3;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    let nor: Float32Array | null = null, vcol: Float32Array | null = null;
    if (soft) {
      // Smooth normals: each shell's facet normals summed at its shared vertices.
      const acc = new Float32Array(V * 3);
      for (let t = 0; t < n; t += 3) {
        const a = this.idx[t] * 3, b = this.idx[t + 1] * 3, c = this.idx[t + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const k of [a, b, c]) { acc[k] += nx; acc[k + 1] += ny; acc[k + 2] += nz; }
      }
      for (let k = 0; k < acc.length; k += 3) {
        const l = Math.hypot(acc[k], acc[k + 1], acc[k + 2]) || 1;
        acc[k] /= l; acc[k + 1] /= l; acc[k + 2] /= l;
      }
      nor = new Float32Array(n * 3);
      vcol = new Float32Array(V * 3);
      for (let v = 0; v < V; v++) {
        if (!SOFT_PARTS.has(this.parts[v])) continue;
        const c = paint(this.parts[v], P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        vcol[v * 3] = c.r; vcol[v * 3 + 1] = c.g; vcol[v * 3 + 2] = c.b;
      }
      for (let t = 0; t < n; t++) { const v = this.idx[t] * 3; nor[t * 3] = acc[v]; nor[t * 3 + 1] = acc[v + 1]; nor[t * 3 + 2] = acc[v + 2]; }
    }
    for (let t = 0; t < n; t += 3) {
      const a = this.idx[t], b = this.idx[t + 1], c = this.idx[t + 2];
      const perVertex = vcol && SOFT_PARTS.has(this.parts[a]);
      const colour = perVertex ? null : paint(this.parts[a], (P[a * 3] + P[b * 3] + P[c * 3]) / 3, (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3);
      for (let j = 0; j < 3; j++) {
        const v = this.idx[t + j], o = t + j;
        for (let q = 0; q < 3; q++) pos[o * 3 + q] = P[v * 3 + q];
        if (colour) { col[o * 3] = colour.r; col[o * 3 + 1] = colour.g; col[o * 3 + 2] = colour.b; }
        else for (let q = 0; q < 3; q++) col[o * 3 + q] = vcol![v * 3 + q];
        for (let q = 0; q < 4; q++) { si[o * 4 + q] = this.si[v * 4 + q]; sw[o * 4 + q] = this.sw[v * 4 + q]; }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    if (nor) {
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      // Which fur part a triangle belongs to (9: the eyes; -1: a feature, keeps its vertex colour).
      // Where two parts share one surface (throat on the body, chin and head on the muzzle, the
      // inner ear), a triangle carries both and each corner says which it is, so the shader blends
      // them across the triangle instead of switching at its edge.
      const partA = new Float32Array(n), partB = new Float32Array(n), mix = new Float32Array(n), eye = new Float32Array(n * 3);
      const code = (pt: Part) => (EYE_PARTS.has(pt) ? 9 : FUR.indexOf(pt));
      for (let t = 0; t < n; t += 3) {
        const a = code(this.parts[this.idx[t]]);
        let b = a;
        for (let j = 1; j < 3; j++) { const c = code(this.parts[this.idx[t + j]]); if (c !== a) { b = c; break; } }
        for (let j = 0; j < 3; j++) {
          const v = this.idx[t + j];
          partA[t + j] = a; partB[t + j] = b; mix[t + j] = b !== a && code(this.parts[v]) === b ? 1 : 0;
          eye[(t + j) * 3] = this.eye[v * 3]; eye[(t + j) * 3 + 1] = this.eye[v * 3 + 1]; eye[(t + j) * 3 + 2] = this.eye[v * 3 + 2];
        }
      }
      geo.setAttribute('aPartA', new THREE.BufferAttribute(partA, 1));
      geo.setAttribute('aPartB', new THREE.BufferAttribute(partB, 1));
      geo.setAttribute('aMix', new THREE.BufferAttribute(mix, 1));
      geo.setAttribute('aEye', new THREE.BufferAttribute(eye, 3));
    } else geo.computeVertexNormals();
    return geo;
  }
}

const EYE_PARTS = new Set<Part>(['eye', 'lid', 'pupil', 'glint']);
/** The parts whose colour is painted per vertex in the soft look: the fur. */
const SOFT_PARTS = new Set<Part>(['body', 'throat', 'head', 'ear', 'earIn', 'leg', 'paw', 'tail', 'muzzle', 'chin']);

let polyMaterial: THREE.MeshLambertMaterial | null = null;
/** Per-cat coat parameters for the soft shader. */
export interface CoatParams { ph: Phenotype; genome: Genome; cols: Cols }

/**
 * Low-poly: one flat-shaded material shared by every cat. Soft: a material per cat (they all
 * share one compiled program) carrying that cat's coat as uniforms, painted per pixel.
 */
export function catMaterial(coat?: CoatParams): THREE.MeshLambertMaterial {
  if (!coat) {
    polyMaterial ??= new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    return polyMaterial;
  }
  const { ph, genome, cols } = coat;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaToCoverage: true });
  m.userData.perCat = true;
  m.customProgramCacheKey = () => 'cat-soft';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uGround: { value: cols.ground }, uMark: { value: cols.mark }, uPatch: { value: cols.patch }, uPatchMark: { value: cols.patchMark },
      uPale: { value: cols.pale }, uWhite: { value: WHITE }, uEye: { value: cols.eye }, uLid: { value: PUPIL.clone().lerp(cols.nose, 0.18) },
      uEarIn: { value: ph.allWhite || ph.white > 0.5 ? PINK : cols.earIn },
      uCoat: { value: new THREE.Vector4(ph.allWhite ? 2 : ph.white, ph.tabby, ph.point ? 1 : 0, ph.patch >= 0 ? 1 : 0) },
      uCoat2: { value: new THREE.Vector3(genome.mark * 37.7, genome.tail, ph.long ? 1.6 : 1) },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPartA;\nattribute float aPartB;\nattribute float aMix;\nattribute vec3 aEye;\nvarying vec3 vRest;\nvarying vec3 vEye;\nvarying float vMix;\nflat varying vec2 vParts;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRest = position;\n  vEye = aEye;\n  vMix = aMix;\n  vParts = vec2(aPartA, aPartB);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;\nvarying vec3 vEye;\nvarying float vMix;\nflat varying vec2 vParts;' + COAT_GLSL)
      .replace('#include <color_fragment>', `
  float furRim = 0.0, furStrand = 0.5;
  int partA = int(vParts.x + 0.5), partB = int(vParts.y + 0.5);
  if (vParts.x > 8.5 && vParts.x < 9.5) {
    float hs; vec3 headFur = fur(2, vRest, hs);
    diffuseColor.rgb *= eyePaint(vEye, headFur);
  } else if (vParts.x >= 0.0) {
    vec3 c = fur(partA, vRest, furStrand);
    if (partB != partA) { float sb; c = mix(c, fur(partB, vRest, sb), smoothstep(0.0, 1.0, vMix)); }
    diffuseColor.rgb *= c;
    // Fuzz: toward the silhouette the coat catches light like backlit fur, and the outline itself
    // frays into single hairs (alpha to coverage, so the edge is softened by the multisampling).
    float ndv = abs(dot(normalize(vNormal), normalize(vViewPosition)));
    furRim = pow(1.0 - ndv, 3.0);
    float edge = smoothstep(0.84 - 0.14 * uCoat2.z, 1.0, 1.0 - ndv);
    diffuseColor.a = 1.0 - edge * smoothstep(0.36, 0.6, furStrand + edge * 0.25);
  } else diffuseColor.rgb *= vColor.rgb;`)
      .replace('#include <opaque_fragment>', `
  outgoingLight += outgoingLight * furRim * (0.6 + 1.0 * furStrand);
  #include <opaque_fragment>`);
    softLight(shader);
  };
  return m;
}

/**
 * The cat's mesh at one level of detail, and the rest position of each bone. The bones do not
 * depend on the level of detail, so geometries of the same cat are interchangeable on one rig.
 */
function shape(genome: Genome, sex: Sex, detail: number, soft: boolean): { geometry: THREE.BufferGeometry; pivots: P3[]; coat: CoatParams } {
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
  const fl = ph.long ? 1.16 : 1;      // long hair: a fuller outline everywhere
  const hw = ph.long ? 1.1 : 1;
  const tailL = 0.1 * genome.tail;
  const earH = 0.07 * genome.ear;
  const FX = 0.045, HX = 0.05, FZ = SHOULDER_Z, HZ = HIP_Z;   // leg roots
  // The hind leg comes in below the hip: the knee sits a little inboard of it and the hock and
  // foot further still, so from behind the feet stand under the hips rather than at their width.
  const HXK = HX - 0.009, HXL = HX - 0.0135;

  // Torso: rump, tucked waist, deep ribcage, chest. Slightly pear-shaped in section.
  const body = spline([
    [-0.218, 0.238, 0.016, 0.02], [-0.196, 0.233, 0.046, 0.05], [-0.14, 0.221, 0.06, 0.066], [-0.055, 0.224, 0.054, 0.058],
    [0.03, 0.213, 0.061, 0.072], [0.115, 0.214, 0.059, 0.075], [0.168, 0.227, 0.046, 0.06], [0.198, 0.24, 0.02, 0.028],
  ], 40);
  g.surface({
    rings: body.length, sides: 20,
    part: (i, a) => (body[i][0] > 0.125 && Math.sin(a) < -0.15 ? 'throat' : 'body'),
    at: (i, a) => [Math.cos(a) * body[i][2] * fl * (1 - 0.12 * Math.sin(a)), body[i][1] + Math.sin(a) * body[i][3] * fl, body[i][0]],
    skin: (p) => [B.SPINE, B.HIPS, smooth(-0.09, 0.09, p[2])],
  });

  // Neck: a short thick column from the shoulders up to the back of the skull. Rows are height, z, half-width, half-depth.
  const neck = curve([[0.236, 0.122, 0.05, 0.06], [0.272, 0.178, 0.041, 0.047], [0.316, 0.228, 0.037, 0.039]]);
  const nn = 9;
  g.surface({
    rings: nn, sides: 16, start: 'open', end: 'open',
    part: (_, a) => (Math.sin(a) < -0.25 ? 'throat' : 'body'),
    at: (i, a) => {
      const u = i / (nn - 1), [y, z, rx, ry] = neck(u), q = neck(Math.min(1, u + 0.02)), q0 = neck(Math.max(0, u - 0.02));
      const d = Math.hypot(q[0] - q0[0], q[1] - q0[1]) || 1, ny = (q[1] - q0[1]) / d, nz = -(q[0] - q0[0]) / d;
      return [Math.cos(a) * rx * fl, y + Math.sin(a) * ry * fl * ny, z + Math.sin(a) * ry * fl * nz];
    },
    skin: (_, i) => { const u = i / (nn - 1); return u < 0.5 ? [B.NECK, B.SPINE, smooth(0.05, 0.5, u)] : [B.HEAD, B.NECK, smooth(0.5, 0.95, u)]; },
  });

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
    const cheek = Math.max(0, 1 - ((sa + 0.45) / 0.5) ** 2) * smooth(0.225, 0.262, z) * smooth(0.304, 0.28, z);
    return [Math.cos(a) * rx * (1 + 0.13 * cheek), yc + sa * ry * (sa < 0 ? 0.93 : 1), z];
  };
  const hn = 20;
  g.surface({
    rings: hn, sides: 24, skin: () => head, part: 'head',
    start: [0, SK.y, SK.z - SK.rz], end: [0, SK.y - 0.004, SK.z + SK.rz],
    at: (i, a) => headAt(i / (hn - 1), a),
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
  const snout = spline([[0.28, 0.299, 0.029, 0.024], [0.296, 0.2985, 0.026, 0.0205], [0.306, 0.298, 0.0215, 0.016], [0.3125, 0.2975, 0.0165, 0.0115]], 7);
  g.surface({
    rings: snout.length, sides: 14, skin: () => head, start: 'open', end: [0, 0.2975, 0.3158],
    part: (_, a) => (Math.sin(a) > 0.3 ? 'head' : Math.sin(a) < -0.5 ? 'chin' : 'muzzle'),
    at: (i, a) => [Math.cos(a) * snout[i][2], snout[i][1] + Math.sin(a) * snout[i][3], snout[i][0]],
  });
  if (fine) {
    for (const s of [1, -1]) g.blob([s * 0.011, 0.2925, 0.3062], [0.0132, 0.0106, 0.0102], 6, 10, 'muzzle', head);
    g.blob([0, 0.2818, 0.3005], [0.0108, 0.0078, 0.0102], 5, 8, 'chin', head);
  }
  g.blob([0, 0.3035, 0.3152], [0.0076, 0.0052, 0.0038], fine ? 4 : 2, 8, 'nose', head, (p) => { if (p[1] < 0.3035) p[0] *= 0.5; });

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
    const ea = 0.0138, ebh = 0.0108, tilt = 0.2;
    const dome = (f: number) => 0.001 + 0.0024 * (1 - Math.min(1, f) ** 2);
    const almond = (a: number, f: number, h: number): P3 => {
      const lx = Math.cos(a) * ea * f, ly = Math.sin(a) * ebh * f * (1 - 0.3 * Math.cos(a) ** 2);
      return onFace(lx * Math.cos(tilt) - ly * Math.sin(tilt), lx * Math.sin(tilt) + ly * Math.cos(tilt), h);
    };
    // Iris out to the rim, then a dark lid band that sinks into the face. A band takes its colour from its inner ring.
    const rf = fine ? [0.55, 1, 1, 1.3] : [1, 1, 1.3], rp: Part[] = fine ? ['eye', 'eye', 'lid', 'lid'] : ['eye', 'lid', 'lid'];
    // The soft look paints the eye per pixel from its position in the eye's frame (EYE_GLSL), so
    // the surface only has to be a smooth dome, kept round whatever the level of detail.
    const eyeAt = (i: number, a: number): P3 => {
      if (i < 0) return [0, 0, s];
      const f = rf[i], lx = Math.cos(a) * ea * f, ly = Math.sin(a) * ebh * f * (1 - 0.3 * Math.cos(a) ** 2);
      return [(lx * Math.cos(tilt) - ly * Math.sin(tilt)) / ea, (lx * Math.sin(tilt) + ly * Math.cos(tilt)) / ebh, s];
    };
    g.surface({
      rings: rf.length, sides: 18, skin: () => eb, end: 'open', start: onFace(0, 0, dome(0)),
      part: (i) => rp[i],
      at: (i, a) => almond(a, rf[i], i === rf.length - 1 ? -0.0022 : dome(rf[i])),
      eye: soft ? eyeAt : undefined, minSides: soft ? 14 : undefined,
    });
    if (fine && !soft) {
      g.surface({                                        // slit pupil
        rings: 2, sides: 12, skin: () => eb, end: 'open', part: 'pupil', start: onFace(0, 0, dome(0) + 0.0005),
        at: (i, a) => {
          const f = i ? 1 : 0.55, lx = Math.cos(a) * ea * 0.3 * f, ly = Math.sin(a) * ebh * 0.86 * f * (1 - 0.3 * Math.cos(a) ** 2);
          return onFace(lx, ly, dome(Math.hypot(lx / ea, ly / ebh)) + 0.0005);
        },
      });
      g.surface({                                        // catch-light, on the same side of both eyes
        rings: 2, sides: 8, skin: () => eb, end: 'open', part: 'glint', start: onFace(s * 0.0038, 0.0042, 0.0042),
        at: (i, a) => onFace(s * 0.0038 + Math.cos(a) * 0.0027 * (i ? 1 : 0.6), 0.0042 + Math.sin(a) * 0.0027 * (i ? 1 : 0.6), 0.004),
      });
    }
    if (fine) {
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
  const leg = (s: number, front: boolean) => {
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
    g.surface({
      rings: prof.length, sides: 14, part: 'leg',
      at: (i, a) => [x + s * prof[i][4] + Math.cos(a) * prof[i][1] * fl, prof[i][0], z + prof[i][3] + Math.sin(a) * prof[i][2] * fl],
      // The top of the leg (shoulder blade, haunch) stays with the body while the leg below swings.
      skin: (p) => (p[1] > 0.19 ? [front ? B.SPINE : B.HIPS, up, smooth(0.205, 0.265, p[1])]
        : front ? (p[1] > 0.045 ? [up, lo, smooth(ELBOW_Y - 0.022, ELBOW_Y + 0.025, p[1])] : [lo, toe, smooth(0.014, 0.04, p[1])])
        : p[1] > 0.105 ? [up, kn, smooth(KNEE_Y - 0.02, KNEE_Y + 0.02, p[1])]
        : p[1] > 0.045 ? [kn, lo, smooth(HOCK_Y - 0.017, HOCK_Y + 0.018, p[1])] : [lo, toe, smooth(0.014, 0.04, p[1])]),
    });
    // The paw reaches forward from the foot of the leg, which meets its rear half; a hind paw is a
    // little longer and narrower than a front one.
    g.blob([x + s * (front ? -0.013 : -0.014), 0.0138, z + (front ? 0.008 : 0.013)], front ? [0.0172 * fl, 0.0128, 0.024 * fl] : [0.0168 * fl, 0.0132, 0.027 * fl], fine ? 5 : 2, 10, 'paw', [toe, toe, 1]);
  };
  leg(1, true); leg(-1, true); leg(1, false); leg(-1, false);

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
  return { geometry: g.geometry((part, x, y, z) => coat(ph, genome, cols, part, x, y, z), soft), pivots, coat: { ph, genome, cols } };
}

/** Just the mesh data for a cat at the given level of detail, to swap onto an existing rig. */
export function catGeometry(genome: Genome, sex: Sex, detail: number, soft = false): THREE.BufferGeometry {
  return shape(genome, sex, detail, soft).geometry;
}

export interface CatBuild { mesh: THREE.SkinnedMesh; bones: THREE.Bone[]; coat: CoatParams }

/** A rigged cat at the distant level of detail, in the low-poly or the soft look. */
export function buildCat(genome: Genome, sex: Sex, soft = false): CatBuild {
  const { geometry, pivots, coat } = shape(genome, sex, DETAIL.far, soft);
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < BONE_COUNT; i++) bones.push(new THREE.Bone());
  for (let i = 0; i < BONE_COUNT; i++) {
    const p = PARENT[i];
    bones[i].position.set(pivots[i][0] - (p >= 0 ? pivots[p][0] : 0), pivots[i][1] - (p >= 0 ? pivots[p][1] : 0), pivots[i][2] - (p >= 0 ? pivots[p][2] : 0));
    if (p >= 0) bones[p].add(bones[i]);
  }
  const mesh = new THREE.SkinnedMesh(geometry, catMaterial(soft ? coat : undefined));
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, bones, coat };
}
