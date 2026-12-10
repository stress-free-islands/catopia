/**
 * The world: clock, cats, ecology, genetics, life events and persistence.
 * Pure TypeScript with no DOM or rendering dependency, so it runs in a Web Worker and headlessly
 * in tests. The renderer only ever reads snapshots of this state.
 */
import { Rng, clamp, clamp01, hashString } from './rng';
import { DAY, HOUR, YEAR, daylight, hourOf } from './clock';
import { PRESETS, type Preset } from './presets';
import { generateIsland, placeName, GEN_VERSION, type Island } from './terrain';
import { Nav } from './nav';
import { breed, inheritTraits, phenotype, randomGenome, randomTraits } from './genetics';
import { pickName } from './names';
import { initialWeather, stepWeather } from './weather';
import { NEST_STAY, activityText, choose, newAct, tickCat } from './behavior';
import {
  ANIM, CAT_SCALE, PERFORM, SNAP_STRIDE, TRAVEL,
  type Cat, type CatProfile, type Departed, type EventKind, type FavSpot, type FounderSpec, type Memory,
  type MemoryKind, type Relation, type RosterEntry, type SaveData, type Stage, type WeatherState,
  type WorldConfig, type WorldEvent, type WorldMeta,
} from './types';

export const SAVE_VERSION = 1;

/** A cat's footprint, in units of its drawn size: three circles along the body, back to front. */
export const BODY_AT = [-0.12, 0.06, 0.23], BODY_R = 0.095;
const BODY_REACH = (BODY_AT[2] + BODY_R) / BODY_R;   // how far a body can extend, in radii

export function stageOf(age: number): Stage {
  const y = age / YEAR;
  return y < 0.5 ? 'kitten' : y < 1 ? 'juvenile' : y < 10 ? 'adult' : 'elder';
}

/** Visual body scale for an age (kittens are small) and genome. */
export function sizeAt(age: number, genomeSize: number): number {
  const y = Math.max(0, age / YEAR);
  const grow = 0.4 + 0.6 * Math.min(1, (1 - Math.exp(-y * 3.2)) / (1 - Math.exp(-3.2)));
  return grow * genomeSize;
}

const MEMORY_WEIGHT: Record<MemoryKind, number> = {
  founder: 9, born: 9, arrived: 9, kittens: 4, mate: 4, loss: 4, friend: 3, grewUp: 3, elder: 3,
  sibling: 2, firstCatch: 2, favorite: 2, rainbow: 1, aurora: 1,
};

export class World {
  cfg: WorldConfig;
  preset: Preset;
  isl: Island;
  nav: Nav;
  rng: Rng;
  t = 0;
  nextId = 1;
  cats: Cat[] = [];
  byId = new Map<number, Cat>();
  departed: Departed[] = [];
  prey: number[] = [];
  fish: number[] = [];
  stockCap: number;
  stockFloor: number;
  weather: WeatherState;
  events: WorldEvent[] = [];
  usedNames = new Set<string>();
  acc = { life: 0, eco: 0, day: 0, arrival: 0 };
  stats = { births: 0, deaths: 0 };
  /** Set when births/deaths/stage changes mean the UI roster should refresh. */
  rosterDirty = true;
  /** Events since the last drain, for gentle on-screen notices. */
  fresh: WorldEvent[] = [];
  /** Cats that met another cat's body on the last step; one blocked just short of its goal settles there. */
  bumped = new Set<number>();
  private body = new Float32Array(0);

  private constructor(cfg: WorldConfig, isl?: Island) {
    this.cfg = cfg;
    this.preset = PRESETS[cfg.presetId];
    this.isl = isl ?? generateIsland(cfg.presetId, cfg.seed);
    this.nav = new Nav(this.isl);
    this.rng = new Rng(hashString(`sim|${cfg.presetId}|${cfg.seed}|${cfg.id}`));
    this.stockCap = 6 + cfg.capacity * 0.3;
    this.stockFloor = this.stockCap * 0.15;
    this.weather = initialWeather(this.rng);
    this.prey = this.isl.prey.map(() => this.stockCap * 0.8);
    this.fish = this.isl.fish.map(() => this.stockCap * 0.8);
  }

