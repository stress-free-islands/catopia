/**
 * Small builder for vertex-coloured geometry with per-vertex wind sway, in either look: low-poly
 * (flat facets, one colour each) or soft (rounded forms with smooth normals and colours that
 * blend across the surface).
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const hash1 = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

type V3 = THREE.Vector3;
type Col = THREE.Color;
type Paint = (centroid: THREE.Vector3, normal: THREE.Vector3) => THREE.Color;

export class Geo {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private s: number[] = [];
  private t: number[] = [];
  private faces = 0;
  private tmpN = new THREE.Vector3();
  private tmpE = new THREE.Vector3();

  /** `soft`: rounded surfaces get smooth normals and per-corner colours; in low-poly every facet is flat. */
  constructor(readonly soft = false) {}

  /**
   * One triangle. `col` is one colour for the face or one per corner; `sway` is how far (metres at
   * full wind) each corner moves; `tint` 1 = takes the instance colour; `normals` per corner, else flat.
   */
  tri(a: V3, b: V3, c: V3, col: Col | [Col, Col, Col], sway: [number, number, number] = [0, 0, 0], tint = 0, jitter = 0.1, normals?: [V3, V3, V3]) {
    const j = 1 - jitter / 2 + hash1(this.faces++) * jitter;
    this.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if (normals) for (const nn of normals) this.n.push(nn.x, nn.y, nn.z);
    else {
      const nn = this.tmpN.copy(b).sub(a).cross(this.tmpE.copy(c).sub(a)).normalize();
      this.n.push(nn.x, nn.y, nn.z, nn.x, nn.y, nn.z, nn.x, nn.y, nn.z);
    }
    for (let k = 0; k < 3; k++) {
      const cc = Array.isArray(col) ? col[k] : col;
      this.c.push(cc.r * j, cc.g * j, cc.b * j); this.t.push(tint);
    }
    this.s.push(sway[0], sway[1], sway[2]);
  }

  quad(a: V3, b: V3, c: V3, d: V3, col: Col, sway: [number, number, number, number] = [0, 0, 0, 0], tint = 0, jitter = 0.1) {
    this.tri(a, b, c, col, [sway[0], sway[1], sway[2]], tint, jitter);
    this.tri(a, c, d, col, [sway[0], sway[2], sway[3]], tint, jitter);
  }

  /**
   * Append any three.js geometry, transformed, coloured by position and normal: per face in
   * low-poly, per vertex (with the vertices welded and their normals averaged) in soft.
   */
  add(src: THREE.BufferGeometry, m: THREE.Matrix4, colour: Paint, sway: (v: THREE.Vector3) => number = () => 0, tint = 0, jitter = 0.12) {
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const cen = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
    if (this.soft) {
      const bare = src.clone();
      bare.deleteAttribute('normal'); bare.deleteAttribute('uv');
      const g = mergeVertices(bare, 1e-4);
      bare.dispose();
      g.computeVertexNormals();
      const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), idx = g.index!;
      const nm = new THREE.Matrix3().getNormalMatrix(m);
      const ns = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as [V3, V3, V3];
      const cs: [Col, Col, Col] = [new THREE.Color(), new THREE.Color(), new THREE.Color()];
      for (let i = 0; i < idx.count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = idx.getX(i + k);
          v[k].fromBufferAttribute(pos, vi).applyMatrix4(m);
          ns[k].fromBufferAttribute(nor, vi).applyMatrix3(nm).normalize();
          cs[k] = colour(v[k], ns[k]);
        }
        this.tri(v[0], v[1], v[2], [cs[0], cs[1], cs[2]], [sway(v[0]), sway(v[1]), sway(v[2])], tint, 0, ns);
      }
      g.dispose();
      return;
    }
    const g = src.index ? src.toNonIndexed() : src;
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, i + k).applyMatrix4(m);
      cen.copy(v[0]).add(v[1]).add(v[2]).multiplyScalar(1 / 3);
      n.copy(v[1]).sub(v[0]).cross(e.copy(v[2]).sub(v[0])).normalize();
      this.tri(v[0], v[1], v[2], colour(cen, n), [sway(v[0]), sway(v[1]), sway(v[2])], tint, jitter);
    }
    if (g !== src) g.dispose();
  }

  /** A tube along a polyline (trunks, branches): flat facets, or round in the soft look. */
  tube(points: THREE.Vector3[], radii: number[], sides: number, colour: (t: number) => THREE.Color, sway: (v: THREE.Vector3) => number = () => 0) {
    const rings: THREE.Vector3[][] = [], norms: THREE.Vector3[][] = [];
    for (let i = 0; i < points.length; i++) {
      const ring: THREE.Vector3[] = [], nr: THREE.Vector3[] = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2 + i * 0.35;
        ring.push(new THREE.Vector3(points[i].x + Math.cos(a) * radii[i], points[i].y, points[i].z + Math.sin(a) * radii[i]));
        nr.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
      }
      rings.push(ring); norms.push(nr);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      const col = colour(i / (rings.length - 1));
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        const a = rings[i][k], b = rings[i][k1], c = rings[i + 1][k1], d = rings[i + 1][k];
        if (this.soft) {
          const na = norms[i][k], nb = norms[i][k1], nc = norms[i + 1][k1], nd = norms[i + 1][k];
          this.tri(a, d, c, col, [sway(a), sway(d), sway(c)], 0, 0.14, [na, nd, nc]);
          this.tri(a, c, b, col, [sway(a), sway(c), sway(b)], 0, 0.14, [na, nc, nb]);
        } else this.quad(a, d, c, b, col, [sway(a), sway(d), sway(c), sway(b)], 0, 0.14);
      }
    }
  }

  /** A lumpy blob (canopies, bushes, rocks): faceted, or rounded in the soft look. */
  blob(center: THREE.Vector3, radius: THREE.Vector3, detail: number, seed: number, lump: number,
    colour: Paint, sway: (v: THREE.Vector3) => number = () => 0, tint = 0) {
    const ico = new THREE.IcosahedronGeometry(1, detail);
    const pos = ico.getAttribute('position');
    const v = new THREE.Vector3();
    // Jitter consistently per unique position so shared corners stay welded.
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const h = hash1(Math.round(v.x * 50) * 7.3 + Math.round(v.y * 50) * 13.7 + Math.round(v.z * 50) * 29.1 + seed * 91.7);
      v.multiplyScalar(1 + (h - 0.5) * 2 * lump);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    const m = new THREE.Matrix4().compose(center, new THREE.Quaternion().setFromEuler(new THREE.Euler(seed * 3.1, seed * 7.7, seed * 1.3)), radius);
    this.add(ico, m, colour, sway, tint);
    ico.dispose();
  }

  build(normalsUp = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.s, 1));
    g.setAttribute('aTint', new THREE.Float32BufferAttribute(this.t, 1));
    if (normalsUp) {
      // Ground cover is lit like the ground it grows from, which reads softer than faceted blades.
      const n = new Float32Array(this.p.length);
      for (let i = 0; i < n.length; i += 3) { n[i] = 0; n[i + 1] = 1; n[i + 2] = 0; }
      g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    } else g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.computeBoundingSphere();
    return g;
  }
}
