/**
 * Small builder for vertex-coloured geometry with per-vertex wind sway: flat facets of one colour
 * each for the low-poly look, or welded and smoothly shaded for the soft one.
 */
import * as THREE from 'three';

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export class Geo {
  private p: number[] = [];
  private c: number[] = [];
  private s: number[] = [];
  private t: number[] = [];
  private faces = 0;
  /** `soft`: round the blobs a step further and weld the result, instead of leaving flat facets. */
  constructor(private soft = false) {}

  /** One triangle. `sway` is how far (metres at full wind) each corner moves; `tint` 1 = takes the instance colour. */
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color, sway: [number, number, number] = [0, 0, 0], tint = 0, jitter = 0.1) {
    const j = 1 - jitter / 2 + hash1(this.faces++) * jitter;
    this.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < 3; k++) { this.c.push(col.r * j, col.g * j, col.b * j); this.t.push(tint); }
    this.s.push(sway[0], sway[1], sway[2]);
  }

  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, col: THREE.Color, sway: [number, number, number, number] = [0, 0, 0, 0], tint = 0, jitter = 0.1) {
    this.tri(a, b, c, col, [sway[0], sway[1], sway[2]], tint, jitter);
    this.tri(a, c, d, col, [sway[0], sway[2], sway[3]], tint, jitter);
  }

  /** Append any three.js geometry, transformed, with one colour per face. */
  add(
    src: THREE.BufferGeometry, m: THREE.Matrix4,
    colour: (centroid: THREE.Vector3, normal: THREE.Vector3) => THREE.Color,
    sway: (v: THREE.Vector3) => number = () => 0, tint = 0, jitter = 0.12,
  ) {
    const g = src.index ? src.toNonIndexed() : src;
    const pos = g.getAttribute('position');
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const cen = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, i + k).applyMatrix4(m);
      cen.copy(v[0]).add(v[1]).add(v[2]).multiplyScalar(1 / 3);
      n.copy(v[1]).sub(v[0]).cross(e.copy(v[2]).sub(v[0])).normalize();
      this.tri(v[0], v[1], v[2], colour(cen, n), [sway(v[0]), sway(v[1]), sway(v[2])], tint, jitter);
    }
    if (g !== src) g.dispose();
  }

  /** A tube of flat facets along a polyline (trunks, branches). */
  tube(points: THREE.Vector3[], radii: number[], sides: number, colour: (t: number) => THREE.Color, sway: (v: THREE.Vector3) => number = () => 0) {
    const rings: THREE.Vector3[][] = [];
    for (let i = 0; i < points.length; i++) {
      const ring: THREE.Vector3[] = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2 + i * 0.35;
        ring.push(new THREE.Vector3(points[i].x + Math.cos(a) * radii[i], points[i].y, points[i].z + Math.sin(a) * radii[i]));
      }
      rings.push(ring);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      const col = colour(i / (rings.length - 1));
      for (let k = 0; k < sides; k++) {
        const a = rings[i][k], b = rings[i][(k + 1) % sides], c = rings[i + 1][(k + 1) % sides], d = rings[i + 1][k];
        this.quad(a, d, c, b, col, [sway(a), sway(d), sway(c), sway(b)], 0, 0.14);
      }
    }
  }

  /** A lumpy low-poly blob (canopies, bushes, rocks). */
  blob(center: THREE.Vector3, radius: THREE.Vector3, detail: number, seed: number, lump: number,
    colour: (centroid: THREE.Vector3, normal: THREE.Vector3) => THREE.Color, sway: (v: THREE.Vector3) => number = () => 0, tint = 0) {
    const ico = new THREE.IcosahedronGeometry(1, detail + (this.soft ? 1 : 0));
    const pos = ico.getAttribute('position');
    const v = new THREE.Vector3();
    // Jitter consistently per unique position so shared corners stay welded.
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const h = hash1(Math.round(v.x * 50) * 7.3 + Math.round(v.y * 50) * 13.7 + Math.round(v.z * 50) * 29.1 + seed * 91.7);
      v.multiplyScalar(1 + (h - 0.5) * (this.soft ? 0.8 : 2) * lump);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    const m = new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromEuler(new THREE.Euler(seed * 3.1, seed * 7.7, seed * 1.3)), radius);
    this.add(ico, m, colour, sway, tint);
    ico.dispose();
  }

  build(normalsUp = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    if (normalsUp || !this.soft) {
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.s, 1));
      g.setAttribute('aTint', new THREE.Float32BufferAttribute(this.t, 1));
      if (normalsUp) {
        // Ground cover is lit like the ground it grows from, which reads softer than faceted blades.
        const n = new Float32Array(this.p.length);
        for (let i = 0; i < n.length; i += 3) { n[i] = 0; n[i + 1] = 1; n[i + 2] = 0; }
        g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
      } else g.computeVertexNormals();   // unshared corners, so one flat normal per facet
    } else {
      // Weld each reusable plant/rock template once, averaging baked light across seams.
      const lookup = new Map<string, number>();
      const indices: number[] = [], counts: number[] = [];
      const positions: number[] = [], colors: number[] = [], wind: number[] = [], tint: number[] = [];
      for (let i = 0; i < this.s.length; i++) {
        const k = 3 * i;
        const key = [this.p[k], this.p[k + 1], this.p[k + 2], this.s[i], this.t[i]].join(',');
        let j = lookup.get(key);
        if (j === undefined) {
          j = counts.length;
          lookup.set(key, j);
          positions.push(this.p[k], this.p[k + 1], this.p[k + 2]);
          wind.push(this.s[i]); tint.push(this.t[i]);
          counts.push(0); colors.push(0, 0, 0);
        }
        indices.push(j);
        counts[j]++;
        for (let c = 0; c < 3; c++) colors[3 * j + c] += this.c[k + c];
      }
      for (let i = 0; i < colors.length; i++) colors[i] /= counts[Math.floor(i / 3)];
      g.setIndex(indices);
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.setAttribute('aSway', new THREE.Float32BufferAttribute(wind, 1));
      g.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 1));
      g.computeVertexNormals();
    }
    g.computeBoundingSphere();
    return g;
  }
}