  static create(cfg: WorldConfig, founders: FounderSpec[], isl?: Island): World {
    const w = new World(cfg, isl);
    const ids: number[] = [];
    founders.forEach((f, i) => {
      const a = (i / Math.max(1, founders.length)) * Math.PI * 2;
      const r = 1.5 + (i % 3) * 1.2;
      const o = w.nav.nearest(w.isl.spawn.x + Math.cos(a) * r, w.isl.spawn.z + Math.sin(a) * r);
      const c = w.makeCat({
        name: f.name, sex: f.sex, genome: f.genome, traits: f.traits, age: f.ageYears * YEAR,
        x: o >= 0 ? w.nav.x(o) : w.isl.spawn.x, z: o >= 0 ? w.nav.z(o) : w.isl.spawn.z, mother: 0, father: 0, gen: 1,
      });
      c.heading = a + Math.PI;
      w.usedNames.add(f.name);
      w.remember(c, { t: 0, k: 'founder', p: placeName(w.isl, c.x, c.z) });
      ids.push(c.id);
    });
    // Founders arrived together and already know each other a little.
    for (const a of w.cats) for (const b of w.cats) if (a !== b) w.relOf(a, b).aff = w.rng.range(0.14, 0.32);
    w.event('founded', ids, 3);
    w.fresh.length = 0;
    return w;
  }

  static load(save: SaveData, isl?: Island): World {
    const w = new World(save.cfg, isl);
    w.t = save.t;
    w.rng.state = save.rng;
    w.nextId = save.nextId;
    w.cats = save.cats;
    for (const c of w.cats) {
      w.byId.set(c.id, c);
      // Paths are not persisted; anyone mid-journey simply decides afresh.
      if (c.act.phase === TRAVEL || !c.act) c.act = newAct('idle', w.t);
      c.act.path = null;
    }
    w.departed = save.departed;
    if (save.prey.length === w.prey.length) w.prey = save.prey;
    if (save.fish.length === w.fish.length) w.fish = save.fish;
    w.weather = save.weather;
    w.events = save.events;
    w.usedNames = new Set(save.usedNames);
    w.acc = save.acc;
    w.stats = save.stats;
    return w;
  }

  toSave(paused: boolean, now: number): SaveData {
    return {
      v: SAVE_VERSION, cfg: this.cfg, genVersion: GEN_VERSION, t: this.t, rng: this.rng.state, nextId: this.nextId,
      cats: this.cats.map((c) => ({ ...c, act: { ...c.act, path: null } })),
      departed: this.departed, prey: this.prey, fish: this.fish, weather: this.weather, events: this.events,
      usedNames: [...this.usedNames], paused, lastReal: now, acc: this.acc, stats: this.stats,
    };
  }

  meta(now: number): WorldMeta {
    return {
      id: this.cfg.id, name: this.cfg.name, presetId: this.cfg.presetId, seed: this.cfg.seed,
      createdAt: this.cfg.createdAt, lastSaved: now, t: this.t, population: this.cats.length,
      swatches: this.cats.slice(0, 12).map((c) => phenotype(c.genome, c.sex).swatch),
    };
  }

  // ------------------------------------------------------------------ cats

  private makeCat(o: {
    name: string; sex: Cat['sex']; genome: Cat['genome']; traits: Cat['traits']; age: number;
    x: number; z: number; mother: number; father: number; gen: number;
  }): Cat {
    const rng = this.rng;
    const lifespan = clamp(15 + rng.gauss() * 1.5, 12, 18) * YEAR;
    const c: Cat = {
      id: this.nextId++, name: o.name, sex: o.sex, birth: this.t - o.age, lifespan: Math.max(lifespan, o.age + 2 * YEAR),
      genome: o.genome, traits: o.traits,
      needs: { hunger: rng.range(0.6, 0.95), thirst: rng.range(0.6, 0.95), energy: rng.range(0.6, 1), comfort: rng.range(0.6, 1), social: rng.range(0.5, 0.9) },
      x: o.x, z: o.z, heading: rng.range(0, Math.PI * 2),
      act: newAct('idle', this.t, rng.range(10, 120)),
      mother: o.mother, father: o.father, children: [], mates: [], rel: {}, spots: [], memories: [],
      pregnant: null, nest: null, lastLitter: -1e12, stage: stageOf(o.age), fishLover: rng.next(), lastExplore: this.t,
      passing: false, catches: 0, gen: o.gen,
    };
    this.cats.push(c);
    this.byId.set(c.id, c);
    this.rosterDirty = true;
    return c;
  }

  relOf(a: Cat, b: Cat): Relation {
    return (a.rel[b.id] ??= { aff: 0.08, n: 0, last: this.t });
  }

  remember(c: Cat, m: Memory) {
    c.memories.push(m);
    if (c.memories.length > 28) {
      let drop = 0, low = 99;
      for (let i = 0; i < c.memories.length - 4; i++) {
        const wgt = MEMORY_WEIGHT[c.memories[i].k];
        if (wgt < low) { low = wgt; drop = i; }
      }
      c.memories.splice(drop, 1);
    }
  }

