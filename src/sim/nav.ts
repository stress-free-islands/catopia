/** Simple grid pathfinding (A*) over the island's walkable vertices, with line-of-sight smoothing. */
import { CELL, GRID, HALF, N, vx, type Island } from './terrain';
import type { Rng } from './rng';

const SQRT2 = Math.SQRT2;

export class Nav {
  private g = new Float32Array(N * N);
  private f = new Float32Array(N * N);
  private from = new Int32Array(N * N);
  private stamp = new Uint32Array(N * N);
  private closed = new Uint32Array(N * N);
  private gen = 0;
  private heap: number[] = [];
  private walkList: number[] = [];
  readonly walk: Uint8Array;

  constructor(public readonly isl: Island) {
    this.walk = isl.walk;
    for (let o = 0; o < N * N; o++) if (this.walk[o]) this.walkList.push(o);
  }

  randomWalkable(rng: Rng): number {
    return this.walkList[Math.floor(rng.next() * this.walkList.length)];
  }

  x(o: number) { return vx(o % N); }
  z(o: number) { return vx(Math.floor(o / N)); }

  walkableAt(x: number, z: number): boolean {
    const i = Math.round((x + HALF) / CELL), j = Math.round((z + HALF) / CELL);
    if (i < 0 || j < 0 || i > GRID || j > GRID) return false;
    return this.walk[j * N + i] === 1;
  }

  /** Nearest walkable vertex to a point (spiral search), or -1. */
  nearest(x: number, z: number, maxRing = 40): number {
    const ci = Math.min(GRID, Math.max(0, Math.round((x + HALF) / CELL)));
    const cj = Math.min(GRID, Math.max(0, Math.round((z + HALF) / CELL)));
    if (this.walk[cj * N + ci]) return cj * N + ci;
    for (let r = 1; r <= maxRing; r++) {
      let best = -1, bd = 1e9;
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
        const i = ci + a, j = cj + b;
        if (i < 0 || j < 0 || i > GRID || j > GRID) continue;
        const o = j * N + i;
        if (!this.walk[o]) continue;
        const d = Math.hypot(vx(i) - x, vx(j) - z);
        if (d < bd) { bd = d; best = o; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Straight walkable line between two points? */
  los(x0: number, z0: number, x1: number, z1: number): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(d / (CELL * 0.45)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      if (!this.walkableAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false;
    }
    return true;
  }

  private push(o: number) {
    const h = this.heap, f = this.f;
    let i = h.length;
    h.push(o);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[h[p]] <= f[o]) break;
      h[i] = h[p];
      i = p;
    }
    h[i] = o;
  }

  private pop(): number {
    const h = this.heap, f = this.f;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      let i = 0;
      const n = h.length;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && f[h[c + 1]] < f[h[c]]) c++;
        if (f[h[c]] >= f[last]) break;
        h[i] = h[c];
        i = c;
      }
      h[i] = last;
    }
    return top;
  }

  /** Smoothed waypoints [x0, z0, x1, z1, ...] from start to goal, or null when unreachable. */
  path(x0: number, z0: number, x1: number, z1: number): Float32Array | null {
    const start = this.nearest(x0, z0), goal = this.nearest(x1, z1);
    if (start < 0 || goal < 0) return null;
    const gxv = this.x(goal), gzv = this.z(goal);
    const exact = Math.hypot(gxv - x1, gzv - z1) < CELL * 0.75;
    const ex = exact ? x1 : gxv, ez = exact ? z1 : gzv;
    if (start === goal || this.los(x0, z0, ex, ez)) return new Float32Array([x0, z0, ex, ez]);

    const gen = ++this.gen;
    const { g, f, from, stamp, closed, walk } = this;
    const slope = this.isl.slope;
    this.heap.length = 0;
    const gi = goal % N, gj = Math.floor(goal / N);
    const heur = (o: number) => {
      const dx = Math.abs((o % N) - gi), dz = Math.abs(Math.floor(o / N) - gj);
      return (Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz)) * CELL;
    };
    g[start] = 0;
    f[start] = heur(start);
    from[start] = -1;
    stamp[start] = gen;
    this.push(start);
    let found = false;
    while (this.heap.length) {
      const c = this.pop();
      if (c === goal) { found = true; break; }
      if (closed[c] === gen) continue;
      closed[c] = gen;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        if (!a && !b) continue;
        const q = c + a * N + b;
        if (!walk[q] || closed[q] === gen) continue;
        if (a && b && (!walk[c + a * N] || !walk[c + b])) continue; // no corner cutting
        const step = (a && b ? SQRT2 : 1) * CELL * (1 + slope[q] * 1.5);
        const ng = g[c] + step;
        if (stamp[q] !== gen || ng < g[q]) {
          stamp[q] = gen;
          g[q] = ng;
          f[q] = ng + heur(q);
          from[q] = c;
          this.push(q);
        }
      }
    }
    if (!found) return null;

    const nodes: number[] = [];
    for (let c = goal; c >= 0; c = from[c]) nodes.push(c);
    nodes.reverse();
    const px: number[] = [x0], pz: number[] = [z0];
    for (let k = 1; k < nodes.length - 1; k++) { px.push(this.x(nodes[k])); pz.push(this.z(nodes[k])); }
    px.push(ex);
    pz.push(ez);

    // String pulling: skip ahead to the farthest visible waypoint.
    const out: number[] = [px[0], pz[0]];
    let i = 0;
    while (i < px.length - 1) {
      let j = Math.min(px.length - 1, i + 28);
      while (j > i + 1 && !this.los(px[i], pz[i], px[j], pz[j])) j--;
      out.push(px[j], pz[j]);
      i = j;
    }
    return new Float32Array(out);
  }
}
