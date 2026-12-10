/**
 * Cat decision making. Utility AI scores candidate actions from needs, traits, local conditions and
 * remembered preferences; a small state machine (travel -> perform -> finish) then carries the
 * chosen behaviour out. No learning, no neural inference — just cheap arithmetic per cat.
 */
import { clamp01 } from './rng';
import { BASE_RATE, DAY, HOUR, daylight, goldenHour, hourOf } from './clock';
import { placeName } from './terrain';
import { ANIM, CAT_SCALE, PERFORM, TRAVEL, FINISH, type Act, type ActKind, type Cat } from './types';
import { sizeAt, type World } from './world';

const MIN = 60;
/** One real second at the default pace, in island seconds: for things that are seen rather than lived. */
const SEC = BASE_RATE;
/** How long a waking cat stretches, and a wet one shakes, before going on. */
export const STRETCH = 6 * SEC, SHAKE = 1.7 * SEC;
/** Metres per island-second, tuned so cats stroll at about 1 m per real second at the default pace. */
export const WALK = 1.0 / BASE_RATE;
export const RUN = 2.7 / BASE_RATE;
export const WEAN_AGE = 60 * 86400;
/** A queen heads for her nest this long before she is due, and stays with the litter this long after. */
export const NEST_LEAD = DAY, NEST_STAY = 2 * DAY;

export function newAct(kind: ActKind, t: number, dur = 0): Act {
  return {
    kind, phase: PERFORM, until: t + dur, started: t, path: null, pi: 0, tx: 0, tz: 0, fx: NaN, fz: NaN,
    partner: 0, res: -1, fishing: false, run: false, fails: 0, meal: 0, anim: ANIM.idle, sub: 0, moving: false, host: false,
  };
}

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

function stageSpeed(c: Cat): number {
  return c.stage === 'kitten' ? 0.72 : c.stage === 'elder' ? 0.72 : c.stage === 'juvenile' ? 0.95 : 1;
}

function setPath(w: World, c: Cat, x: number, z: number): boolean {
  const p = w.nav.path(c.x, c.z, x, z);
  if (!p) return false;
  const a = c.act;
  a.path = p;
  a.pi = 1;
  a.tx = p[p.length - 2];
  a.tz = p[p.length - 1];
  return true;
}

/** Start travelling toward a place; the action's perform phase begins on arrival. */
function go(w: World, c: Cat, kind: ActKind, x: number, z: number, run = false): Act | null {
  const a = newAct(kind, w.t);
  a.phase = TRAVEL;
  a.run = run;
  a.anim = run ? ANIM.run : ANIM.walk;
  a.sub = w.t + 90;
  const prev = c.act;
  c.act = a;
  if (!setPath(w, c, x, z)) { c.act = prev; return null; }
  return a;
}

function jitter(w: World, x: number, z: number, r: number): [number, number] {
  for (let k = 0; k < 6; k++) {
    const a = w.rng.range(0, Math.PI * 2), d = w.rng.range(0.2, r);
    const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    if (w.nav.walkableAt(px, pz)) return [px, pz];
  }
  return [x, z];
}

// ---------------------------------------------------------------- per-tick update

export function tickCat(w: World, c: Cat, dt: number) {
  const a = c.act;
  const asleep = a.kind === 'sleep' && a.phase === PERFORM;
  const h = dt / HOUR;
  const n = c.needs;
  const young = c.stage === 'kitten';
  n.hunger = clamp01(n.hunger - 0.068 * h * (young ? 1.25 : 1));
  n.thirst = clamp01(n.thirst - 0.085 * h);
  if (asleep) n.energy = clamp01(n.energy + 0.21 * h);
  else n.energy = clamp01(n.energy - (a.moving ? 0.1 : 0.068) * h * (c.stage === 'adult' ? 1 : 1.2));
  let comfort = n.comfort - 0.024 * h;
  const rain = w.weather.rain;
  if (rain > 0.2 && !((a.kind === 'shelter' || a.kind === 'nest') && a.phase === PERFORM) && !asleep) comfort -= 0.32 * rain * h;
  n.comfort = clamp01(comfort);
  if (!asleep) n.social = clamp01(n.social - 0.034 * h * (0.5 + c.traits.social));

  a.moving = false;
  if (a.phase === TRAVEL) travelTick(w, c, dt);
  else performTick(w, c, dt);
}

