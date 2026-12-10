/**
 * Mutable, non-React view of the running world. Snapshots arrive from the worker ~10 times a
 * second; the renderer reads this every frame and interpolates. Keeping it out of React state
 * avoids re-rendering the UI at snapshot rate.
 *
 * Motion is interpolated on island time, not on arrival time. The worker advances the island in
 * whole steps, so one snapshot may carry one step of movement and the next two; spreading each
 * snapshot evenly over its arrival interval made walking cats surge and slow several times a
 * second. Instead each cat keeps its last few snapshots, stamped with the island time they
 * describe, and is drawn at a render clock that runs at the island's rate a little behind the
 * newest snapshot.
 */
import { BASE_RATE } from '../sim/clock';
import { ANIM, SNAP_STRIDE } from '../sim/types';
import type { Genome, Sex } from '../sim/genetics';
import type { Island } from '../sim/terrain';
import type { WeatherTuple } from '../worker/protocol';

/** Snapshots kept per cat, and the numbers stored for each: island time, x, z, heading, anim. */
const HIST = 6, F = 5;

export interface CatView {
  id: number;
  x: number; z: number; heading: number;      // latest snapshot
  anim: number; scale: number; flags: number; energy: number;
  seen: number;
  hist: Float64Array;                         // the last HIST snapshots, oldest first
  n: number;                                  // how many of them are filled
}

export const live = {
  island: null as Island | null,
  preview: false,
  simT: 0,
  rate: 0,            // island seconds per real second
  recv: 0,            // performance.now() when simT was received
  rt: 0,              // render clock: the island time cats are drawn at
  gap: 0,             // recent largest island-time gap between snapshots
  cats: new Map<number, CatView>(),
  looks: new Map<number, { genome: Genome; sex: Sex; name: string }>(),
  weather: { cloud: 0.2, rain: 0, wind: 0.3, windDir: 0.6, rainbow: 0, aurora: 0 },
  version: 0,         // bumps when the set of visible cats changes
  stamp: 0,
};

/** Current island time, extrapolated smoothly between snapshots. */
export const simNow = () => live.simT + ((performance.now() - live.recv) / 1000) * live.rate;

export function setWeather(w: WeatherTuple) {
  const lw = live.weather;
  lw.cloud = w[0]; lw.rain = w[1]; lw.wind = w[2]; lw.windDir = w[3]; lw.rainbow = w[4]; lw.aurora = w[5];
}

const gaps = new Float64Array(5);

export function newCatView(id: number, x: number, z: number, heading: number, anim: number, t: number): CatView {
  const c: CatView = { id, x, z, heading, anim, scale: 1, flags: 0, energy: 1, seen: 0, hist: new Float64Array(HIST * F), n: 0 };
  record(c, t);
  return c;
}

function record(c: CatView, t: number) {
  const h = c.hist;
  if (c.n === HIST) { h.copyWithin(0, F); c.n--; }
  const o = c.n * F;
  h[o] = t; h[o + 1] = c.x; h[o + 2] = c.z; h[o + 3] = c.heading; h[o + 4] = c.anim;
  c.n++;
}

export function applySnapshot(t: number, rate: number, cats: Float32Array) {
  const now = performance.now();
  // A jump far beyond a tick's worth of island time (a catch-up after sleep) starts afresh.
  const gap = t - live.simT;
  const fresh = !live.recv || gap < 0 || gap > rate * 1.5 + 120;
  // The gap estimate is the largest of the last few gaps, and starts over when the speed changes.
  if (fresh || rate !== live.rate) gaps.fill(0);
  if (!fresh && gap > 0) { gaps.copyWithin(0, 1); gaps[gaps.length - 1] = gap; }
  live.gap = Math.max(...gaps);
  // Further than a running cat could go since the last snapshot means a jump, not a walk.
  const jump = 12 + Math.max(0, gap) * (3 / BASE_RATE);
  live.simT = t;
  live.rate = rate;
  live.recv = now;
  const stamp = ++live.stamp;
  let changed = false;
  for (let o = 0; o < cats.length; o += SNAP_STRIDE) {
    const id = cats[o];
    let c = live.cats.get(id);
    if (!c) {
      c = newCatView(id, cats[o + 1], cats[o + 2], cats[o + 3], cats[o + 4], t);
      live.cats.set(id, c);
      changed = true;
    } else {
      // After a long catch-up a cat may be somewhere else entirely: do not glide across the island.
      if (fresh || Math.hypot(cats[o + 1] - c.x, cats[o + 2] - c.z) > jump) c.n = 0;
      c.x = cats[o + 1]; c.z = cats[o + 2]; c.heading = cats[o + 3]; c.anim = cats[o + 4];
      if (!c.n || t > c.hist[(c.n - 1) * F]) record(c, t);
    }
    c.scale = cats[o + 5];
    c.flags = cats[o + 6];
    c.energy = cats[o + 7];
    c.seen = stamp;
  }
  for (const [id, c] of live.cats) if (c.seen !== stamp) { live.cats.delete(id); changed = true; }
  if (changed) live.version++;
  if (fresh) live.rt = t;
}

/**
 * Advance the render clock by one frame. It runs at the island's rate and stays a little more
 * than one snapshot gap behind the newest snapshot, so there is always a later snapshot to
 * interpolate toward. Small timing noise inside a dead band is ignored; anything beyond it is
 * eased away.
 */
export function advanceClock(dt: number) {
  if (!live.recv) return;
  const lag = live.gap * 0.8 + live.rate * 0.12;
  live.rt += dt * live.rate;
  const err = simNow() - lag - live.rt, band = live.gap * 0.6;
  if (Math.abs(err) > lag * 3 + 1) live.rt += err;
  else if (Math.abs(err) > band) live.rt += (err - Math.sign(err) * band) * Math.min(1, dt * 2);
}

const MOVING = new Set<number>([ANIM.walk, ANIM.run, ANIM.stalk, ANIM.pounce]);

/** Where a cat is at island time `rt`: interpolated between the snapshots either side of it. */
export function sampleCat(c: CatView, rt: number, out: { x: number; z: number; heading: number; anim: number }) {
  const h = c.hist, n = c.n;
  let i = 0;
  while (i < n - 1 && h[(i + 1) * F] <= rt) i++;
  const a = i * F;
  if (i >= n - 1 || rt <= h[a]) {
    out.x = h[a + 1]; out.z = h[a + 2]; out.heading = h[a + 3]; out.anim = h[a + 4];
    return;
  }
  const b = a + F, k = (rt - h[a]) / (h[b] - h[a]);
  out.x = h[a + 1] + (h[b + 1] - h[a + 1]) * k;
  out.z = h[a + 2] + (h[b + 2] - h[a + 2]) * k;
  let d = (h[b + 3] - h[a + 3]) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  out.heading = h[a + 3] + d * k;
  // A cat moving between the two snapshots shows its moving animation, so it never slides while
  // sitting; otherwise it changes pose halfway.
  const moved = Math.abs(h[b + 1] - h[a + 1]) + Math.abs(h[b + 2] - h[a + 2]) > 1e-3;
  out.anim = moved && MOVING.has(h[b + 4]) ? h[b + 4] : moved && MOVING.has(h[a + 4]) ? h[a + 4] : k < 0.5 ? h[a + 4] : h[b + 4];
}

export function clearLive() {
  live.cats.clear();
  live.looks.clear();
  live.version++;
  live.recv = 0;
  live.rate = 0;
  live.gap = 0;
  gaps.fill(0);
}