  event(k: EventKind, cats: number[], w: number, extra: { n?: number; p?: string } = {}) {
    const e: WorldEvent = { t: this.t, k, cats, w, ...extra };
    this.events.push(e);
    this.fresh.push(e);
    if (this.events.length > 500) {
      const i = this.events.findIndex((x) => x.w <= 1);
      this.events.splice(i >= 0 ? i : 0, 1);
    }
  }

  private isKin(a: Cat, b: Cat): boolean {
    if (a.mother === b.id || a.father === b.id || b.mother === a.id || b.father === a.id) return true;
    return (a.mother !== 0 && a.mother === b.mother) || (a.father !== 0 && a.father === b.father);
  }

  private fertile(c: Cat): boolean {
    const y = (this.t - c.birth) / YEAR;
    return c.sex === 'F' ? y >= 1.2 && y < 9 && !c.pregnant && this.t - c.lastLitter > 200 * DAY : y >= 1.2 && y < 14;
  }

  /** Relationship gain from time spent together; friendships, pair bonds and kittens follow from it. */
  socialOutcome(a: Cat, b: Cat, scale: number) {
    const rng = this.rng;
    const ra = this.relOf(a, b), rb = this.relOf(b, a);
    const ta = a.traits, tb = b.traits;
    const compat = 1 - (Math.abs(ta.social - tb.social) + Math.abs(ta.playful - tb.playful) + Math.abs(ta.calm - tb.calm)) / 3;
    const base = (0.025 + 0.05 * compat) * scale * (ra.kin ? 1.2 : 1);
    ra.aff = Math.min(1, ra.aff + base * rng.range(0.7, 1.3));
    rb.aff = Math.min(1, rb.aff + base * rng.range(0.7, 1.3));
    ra.n++; rb.n++;
    ra.last = rb.last = this.t;
    if (!ra.friend && !ra.kin && ra.aff > 0.5 && rb.aff > 0.5) {
      ra.friend = rb.friend = true;
      this.event('friends', [a.id, b.id], 2);
      this.remember(a, { t: this.t, k: 'friend', o: b.id });
      this.remember(b, { t: this.t, k: 'friend', o: a.id });
    }
    if (a.sex !== b.sex && this.fertile(a) && this.fertile(b) && !this.isKin(a, b) && ra.aff > 0.42 && rb.aff > 0.42) {
      if (!ra.mate) {
        ra.mate = rb.mate = true;
        a.mates.push(b.id);
        b.mates.push(a.id);
        this.event('mates', [a.id, b.id], 2);
        this.remember(a, { t: this.t, k: 'mate', o: b.id });
        this.remember(b, { t: this.t, k: 'mate', o: a.id });
      }
      // Births slow as the island fills and stop at the configured ceiling.
      const pop = this.cats.length;
      let pending = 0;
      for (const c of this.cats) if (c.pregnant) pending += c.pregnant.n;
      const room = this.cfg.capacity - pop - pending;
      if (room >= 1) {
        let p = 0.55 * Math.pow(room / this.cfg.capacity, 0.6);
        if (pop < 6) p = Math.min(0.9, p * 1.6);
        if (rng.chance(p)) {
          const f = a.sex === 'F' ? a : b, m = a.sex === 'F' ? b : a;
          f.pregnant = { due: this.t + rng.range(61, 66) * DAY, father: m.id, n: Math.min(room, 1 + rng.weighted([2, 4, 3, 1])) };
        }
      }
    }
  }