function moveToward(c: Cat, x: number, z: number, step: number): boolean {
  const dx = x - c.x, dz = z - c.z;
  const d = Math.hypot(dx, dz);
  if (d > 1e-4) c.heading = Math.atan2(dx, dz);
  if (d <= step) { c.x = x; c.z = z; return true; }
  c.x += (dx / d) * step;
  c.z += (dz / d) * step;
  return false;
}

function travelTick(w: World, c: Cat, dt: number) {
  const a = c.act;
  if (a.partner) {
    const p = w.byId.get(a.partner);
    if (!p) return choose(w, c);
    if (dist(p, c) < (a.kind === 'social' ? 1.35 : a.kind === 'nurse' ? 1.0 : 1.7)) return arrive(w, c);
    if (w.t >= a.sub) {
      a.sub = w.t + 90;
      if (Math.hypot(p.x - a.tx, p.z - a.tz) > 3 && !setPath(w, c, p.x, p.z)) return choose(w, c);
    }
    if (w.t > a.started + 3 * HOUR) return choose(w, c);
  }
  if (!a.path) return arrive(w, c);
  // Someone is already sitting where this cat was headed: settle beside them.
  if (w.bumped.has(c.id) && a.pi >= a.path.length / 2 - 1 && Math.hypot(a.tx - c.x, a.tz - c.z) < 0.9) return arrive(w, c);
  let left = (a.run ? RUN : WALK) * stageSpeed(c) * dt;
  const count = a.path.length / 2;
  while (left > 0 && a.pi < count) {
    const wx = a.path[a.pi * 2], wz = a.path[a.pi * 2 + 1];
    const d = Math.hypot(wx - c.x, wz - c.z);
    if (moveToward(c, wx, wz, left)) { left -= d; a.pi++; } else left = 0;
  }
  a.moving = true;
  a.anim = a.run ? ANIM.run : ANIM.walk;
  if (a.pi >= count) arrive(w, c);
}

function face(c: Cat, x: number, z: number) {
  if (Math.hypot(x - c.x, z - c.z) > 0.05) c.heading = Math.atan2(x - c.x, z - c.z);
}

function arrive(w: World, c: Cat) {
  const a = c.act;
  const rng = w.rng;
  a.phase = PERFORM;
  a.path = null;
  a.started = w.t;
  if (!Number.isNaN(a.fx)) face(c, a.fx, a.fz);
  switch (a.kind) {
    case 'sleep': {
      const need = (1 - c.needs.energy) / 0.21;
      a.until = w.t + Math.min(9, Math.max(0.7, need + rng.range(0.3, 1.2))) * HOUR;
      a.anim = ANIM.sleep;
      if (w.t - c.birth >= c.lifespan) c.passing = true;
      break;
    }
    case 'eat':
      a.anim = a.fishing ? ANIM.fish : ANIM.stalk;
      a.until = w.t + (a.fishing ? rng.range(12, 32) : rng.range(6, 18)) * MIN;
      break;
    case 'drink':
      a.anim = ANIM.drink;
      a.until = w.t + rng.range(3, 6) * MIN;
      break;
    case 'shelter':
      // A cat that ran in out of the rain shakes the wet off first, then settles.
      a.anim = w.weather.rain > 0.2 ? ANIM.shake : rng.chance(0.5) ? ANIM.loaf : ANIM.sit;
      a.sub = w.t + SHAKE;
      a.until = w.t + 30 * MIN;
      break;
    case 'explore':
      // Arrived somewhere new: stand and look about, then sit down to take it in.
      a.anim = ANIM.idle;
      a.sub = w.t + rng.range(3, 8) * SEC;
      a.until = w.t + rng.range(4, 10) * MIN;
      break;
    case 'watch':
      a.anim = ANIM.watch;
      a.until = w.t + rng.range(20, 50) * MIN;
      break;
    case 'nurse':
      a.anim = ANIM.loaf;
      a.until = w.t + rng.range(8, 14) * MIN;
      break;
    case 'nest':
      a.anim = ANIM.loaf;
      a.until = w.t + rng.range(40, 90) * MIN;
      break;
    case 'social':
    case 'play':
      if (a.partner) engage(w, c);
      else { a.anim = ANIM.pounce; a.until = w.t + rng.range(12, 26) * MIN; a.sub = w.t; }
      break;
    default:
      choose(w, c);
  }
}

