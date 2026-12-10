import { Rng } from './rng';

const GRAD = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

/** Seeded 2D gradient noise with fbm helpers. Output of `get` is roughly in [-1, 1]. */
export class Noise2D {
  private perm = new Uint8Array(512);

  constructor(seed: number) {
    const rng = new Rng(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = p[i];
      p[i] = p[j];
      p[j] = t;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  get(x: number, y: number): number {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const X = xi & 255, Y = yi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const p = this.perm;
    const g00 = GRAD[p[p[X] + Y] & 7];
    const g10 = GRAD[p[p[X + 1] + Y] & 7];
    const g01 = GRAD[p[p[X] + Y + 1] & 7];
    const g11 = GRAD[p[p[X + 1] + Y + 1] & 7];
    const n00 = g00[0] * xf + g00[1] * yf;
    const n10 = g10[0] * (xf - 1) + g10[1] * yf;
    const n01 = g01[0] * xf + g01[1] * (yf - 1);
    const n11 = g11[0] * (xf - 1) + g11[1] * (yf - 1);
    const a = n00 + (n10 - n00) * u;
    const b = n01 + (n11 - n01) * u;
    return (a + (b - a) * v) * 1.2;
  }

  /** Fractal sum, normalised to roughly [-1, 1]. */
  fbm(x: number, y: number, octaves = 4): number {
    let amp = 0.5, sum = 0, norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.get(x, y);
      norm += amp;
      x = x * 2.03 + 17.3;
      y = y * 2.03 - 9.1;
      amp *= 0.5;
    }
    return sum / norm;
  }
}