  private birth(mother: Cat) {
    const p = mother.pregnant!;
    mother.pregnant = null;
    mother.lastLitter = this.t;
    const father = this.byId.get(p.father);
    const fatherRec = father ?? this.departed.find((d) => d.id === p.father);
    const n = Math.min(p.n, this.cfg.capacity - this.cats.length);
    if (n <= 0 || !fatherRec) return;
    const kittens: Cat[] = [];
    const ms = sizeAt(this.t - mother.birth, mother.genome.size) * CAT_SCALE;
    const fx = Math.sin(mother.heading), fz = Math.cos(mother.heading);
    let side = this.rng.chance(0.5) ? 1 : -1;
    if (!this.nav.walkableAt(mother.x + fz * side * 0.45, mother.z - fx * side * 0.45)) side = -side;
    const rx = fz * side, rz = -fx * side;
    for (let i = 0; i < n; i++) {
      const sex = this.rng.chance(0.5) ? 'F' : 'M';
      const k = this.makeCat({
        name: pickName(this.rng, this.usedNames), sex,
        genome: breed(mother.genome, fatherRec.genome, sex, this.rng),
        traits: inheritTraits(mother.traits, fatherRec.traits, this.rng),
        age: 0, x: mother.x, z: mother.z,
        mother: mother.id, father: p.father, gen: Math.max(mother.gen, fatherRec.gen) + 1,
      });
      // Newborns lie in a row along one flank, heads toward their mother, touching her but not inside her.
      const ks = sizeAt(0, k.genome.size) * CAT_SCALE;
      const off = BODY_R * ms + (BODY_AT[2] + BODY_R) * ks + 0.01, along = (i - (n - 1) / 2) * (2 * BODY_R * ks + 0.02) + 0.05 * ms;
      const kx = mother.x + fx * along + rx * off, kz = mother.z + fz * along + rz * off;
      if (this.nav.walkableAt(kx, kz)) { k.x = kx; k.z = kz; k.heading = Math.atan2(-rx, -rz); }
      else { k.x = mother.x + this.rng.range(-0.4, 0.4); k.z = mother.z + this.rng.range(-0.4, 0.4); }
      k.needs = { hunger: 0.9, thirst: 0.9, energy: 0.6, comfort: 1, social: 0.9 };
      k.act = newAct('sleep', this.t, this.rng.range(1, 3) * HOUR);
      k.act.anim = ANIM.sleep;
      this.remember(k, { t: this.t, k: 'born', p: placeName(this.isl, k.x, k.z), o: mother.id });
      const rm = this.relOf(k, mother); rm.aff = 0.7; rm.kin = 'mother';
      const rk = this.relOf(mother, k); rk.aff = 0.7; rk.kin = 'child';
      mother.children.push(k.id);
      if (father) {
        const rf = this.relOf(k, father); rf.aff = 0.25; rf.kin = 'father';
        const rc = this.relOf(father, k); rc.aff = 0.3; rc.kin = 'child';
        father.children.push(k.id);
      } else {
        const d = this.departed.find((x) => x.id === p.father);
        d?.children.push(k.id);
      }
      kittens.push(k);
    }
    for (const a of kittens) for (const b of kittens) if (a !== b) { const r = this.relOf(a, b); r.aff = 0.45; r.kin = 'sibling'; }
    for (const older of this.cats) {
      if (kittens.includes(older) || (older.mother !== mother.id && (older.father !== p.father || !p.father))) continue;
      for (const k of kittens) {
        this.relOf(older, k).kin = 'sibling';
        this.relOf(k, older).kin = 'sibling';
      }
      this.remember(older, { t: this.t, k: 'sibling', n: kittens.length });
    }
    this.remember(mother, { t: this.t, k: 'kittens', n: kittens.length, o: p.father });
    if (father) this.remember(father, { t: this.t, k: 'kittens', n: kittens.length, o: mother.id });
    this.stats.births += kittens.length;
    // She stays with them for their first days, here if she had not picked a nest (as during catch-up).
    mother.nest = { x: mother.x, z: mother.z, until: this.t + NEST_STAY };
    mother.act = newAct('nest', this.t, this.rng.range(1, 2) * HOUR);
    mother.act.anim = ANIM.loaf;
    this.event('birth', [mother.id, p.father, ...kittens.map((k) => k.id)], 3, { n: kittens.length, p: placeName(this.isl, mother.x, mother.z) });
  }

  /** A natural, peaceful passing. Family links persist through the departed record. */
  die(c: Cat) {
    const i = this.cats.indexOf(c);
    if (i < 0) return;
    this.cats.splice(i, 1);
    this.byId.delete(c.id);
    const place = placeName(this.isl, c.x, c.z);
    this.departed.push({
      id: c.id, name: c.name, sex: c.sex, birth: c.birth, death: this.t, genome: c.genome, traits: c.traits,
      mother: c.mother, father: c.father, children: c.children, mates: c.mates, memories: c.memories.slice(-12), gen: c.gen, place,
    });
    for (const o of this.cats) {
      const r = o.rel[c.id];
      if (r && (r.aff > 0.45 || r.kin || r.mate)) this.remember(o, { t: this.t, k: 'loss', o: c.id });
      if (o.act.partner === c.id) o.act.partner = 0;
    }
    this.stats.deaths++;
    this.rosterDirty = true;
    this.event('death', [c.id], 3, { n: Math.floor((this.t - c.birth) / YEAR), p: place });
  }

  /** Hunting and fishing draw on aggregate stocks. Returns true when the cat catches a meal. */
  tryCatch(c: Cat): boolean {
    const a = c.act;
    const stock = a.fishing ? this.fish : this.prey;
    const i = a.res;
    const frac = stock[i] / this.stockCap;
    const skill = c.stage === 'adult' ? 0.15 : c.stage === 'elder' ? 0.1 : 0;
    // Safety floor: nobody goes hungry for long — a third attempt always succeeds.
    if (a.fails < 2 && !this.rng.chance(0.3 + 0.5 * frac + skill)) return false;
    if (stock[i] > this.stockFloor + 1) { stock[i] -= 1; a.meal = 0.8; }
    else a.meal = 0.55; // slim pickings: a small forage that does not deplete the stock further
    return true;
  }