/** The initiator has reached its partner: draw them into the shared activity if they are free. */
function engage(w: World, c: Cat) {
  const a = c.act;
  const p = w.byId.get(a.partner);
  if (!p) return choose(w, c);
  const pk = p.act.kind;
  const busy = pk === 'sleep' || pk === 'nest' || (p.act.phase !== TRAVEL && (pk === 'eat' || pk === 'drink' || pk === 'social' || pk === 'play' || pk === 'nurse'));
  if (busy) {
    // Settle nearby for a while instead; simply keeping company still builds a little familiarity.
    const r = w.relOf(c, p);
    r.aff = Math.min(1, r.aff + 0.008);
    c.act = newAct('idle', w.t, w.rng.range(4, 9) * MIN);
    c.act.anim = ANIM.sit;
    face(c, p.x, p.z);
    return;
  }
  const dur = w.rng.range(12, 28) * MIN;
  a.host = true;
  a.until = w.t + dur;
  a.fx = p.x; a.fz = p.z;
  a.anim = a.kind === 'social' ? ANIM.nuzzle : ANIM.pounce;
  a.sub = w.t;
  face(c, p.x, p.z);
  const b = newAct(a.kind, w.t, dur);
  b.partner = c.id;
  b.fx = c.x; b.fz = c.z;
  b.anim = a.anim;
  b.sub = w.t + 20;
  p.act = b;
  face(p, c.x, c.z);
  // Nuzzling partners keep the line they met along (tx, tz: a unit vector toward the partner).
  // Play keeps tx, tz as its chase target.
  if (a.kind === 'social') {
    const d = Math.hypot(p.x - c.x, p.z - c.z) || 1;
    a.tx = (p.x - c.x) / d; a.tz = (p.z - c.z) / d;
    b.tx = -a.tx; b.tz = -a.tz;
  }
}

/**
 * How nuzzling partners stand, in units of the pair's summed drawn sizes: head beside head,
 * facing opposite ways, each partner on the other's left, so cheek meets cheek. NUZZLE_AT is
 * how far along the line between them each head sits from its own body's middle, NUZZLE_SIDE
 * how far apart the two sit sideways (about a head's width).
 */
export const NUZZLE_AT = 0.24, NUZZLE_SIDE = 0.09;

/** Step a nuzzling cat toward its place beside its partner; each partner covers half the way. */
function nuzzleTick(w: World, c: Cat, p: Cat, dt: number) {
  const a = c.act;
  const S = (sizeAt(w.t - c.birth, c.genome.size) + sizeAt(w.t - p.birth, p.genome.size)) * CAT_SCALE;
  const ux = a.tx, uz = a.tz, nx = -uz, nz = ux;
  const gx = p.x - ux * NUZZLE_AT * S - nx * NUZZLE_SIDE * S, gz = p.z - uz * NUZZLE_AT * S - nz * NUZZLE_SIDE * S;
  const dx = (gx - c.x) / 2, dz = (gz - c.z) / 2, d = Math.hypot(dx, dz);
  const step = Math.min(d, WALK * 0.8 * dt);
  if (step > 1e-4 && w.nav.walkableAt(c.x + (dx / d) * step, c.z + (dz / d) * step)) {
    c.x += (dx / d) * step;
    c.z += (dz / d) * step;
  }
  a.moving = d > 0.02;
  a.anim = d > 0.03 ? ANIM.walk : ANIM.nuzzle;
  c.heading = Math.atan2(ux, uz);
}

function performTick(w: World, c: Cat, dt: number) {
  const a = c.act;
  const n = c.needs;

  // Interruptions: urgent needs and sudden rain.
  if (a.kind !== 'eat' && a.kind !== 'drink' && a.kind !== 'nurse') {
    const critical = n.thirst < 0.1 || n.hunger < 0.08;
    if (critical && (a.kind !== 'sleep' || n.energy > 0.3)) return choose(w, c);
    if (w.weather.rain > 0.45 && a.kind !== 'shelter' && a.kind !== 'nest' && a.kind !== 'sleep' && n.comfort < 0.8 - c.traits.bold * 0.35) {
      if (begin(w, c, 'shelter')) return;
    }
  }

  switch (a.kind) {
    case 'sleep':
      if (w.t >= a.until || (n.energy >= 0.985 && w.t > a.started + 40 * MIN)) finish(w, c);
      return;
    case 'shelter':
      if (a.anim === ANIM.shake && w.t >= a.sub) a.anim = w.rng.chance(0.5) ? ANIM.loaf : ANIM.sit;
      if (w.t >= a.until) {
        if (w.weather.rain > 0.15) a.until = w.t + 15 * MIN;
        else finish(w, c);
      }
      return;
    case 'eat':
      if (a.phase === PERFORM) {
        if (!a.fishing && w.t >= a.sub) {
          // Creep a little through the grass while stalking.
          a.sub = w.t + w.rng.range(40, 120);
          const ang = w.rng.range(0, Math.PI * 2), d = w.rng.range(0.8, 2.2);
          const x = c.x + Math.cos(ang) * d, z = c.z + Math.sin(ang) * d;
          if (w.nav.los(c.x, c.z, x, z)) { a.tx = x; a.tz = z; a.run = true; }
        }
        if (a.run) {
          a.moving = true;
          if (moveToward(c, a.tx, a.tz, WALK * 0.3 * dt)) a.run = false;
        }
        if (w.t >= a.until) {
          a.run = false;
          if (w.tryCatch(c)) {
            a.phase = FINISH;
            a.sub = w.t + 30;
            a.until = w.t + 30 + w.rng.range(10, 16) * MIN;
            a.anim = ANIM.pounce;
          } else {
            a.fails++;
            a.until = w.t + w.rng.range(5, 12) * MIN;
          }
        }
      } else {
        a.anim = w.t < a.sub ? ANIM.pounce : ANIM.eat;
        if (w.t >= a.until) finish(w, c);
      }
      return;
    case 'play': {
      if (w.t >= a.until) return finish(w, c);
      if (a.run) {
        a.moving = true;
        a.anim = ANIM.run;
        if (moveToward(c, a.tx, a.tz, RUN * stageSpeed(c) * dt)) {
          a.run = false;
          a.anim = ANIM.pounce;
          a.sub = w.t + w.rng.range(25, 70);
        }
      } else if (w.t >= a.sub) {
        let bx = c.x, bz = c.z, near = false;
        if (a.partner) {
          const p = w.byId.get(a.partner);
          if (p && p.act.kind === 'play') { bx = p.x; bz = p.z; near = !a.host; } else a.partner = 0;
        }
        a.sub = w.t + 30;
        for (let k = 0; k < 5; k++) {
          const ang = w.rng.range(0, Math.PI * 2), d = near ? w.rng.range(0.7, 2) : w.rng.range(1.5, 5);
          const x = bx + Math.cos(ang) * d, z = bz + Math.sin(ang) * d;
          if (w.nav.los(c.x, c.z, x, z)) { a.tx = x; a.tz = z; a.run = true; break; }
        }
      }
      return;
    }
    case 'social':
      if (a.partner) {
        const p = w.byId.get(a.partner);
        if (p && p.act.kind === 'social' && p.act.partner === c.id && p.act.phase === PERFORM) nuzzleTick(w, c, p, dt);
        else if (p) face(c, p.x, p.z);
      }
      if (w.t >= a.until) finish(w, c);
      return;
    default:
      // Timed poses within an activity: the stretch on waking gives way to washing or standing,
      // and a cat that has stood about for a few seconds sits down.
      if (a.anim === ANIM.stretch && w.t >= a.sub) { a.anim = a.kind === 'groom' ? ANIM.groom : ANIM.idle; a.sub = w.t + w.rng.range(2, 6) * SEC; }
      else if (a.anim === ANIM.idle && a.sub > a.started && w.t >= a.sub) a.anim = ANIM.sit;
      if (w.t >= a.until) finish(w, c);
  }
}