  noteCatch(c: Cat) {
    c.catches++;
    if (c.catches === 1 && c.gen > 1) {
      this.remember(c, { t: this.t, k: 'firstCatch', p: placeName(this.isl, c.x, c.z) });
      this.event('firstCatch', [c.id], 1);
    }
  }

  /** Spatial memory: places where good things happen become favourites. */
  reinforceSpot(c: Cat, kind: FavSpot['kind']) {
    let s = c.spots.find((q) => q.kind === kind && Math.hypot(q.x - c.x, q.z - c.z) < 6);
    if (!s) {
      s = { x: c.x, z: c.z, w: 0, kind, label: placeName(this.isl, c.x, c.z) };
      c.spots.push(s);
      if (c.spots.length > 8) {
        let lo = 0;
        for (let i = 1; i < c.spots.length - 1; i++) if (c.spots[i].w < c.spots[lo].w) lo = i;
        c.spots.splice(lo, 1);
      }
    }
    s.w += 1;
    if (s.w === 6) {
      this.remember(c, { t: this.t, k: 'favorite', p: s.label, n: kind === 'rest' ? 0 : kind === 'vista' ? 1 : 2 });
      this.event('favorite', [c.id], 1, { p: s.label });
    }
  }

  // ------------------------------------------------------------------ ticks

  private ecoTick(dt: number) {
    // Logistic regrowth with a small constant inflow; total supply comfortably exceeds demand.
    const days = dt / DAY;
    const K = this.stockCap;
    for (const stock of [this.prey, this.fish]) {
      for (let i = 0; i < stock.length; i++) {
        const s = stock[i];
        stock[i] = clamp(s + (2.3 * s * (1 - s / K) + 0.5) * days, this.stockFloor, K);
      }
    }
  }

  private weatherTick(dt: number) {
    const happened = stepWeather(this.weather, this.t, dt, this.rng, this.preset);
    if (!happened) return;
    this.event(happened, [], 1);
    const light = daylight(hourOf(this.t), this.preset.atmo.latitude);
    for (const c of this.cats) {
      const awake = c.act.kind !== 'sleep';
      if (awake && this.rng.chance(happened === 'rainbow' ? 0.25 : 0.2 * (1 - light))) {
        this.remember(c, { t: this.t, k: happened, p: placeName(this.isl, c.x, c.z) });
      }
    }
  }

  private lifeTick(dt: number) {
    for (const c of [...this.cats]) {
      const age = this.t - c.birth;
      const st = stageOf(age);
      if (st !== c.stage) {
        c.stage = st;
        this.rosterDirty = true;
        if (st === 'adult') { this.remember(c, { t: this.t, k: 'grewUp' }); this.event('grewUp', [c.id], 2); }
        if (st === 'elder') { this.remember(c, { t: this.t, k: 'elder' }); this.event('elder', [c.id], 1); }
      }
      if (c.pregnant && this.t >= c.pregnant.due) {
        // She gives birth once settled in her nest; if something keeps her from it, it happens where she is.
        const a = c.act, nest = c.nest;
        const settled = !nest || ((a.kind === 'nest' || a.kind === 'sleep') && a.phase !== TRAVEL && Math.hypot(c.x - nest.x, c.z - nest.z) < 1.5);
        if (settled || this.t >= c.pregnant.due + 8 * HOUR) this.birth(c);
      }
      if (age >= c.lifespan) {
        c.passing = true;
        if (age > c.lifespan + 12 * DAY) this.die(c);
      }
    }

    // Safeguard: if no viable pair remains, a wandering cat eventually finds the island.
    const pop = this.cats.length;
    let viable = false;
    if (pop > 0) {
      const fs = this.cats.filter((c) => c.sex === 'F' && (this.t - c.birth) / YEAR < 8.5);
      const ms = this.cats.filter((c) => c.sex === 'M' && (this.t - c.birth) / YEAR < 13.5);
      viable = fs.some((f) => f.pregnant || ms.some((m) => !this.isKin(f, m)));
    }
    if (!viable && pop < this.cfg.capacity) {
      this.acc.arrival += dt;
      if (this.acc.arrival > 45 * DAY) {
        this.acc.arrival = 0;
        const females = this.cats.filter((c) => c.sex === 'F' && (this.t - c.birth) / YEAR < 8.5).length;
        const sexes: Cat['sex'][] = pop === 0 ? ['F', 'M'] : [females === 0 ? 'F' : 'M'];
        for (const sex of sexes) this.arrive(sex);
      }
    } else this.acc.arrival = 0;

    this.acc.day += dt;
    if (this.acc.day >= DAY) {
      this.acc.day -= DAY;
      // Acquaintances drift apart slowly when they stop meeting; family and pair bonds hold.
      for (const c of this.cats) {
        for (const k in c.rel) {
          const r = c.rel[k];
          if (!r.kin && !r.mate && this.t - r.last > 20 * DAY) r.aff = Math.max(0.05, r.aff - 0.002);
        }
      }
    }
  }