function finish(w: World, c: Cat) {
  const a = c.act;
  const n = c.needs;
  switch (a.kind) {
    case 'sleep':
      if (c.passing) { w.die(c); return; }
      w.reinforceSpot(c, 'rest');
      break;
    case 'eat':
      n.hunger = clamp01(n.hunger + a.meal);
      n.comfort = clamp01(n.comfort - 0.12);
      c.fishLover = clamp01(c.fishLover + (a.fishing ? 0.04 : -0.04));
      w.noteCatch(c);
      break;
    case 'drink': n.thirst = 1; break;
    case 'groom': n.comfort = clamp01(n.comfort + 0.55); break;
    case 'shelter': n.comfort = clamp01(n.comfort + 0.2); break;
    case 'nest': n.comfort = clamp01(n.comfort + 0.15); break;
    case 'social': {
      n.social = clamp01(n.social + 0.5);
      const p = w.byId.get(a.partner);
      if (a.host && p) w.socialOutcome(c, p, 1);
      break;
    }
    case 'play': {
      n.comfort = clamp01(n.comfort - 0.04);
      n.social = clamp01(n.social + (a.partner ? 0.3 : 0.08));
      const p = w.byId.get(a.partner);
      if (a.host && p) w.socialOutcome(c, p, 0.7);
      if (w.rng.chance(0.3)) w.reinforceSpot(c, 'play');
      break;
    }
    case 'explore': c.lastExplore = w.t; break;
    case 'watch':
      n.comfort = clamp01(n.comfort + 0.12);
      w.reinforceSpot(c, 'vista');
      for (const o of w.cats) {
        if (o !== c && o.act.kind === 'watch' && o.act.phase === PERFORM && dist(o, c) < 4.5) {
          const r = w.relOf(c, o);
          r.aff = Math.min(1, r.aff + 0.012);
        }
      }
      break;
    case 'nurse': {
      n.hunger = 1;
      n.thirst = 1;
      n.social = clamp01(n.social + 0.3);
      break;
    }
  }
  // Cats wash after a meal and on waking: a short groom where they are, unless something is pressing.
  // A waking cat stretches first, and one that is not going to wash stands a moment, then sits.
  const wash = w.t - c.birth > 30 * DAY && n.hunger > 0.25 && n.thirst > 0.25 && w.rng.chance(0.7);
  if (a.kind === 'eat' && wash) {
    c.act = newAct('groom', w.t, w.rng.range(3, 7) * MIN);
    c.act.anim = ANIM.groom;
    return;
  }
  if (a.kind === 'sleep' && w.t - c.birth > 30 * DAY) {
    c.act = newAct(wash ? 'groom' : 'idle', w.t, STRETCH + (wash ? w.rng.range(3, 7) * MIN : w.rng.range(6, 14) * SEC));
    c.act.anim = ANIM.stretch;
    c.act.sub = w.t + STRETCH;
    return;
  }
  choose(w, c);
}

// ---------------------------------------------------------------- utility scoring

/** Pick the next behaviour by utility and start it. */
export function choose(w: World, c: Cat) {
  const rng = w.rng;
  const n = c.needs, tr = c.traits;
  const lat = w.preset.atmo.latitude;
  const hour = hourOf(w.t);
  const light = daylight(hour, lat);
  const gold = goldenHour(hour, lat);
  const age = w.t - c.birth;
  const mother = c.stage === 'kitten' ? w.byId.get(c.mother) : undefined;

  if (!w.nav.walkableAt(c.x, c.z)) {
    const o = w.nav.nearest(c.x, c.z);
    if (o >= 0) { c.x = w.nav.x(o); c.z = w.nav.z(o); }
  }

  // A queen close to term, or with a newborn litter, keeps to her nest and leaves only for food and water.
  if (nestOf(w, c)) {
    if (n.thirst < 0.3 && begin(w, c, 'drink')) return;
    if (n.hunger < 0.3 && begin(w, c, 'eat')) return;
    if (n.energy < 0.4 && begin(w, c, 'sleep')) return;
    if (begin(w, c, 'nest')) return;
  }

  // Newborns stay where they were born: they nurse when their mother is beside them, and sleep.
  if (mother && age < NEST_STAY) {
    if ((n.hunger < 0.62 || n.thirst < 0.5) && dist(mother, c) < 3 && begin(w, c, 'nurse')) return;
    c.act = newAct('sleep', w.t);
    arrive(w, c);
    return;
  }

  // Kittens orbit their mother: nurse when hungry, catch up when left behind.
  if (mother) {
    const dm = dist(mother, c);
    if (age < WEAN_AGE && (n.hunger < 0.62 || n.thirst < 0.5) && begin(w, c, 'nurse')) return;
    if (dm > 13 && begin(w, c, 'follow')) return;
  }

  const youth = c.stage === 'kitten' ? 1.5 : c.stage === 'juvenile' ? 1.25 : c.stage === 'elder' ? 0.45 : 1;
  const weaned = !mother || age >= WEAN_AGE;
  const scores: [ActKind, number][] = [
    ['sleep', (n.energy > 0.82 ? 0.3 : 1) * (Math.pow(1 - n.energy, 1.3) * 1.25 + (1 - light) * 0.28 * (0.6 + tr.calm * 0.6)) + (c.stage === 'adult' ? 0 : 0.06)],
    ['eat', weaned ? Math.pow(1 - n.hunger, 1.5) * 1.3 : 0],
    ['drink', weaned ? Math.pow(1 - n.thirst, 1.5) * 1.35 : 0],
    ['groom', (1 - n.comfort) * 0.75],
    ['shelter', w.weather.rain > 0.3 ? w.weather.rain * (1 - tr.bold * 0.4) : 0],
    ['social', w.cats.length > 1 ? (1 - n.social) * 0.85 * (0.55 + tr.social * 0.7) : 0],
    ['play', tr.playful * youth * 0.6 * n.energy * (light > 0.2 ? 1 : 0.5) + (c.stage === 'kitten' ? 0.2 : 0)],
    ['explore', tr.curious * 0.42 * n.energy + Math.min(0.25, ((w.t - c.lastExplore) / 86400) * 0.2)],
    ['watch', 0.14 + tr.calm * 0.18 + gold * 0.36],
  ];
  for (const s of scores) s[1] += rng.next() * 0.1;
  scores.sort((a, b) => b[1] - a[1]);
  for (let i = 0; i < 4; i++) if (begin(w, c, scores[i][0])) return;
  // Nothing to do: stand a moment, then sit.
  c.act = newAct('idle', w.t, rng.range(1, 3) * MIN);
  c.act.sub = w.t + rng.range(2, 5) * SEC;
}

/** The nest a queen is keeping to right now, if any. It is chosen the first time she needs one. */
function nestOf(w: World, c: Cat): Cat['nest'] {
  if (c.nest && w.t >= c.nest.until) c.nest = null;
  if (!c.nest && c.pregnant && w.t >= c.pregnant.due - NEST_LEAD) {
    // A favourite resting place or a nearby shelter, the quieter and closer the better.
    const cands = [...c.spots.filter((s) => s.kind === 'rest'), ...w.isl.shelters].filter((s) => dist(s, c) < 80);
    let bx = c.x, bz = c.z, bs = -1e9;
    for (const s of cands) {
      let crowd = 0;
      for (const o of w.cats) if (o !== c && dist(o, s) < 6) crowd++;
      const score = -dist(s, c) / 60 - crowd * 0.5 + w.rng.next() * 0.2;
      if (score > bs) { bs = score; bx = s.x; bz = s.z; }
    }
    [bx, bz] = jitter(w, bx, bz, 1.2);
    c.nest = { x: bx, z: bz, until: c.pregnant.due + NEST_STAY };
  }
  return c.nest ?? null;
}

function nearestOf<T extends { x: number; z: number }>(w: World, c: Cat, list: T[], pickFrom = 3): T | null {
  if (!list.length) return null;
  const sorted = list.map((s) => ({ s, d: dist(s, c) })).sort((a, b) => a.d - b.d).slice(0, pickFrom);
  return sorted[w.rng.weighted(sorted.map((_, i) => 1 / (i + 1)))].s;
}