  private arrive(sex: Cat['sex']) {
    const s = this.isl.fish.length ? this.rng.pick(this.isl.fish) : this.isl.spawn;
    const c = this.makeCat({
      name: pickName(this.rng, this.usedNames), sex, genome: randomGenome(this.rng, sex), traits: randomTraits(this.rng),
      age: this.rng.range(1.5, 3) * YEAR, x: s.x, z: s.z, mother: 0, father: 0, gen: 1,
    });
    this.remember(c, { t: this.t, k: 'arrived', p: placeName(this.isl, c.x, c.z) });
    this.event('arrival', [c.id], 3);
  }

  /** Fine-grained step: every cat acts. dt is island-seconds (a few seconds up to a minute). */
  step(dt: number) {
    this.t += dt;
    this.acc.eco += dt;
    if (this.acc.eco >= 60) {
      this.weatherTick(this.acc.eco);
      this.ecoTick(this.acc.eco);
      this.acc.eco = 0;
    }
    for (let i = this.cats.length - 1; i >= 0; i--) {
      const c = this.cats[i];
      if (c) tickCat(this, c, dt);
    }
    this.separate();
    this.acc.life += dt;
    if (this.acc.life >= 600) {
      this.lifeTick(this.acc.life);
      this.acc.life = 0;
    }
  }

  /**
   * Keep cats from passing through one another: they may touch, never overlap. A body is a row of
   * three circles from hindquarters to head, sized as the cat is drawn. Where circles of two cats
   * overlap, both cats are moved apart along the line between them, a cat on the move giving way
   * far more than one that is settled, with a sideways share so that two walkers slip past instead
   * of stopping nose to nose. One pass over every pair per step; a pair far apart costs two comparisons.
   */
  private separate() {
    const cats = this.cats, n = cats.length;
    this.bumped.clear();
    if (n < 2) return;
    if (this.body.length < n * 7) this.body = new Float32Array(n * 7 + 70);
    const b = this.body;
    for (let i = 0; i < n; i++) {
      const c = cats[i], s = sizeAt(this.t - c.birth, c.genome.size) * CAT_SCALE, o = i * 7;
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      for (let k = 0; k < 3; k++) { b[o + k * 2] = c.x + fx * BODY_AT[k] * s; b[o + k * 2 + 1] = c.z + fz * BODY_AT[k] * s; }
      b[o + 6] = BODY_R * s;
    }
    // Further passes, up to four, only while the last one moved somebody: for huddles of three or
    // more, where parting one pair can push a cat into another.
    for (let pass = 0, pushed = true; pass < 4 && pushed; pass++) {
      pushed = false;
      for (let i = 0; i < n - 1; i++) {
        const ci = cats[i], oi = i * 7;
        for (let j = i + 1; j < n; j++) {
          const cj = cats[j], oj = j * 7, rr = b[oi + 6] + b[oj + 6], reach = rr * BODY_REACH;
          if (Math.abs(ci.x - cj.x) > reach || Math.abs(ci.z - cj.z) > reach) continue;
          // Partners nuzzling are meant to touch heads: their front circles may meet.
          const heads = ci.act.kind === 'social' && ci.act.partner === cj.id && cj.act.partner === ci.id && ci.act.phase === PERFORM && cj.act.phase === PERFORM;
          // A few rounds per pair: parting the deepest circles can leave a shallower overlap elsewhere,
          // and a push along the middles (below) clears only part of an overlap per round.
          for (let round = 0; round < 5; round++) {
            let pen = 0, nx = 0, nz = 0;
            for (let p = 0; p < 6; p += 2) for (let q = 0; q < 6; q += 2) {
              if (heads && p === 4 && q === 4) continue;
              const dx = b[oi + p] - b[oj + q], dz = b[oi + p + 1] - b[oj + q + 1];
              const d = Math.hypot(dx, dz), over = rr - d;
              if (over <= pen) continue;
              pen = over;
              if (d > 1e-4) { nx = dx / d; nz = dz / d; } else { nx = Math.cos(ci.id * 2.399); nz = Math.sin(ci.id * 2.399); }
            }
            if (pen <= 1e-4) break;
            // Bodies that have sunk deep can have circles past one another, which would pull them
            // together; whenever the circles disagree with the bodies, part the bodies' middles instead.
            const mx = b[oi + 2] - b[oj + 2], mz = b[oi + 3] - b[oj + 3], md = Math.hypot(mx, mz);
            if (md > 1e-4 && (nx * mx + nz * mz) / md < 0.3) { nx = mx / md; nz = mz / md; }
            this.bumped.add(ci.id);
            this.bumped.add(cj.id);
            const mi = ci.act.moving, mj = cj.act.moving;
            // Slanting the push lets walkers slide by; it is lengthened so the bodies still fully part.
            if ((mi || mj) && round === 0) { const tx = -nz, tz = nx; nx += tx * 0.6; nz += tz * 0.6; const l = Math.hypot(nx, nz); nx /= l; nz /= l; pen *= l; }
            const wi = mi ? 1 : 0.15, wj = mj ? 1 : 0.15;
            let si = (pen * wi) / (wi + wj), sj = pen - si;
            // A cat takes its share only if that keeps it on ground it can stand on; otherwise the other takes it all.
            const okI = this.nav.walkableAt(ci.x + nx * si, ci.z + nz * si), okJ = this.nav.walkableAt(cj.x - nx * sj, cj.z - nz * sj);
            if (!okI) { si = 0; sj = okJ && this.nav.walkableAt(cj.x - nx * pen, cj.z - nz * pen) ? pen : okJ ? sj : 0; }
            else if (!okJ) { sj = 0; if (this.nav.walkableAt(ci.x + nx * pen, ci.z + nz * pen)) si = pen; }
            if (si === 0 && sj === 0) break;
            pushed = true;
            ci.x += nx * si; ci.z += nz * si;
            cj.x -= nx * sj; cj.z -= nz * sj;
            for (let k = 0; k < 6; k += 2) { b[oi + k] += nx * si; b[oi + k + 1] += nz * si; b[oj + k] -= nx * sj; b[oj + k + 1] -= nz * sj; }
          }
        }
      }
    }
  }