function begin(w: World, c: Cat, kind: ActKind): boolean {
  const rng = w.rng;
  const isl = w.isl;
  switch (kind) {
    case 'sleep': {
      let tx = c.x, tz = c.z;
      const mother = c.stage === 'kitten' ? w.byId.get(c.mother) : undefined;
      if (c.nest) { tx = c.nest.x; tz = c.nest.z; }
      else if (c.needs.energy >= 0.1) {
        const favs = c.spots.filter((s) => s.kind === 'rest' && dist(s, c) < 90);
        if (mother && dist(mother, c) < 45) { tx = mother.x; tz = mother.z; }
        else if (favs.length && rng.chance(0.7)) { const s = favs[rng.weighted(favs.map((f) => f.w))]; tx = s.x; tz = s.z; }
        else { const s = nearestOf(w, c, isl.shelters); if (s) { tx = s.x; tz = s.z; } }
        [tx, tz] = jitter(w, tx, tz, 1.4);
      }
      if (Math.hypot(tx - c.x, tz - c.z) < 1.2) {
        c.act = newAct('sleep', w.t);
        arrive(w, c);
        return true;
      }
      return !!go(w, c, 'sleep', tx, tz);
    }
    case 'eat': {
      let best = -1, fishing = false, bs = -1e9;
      for (let i = 0; i < isl.prey.length; i++) {
        const s = (w.prey[i] / w.stockCap) * 0.9 - dist(isl.prey[i], c) / 110 + (1 - c.fishLover) * 0.35 + rng.next() * 0.25;
        if (s > bs) { bs = s; best = i; fishing = false; }
      }
      for (let i = 0; i < isl.fish.length; i++) {
        const s = (w.fish[i] / w.stockCap) * 0.9 - dist(isl.fish[i], c) / 110 + c.fishLover * 0.35 + rng.next() * 0.25;
        if (s > bs) { bs = s; best = i; fishing = true; }
      }
      if (best < 0) return false;
      let a: Act | null;
      if (fishing) {
        const s = isl.fish[best];
        a = go(w, c, 'eat', s.x, s.z);
        if (a) { a.fx = s.fx; a.fz = s.fz; }
      } else {
        const z = isl.prey[best];
        const [x, zz] = jitter(w, z.x, z.z, 7);
        a = go(w, c, 'eat', x, zz);
      }
      if (!a) return false;
      a.res = best;
      a.fishing = fishing;
      return true;
    }
    case 'drink': {
      const s = nearestOf(w, c, isl.drink);
      if (!s) return false;
      const a = go(w, c, 'drink', s.x, s.z);
      if (!a) return false;
      a.fx = s.fx; a.fz = s.fz;
      return true;
    }
    case 'groom':
      c.act = newAct('groom', w.t, rng.range(8, 20) * MIN);
      c.act.anim = ANIM.groom;
      return true;
    case 'shelter': {
      const s = nearestOf(w, c, isl.shelters, 2);
      if (!s) return false;
      const [x, z] = jitter(w, s.x, s.z, 1.5);
      return !!go(w, c, 'shelter', x, z, true);
    }
    case 'social':
    case 'play': {
      const forPlay = kind === 'play';
      let best: Cat | null = null, bs = forPlay ? 0.75 : 0.05;
      for (const o of w.cats) {
        if (o === c || o.act.kind === 'sleep') continue;
        if ((o.act.kind === 'social' || o.act.kind === 'play') && o.act.phase === PERFORM) continue;
        const d = dist(o, c);
        if (d > (forPlay ? 30 : 75)) continue;
        const r = c.rel[o.id];
        let s = 0.35 + (r ? r.aff : 0.1) * 0.9 - d / 90 + rng.next() * 0.3;
        if (r && (r.kin || r.mate)) s += 0.12;
        if (forPlay) s += o.traits.playful * 0.3 + (o.stage === 'kitten' || o.stage === 'juvenile' ? 0.25 : 0) - (o.stage === 'elder' ? 0.3 : 0);
        if (s > bs) { bs = s; best = o; }
      }
      if (!best) {
        if (!forPlay) return false;
        // Solo play: chase butterflies and pounce on leaves right here.
        c.act = newAct('play', w.t, rng.range(10, 22) * MIN);
        c.act.anim = ANIM.pounce;
        c.act.sub = w.t;
        return true;
      }
      const a = go(w, c, kind, best.x, best.z, forPlay);
      if (!a) return false;
      a.partner = best.id;
      return true;
    }
    case 'explore': {
      const mother = c.stage === 'kitten' ? w.byId.get(c.mother) : undefined;
      for (let k = 0; k < 8; k++) {
        const o = w.nav.randomWalkable(rng);
        const x = w.nav.x(o), z = w.nav.z(o);
        const d = Math.hypot(x - c.x, z - c.z);
        if (mother ? Math.hypot(x - mother.x, z - mother.z) > 11 : d < 18 || d > 105) continue;
        return !!go(w, c, 'explore', x, z);
      }
      return false;
    }
    case 'watch': {
      const favs = c.spots.filter((s) => s.kind === 'vista');
      const cands = [...favs.map((s) => ({ x: s.x, z: s.z, fav: 0.3 })), ...isl.vistas.map((s) => ({ x: s.x, z: s.z, fav: 0 }))];
      if (!cands.length) return false;
      let best = cands[0], bs = -1e9;
      for (const v of cands) {
        const s = -dist(v, c) / 100 + v.fav + rng.next() * 0.5;
        if (s > bs) { bs = s; best = v; }
      }
      const [x, z] = jitter(w, best.x, best.z, 2.2);
      const a = go(w, c, 'watch', x, z);
      if (!a) return false;
      // Face the sun when it is low; otherwise look out to sea.
      const hour = hourOf(w.t);
      const out = Math.atan2(z, x);
      a.fx = hour > 15 ? x - 200 : hour < 9 ? x + 200 : x + Math.cos(out) * 200;
      a.fz = hour > 15 || hour < 9 ? z + 30 : z + Math.sin(out) * 200;
      return true;
    }
    case 'nest': {
      const nest = c.nest;
      if (!nest) return false;
      if (Math.hypot(nest.x - c.x, nest.z - c.z) < 0.9) {
        c.act = newAct('nest', w.t);
        arrive(w, c);
        return true;
      }
      return !!go(w, c, 'nest', nest.x, nest.z);
    }
    case 'nurse':
    case 'follow': {
      const m = w.byId.get(c.mother);
      if (!m) return false;
      if (dist(m, c) < (kind === 'follow' ? 1.7 : 1.0)) {
        if (kind === 'follow') return false;
        c.act = newAct('nurse', w.t);
        c.act.partner = m.id;
        arrive(w, c);
        return true;
      }
      const a = go(w, c, kind, m.x, m.z, kind === 'follow');
      if (!a) return false;
      a.partner = m.id;
      return true;
    }
    default:
      return false;
  }
}