  /**
   * Coarse catch-up for time spent away. Keeps individuals, relationships, resources, births,
   * deaths and important memories consistent without replaying every movement.
   */
  coarse(total: number) {
    const rng = this.rng;
    const lat = this.preset.atmo.latitude;
    let left = total;
    while (left > 0) {
      const dt = Math.min(HOUR, left);
      left -= dt;
      this.t += dt;
      const h = dt / HOUR;
      this.weatherTick(dt);
      this.ecoTick(dt);
      const light = daylight(hourOf(this.t), lat);
      for (const c of [...this.cats]) {
        if (!this.byId.has(c.id)) continue;
        if (c.stage !== 'kitten' && rng.chance((h * 2.2) / 24)) {
          const fishing = rng.chance(c.fishLover) && this.fish.length > 0;
          const stock = fishing ? this.fish : this.prey;
          if (stock.length) {
            const i = rng.int(0, stock.length - 1);
            if (stock[i] > this.stockFloor + 1) stock[i] -= 1;
            c.x = (fishing ? this.isl.fish : this.isl.prey)[i].x;
            c.z = (fishing ? this.isl.fish : this.isl.prey)[i].z;
            this.noteCatch(c);
          }
        }
        if (this.cats.length > 1 && rng.chance(h * 0.1 * (light > 0.3 ? 1 : 0.35) * (0.5 + c.traits.social))) {
          const others = this.cats.filter((o) => o !== c);
          const o = others[rng.weighted(others.map((q) => 0.15 + (c.rel[q.id]?.aff ?? 0.08)))];
          this.socialOutcome(c, o, 1);
        }
        if (rng.chance(h * 0.05)) {
          const favs = c.spots.filter((s) => s.kind !== 'play');
          if (favs.length && rng.chance(0.75)) { const s = rng.pick(favs); c.x = s.x; c.z = s.z; this.reinforceSpot(c, s.kind); }
          else if (this.isl.shelters.length) { const s = rng.pick(this.isl.shelters); c.x = s.x; c.z = s.z; this.reinforceSpot(c, 'rest'); }
        }
        if (c.passing && light < 0.5 && rng.chance(0.3 * h)) this.die(c);
      }
      this.lifeTick(dt);
    }
    // Wake everyone somewhere sensible, with ordinary, comfortable needs.
    for (const c of this.cats) {
      const mother = c.stage === 'kitten' ? this.byId.get(c.mother) : undefined;
      const favs = c.spots.filter((s) => s.kind === 'rest');
      const s = mother ?? (favs.length ? rng.pick(favs) : this.isl.shelters.length ? rng.pick(this.isl.shelters) : this.isl.spawn);
      const o = this.nav.nearest(s.x + rng.range(-1.5, 1.5), s.z + rng.range(-1.5, 1.5));
      if (o >= 0) { c.x = this.nav.x(o); c.z = this.nav.z(o); }
      c.needs = { hunger: rng.range(0.45, 0.9), thirst: rng.range(0.45, 0.9), energy: rng.range(0.4, 0.95), comfort: rng.range(0.6, 1), social: rng.range(0.4, 0.9) };
      c.act = newAct('idle', this.t, rng.range(5, 90));
    }
    for (let k = 0; k < 6; k++) this.separate();   // nobody wakes inside anybody else
    this.rosterDirty = true;
  }