/** Short, human description of what a cat is doing right now. */
export function activityText(w: World, c: Cat): string {
  const a = c.act;
  const other = a.partner ? w.byId.get(a.partner)?.name : undefined;
  if (a.phase === TRAVEL) {
    switch (a.kind) {
      case 'sleep': return 'looking for a place to nap';
      case 'eat': return a.fishing ? 'heading to a fishing spot' : 'heading out to hunt';
      case 'drink': return 'going for a drink';
      case 'shelter': return 'running for shelter';
      case 'social': return other ? `going to see ${other}` : 'looking for company';
      case 'play': return other ? `bounding over to ${other}` : 'looking for fun';
      case 'explore': return 'exploring';
      case 'watch': return 'wandering to a favourite view';
      case 'nest': return c.pregnant ? 'looking for a quiet place to have her kittens' : 'hurrying back to her kittens';
      case 'nurse':
      case 'follow': return 'trotting after mother';
      default: return 'walking';
    }
  }
  switch (a.kind) {
    case 'sleep': return 'sleeping';
    case 'eat': return a.phase === FINISH ? 'eating' : a.fishing ? 'fishing' : 'stalking through the grass';
    case 'drink': return 'drinking';
    case 'groom': return 'grooming';
    case 'shelter': return 'sheltering from the rain';
    case 'social': return other ? `nuzzling with ${other}` : 'socialising';
    case 'play': return other ? `playing with ${other}` : 'playing';
    case 'explore': return 'looking around';
    case 'watch': return `watching the world from ${placeName(w.isl, c.x, c.z)}`;
    case 'nurse': return 'nursing';
    case 'nest': return c.pregnant ? 'settled in her nest, close to giving birth' : 'resting with her newborn kittens';
    default: return 'resting';
  }
}