  /** Advance by any amount of island time, choosing coarse or fine simulation as appropriate. */
  advance(seconds: number, fineStep = 5) {
    if (seconds > 1800) {
      this.coarse(seconds - 300);
      seconds = 300;
    }
    while (seconds > 0) {
      const dt = Math.min(fineStep, seconds);
      this.step(dt);
      seconds -= dt;
    }
  }

  /** Give every idle cat its first decision (used right after creation). */
  wake() {
    for (const c of this.cats) if (c.act.kind === 'idle' && this.t >= c.act.until) choose(this, c);
  }

  // ------------------------------------------------------------------ views for the UI

  snapshot(): Float32Array {
    const out = new Float32Array(this.cats.length * SNAP_STRIDE);
    for (let i = 0; i < this.cats.length; i++) {
      const c = this.cats[i], o = i * SNAP_STRIDE;
      out[o] = c.id;
      out[o + 1] = c.x;
      out[o + 2] = c.z;
      out[o + 3] = c.heading;
      out[o + 4] = c.act.anim;
      out[o + 5] = sizeAt(this.t - c.birth, c.genome.size);
      out[o + 6] = (c.act.moving ? 1 : 0) | (c.act.run ? 2 : 0) | (c.pregnant ? 4 : 0) | (c.nest && !c.pregnant && this.t < c.nest.until ? 8 : 0);
      out[o + 7] = c.needs.energy;
    }
    return out;
  }

  roster(): RosterEntry[] {
    const live: RosterEntry[] = this.cats.map((c) => ({
      id: c.id, name: c.name, sex: c.sex, genome: c.genome, birth: c.birth, stage: c.stage,
      mother: c.mother, father: c.father, alive: true, death: 0, gen: c.gen, activity: activityText(this, c),
    }));
    const gone: RosterEntry[] = this.departed.map((d) => ({
      id: d.id, name: d.name, sex: d.sex, genome: d.genome, birth: d.birth, stage: stageOf(d.death - d.birth),
      mother: d.mother, father: d.father, alive: false, death: d.death, gen: d.gen, activity: '',
    }));
    return [...live, ...gone];
  }

  profile(id: number): CatProfile | null {
    const c = this.byId.get(id);
    if (c) {
      const relations = Object.entries(c.rel)
        .map(([k, r]) => ({ id: Number(k), aff: r.aff, friend: !!r.friend, mate: !!r.mate, kin: r.kin ?? '' }))
        .filter((r) => r.aff > 0.2 || r.kin || r.mate)
        .sort((a, b) => b.aff - a.aff)
        .slice(0, 14);
      return {
        id, alive: true, name: c.name, sex: c.sex, genome: c.genome, traits: c.traits, birth: c.birth, death: 0,
        lifespanStage: c.stage, needs: { ...c.needs }, activity: activityText(this, c), place: placeName(this.isl, c.x, c.z),
        mother: c.mother, father: c.father, children: c.children, mates: c.mates, relations,
        spots: [...c.spots].sort((a, b) => b.w - a.w).slice(0, 4).filter((s) => s.w >= 3).map((s) => ({ label: s.label, kind: s.kind, w: s.w })),
        memories: c.memories, pregnant: !!c.pregnant, gen: c.gen, catches: c.catches,
      };
    }
    const d = this.departed.find((x) => x.id === id);
    if (!d) return null;
    return {
      id, alive: false, name: d.name, sex: d.sex, genome: d.genome, traits: d.traits, birth: d.birth, death: d.death,
      lifespanStage: stageOf(d.death - d.birth), needs: null, activity: '', place: d.place,
      mother: d.mother, father: d.father, children: d.children, mates: d.mates, relations: [], spots: [],
      memories: d.memories, pregnant: false, gen: d.gen, catches: 0,
    };
  }
}

/** Sensible random founders: balanced sexes, mixed young-adult ages, varied coats. */
export function randomFounders(count: number, seed: string): FounderSpec[] {
  const rng = new Rng(hashString(`founders|${seed}|${count}`));
  const used = new Set<string>();
  const out: FounderSpec[] = [];
  for (let i = 0; i < count; i++) {
    const sex = i % 2 === 0 ? 'F' : 'M';
    out.push({ name: pickName(rng, used), sex, genome: randomGenome(rng, sex), traits: randomTraits(rng), ageYears: clamp01(rng.next()) * 3 + 1.4 });
  }
  return out;
}
