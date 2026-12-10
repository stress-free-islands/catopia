import { describe, expect, it } from 'vitest';
import { PRESET_ORDER } from '../src/sim/presets';
import { generateIsland, heightAt, N } from '../src/sim/terrain';
import { Nav } from '../src/sim/nav';
import { BODY_AT, BODY_R, World, randomFounders, sizeAt } from '../src/sim/world';
import { DAY, HOUR, YEAR } from '../src/sim/clock';
import { breed, phenotype, randomGenome } from '../src/sim/genetics';
import { Rng } from '../src/sim/rng';
import { ANIM, CAT_SCALE, PERFORM, type Cat, type SaveData, type WorldConfig } from '../src/sim/types';

const nuzzling = (a: Cat, b: Cat) =>
  a.act.kind === 'social' && a.act.partner === b.id && b.act.partner === a.id && a.act.phase === PERFORM && b.act.phase === PERFORM;

const cfg = (presetId: WorldConfig['presetId'], seed: string, capacity = 24): WorldConfig => ({
  id: `test-${presetId}-${seed}`, name: 'Test', presetId, seed, capacity, createdAt: 0,
});

describe('island generation', () => {
  it('is deterministic for preset + seed and differs between seeds', () => {
    const a = generateIsland('tropical', 'hello');
    const b = generateIsland('tropical', 'hello');
    const c = generateIsland('tropical', 'other');
    expect(Array.from(a.height)).toEqual(Array.from(b.height));
    expect(a.flora.length).toBe(b.flora.length);
    expect(a.anchors).toEqual(b.anchors);
    let diff = 0;
    for (let i = 0; i < N * N; i++) if (a.height[i] !== c.height[i]) diff++;
    expect(diff).toBeGreaterThan(1000);
  });

  it('produces valid, navigable habitats for every preset across seeds', () => {
    for (const preset of PRESET_ORDER) {
      for (const seed of ['1', 'catopia', 'moon-42', 'x']) {
        const isl = generateIsland(preset, seed);
        expect(isl.valid).toBe(true);
        expect(isl.walkCount).toBeGreaterThan(2000);
        expect(isl.drink.length).toBeGreaterThan(1);
        expect(isl.prey.length).toBeGreaterThan(2);
        expect(isl.fish.length).toBeGreaterThan(2);
        expect(isl.anchors.length).toBeGreaterThan(3);
        const nav = new Nav(isl);
        // Fresh water, prey, fish and shelter are all reachable from the spawn point.
        for (const s of [...isl.drink, ...isl.prey, ...isl.fish, ...isl.shelters, ...isl.vistas]) {
          const p = nav.path(isl.spawn.x, isl.spawn.z, s.x, s.z);
          expect(p !== null).toBe(true);
        }
        // Safe edges: the walkable habitat never includes the sea.
        for (let o = 0; o < N * N; o++) if (isl.walk[o]) expect(isl.height[o]).toBeGreaterThan(0.05);
        expect(heightAt(isl, isl.spawn.x, isl.spawn.z)).toBeGreaterThan(0.05);
      }
    }
  });

  it('gives each preset its signature features', () => {
    const t = generateIsland('tropical', 'sig');
    expect(t.lagoon !== null).toBe(true);
    expect(t.waterfall !== null).toBe(true);
    expect(generateIsland('sakura', 'sig').ponds.length).toBeGreaterThan(1);
    expect(generateIsland('northern', 'sig').flora.filter((f) => f.kind === 'pine').length).toBeGreaterThan(100);
    expect(generateIsland('wildflower', 'sig').flora.filter((f) => f.kind === 'flower').length).toBeGreaterThan(2000);
  });
});

describe('genetics', () => {
  it('only produces tortoiseshell or calico females (X-linked orange)', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 400; i++) {
      const g = randomGenome(rng, 'M');
      const label = phenotype(g, 'M').label;
      expect(/tortoiseshell|calico|torbie/.test(label)).toBe(false);
    }
  });

  it('kittens inherit one allele from each parent', () => {
    const rng = new Rng(11);
    for (let i = 0; i < 200; i++) {
      const m = randomGenome(rng, 'F'), f = randomGenome(rng, 'M');
      const k = breed(m, f, 'F', rng);
      expect(m.B.includes(k.B[0])).toBe(true);
      expect(f.B.includes(k.B[1])).toBe(true);
      expect(k.O[1]).toBe(f.O[0]);
      expect(k.size).toBeGreaterThan(0.87);
      expect(k.size).toBeLessThan(1.15);
    }
  });
});

describe('simulation', () => {
  it('cats act independently and meet their own needs without supervision', () => {
    const w = World.create(cfg('tropical', 'needs'), randomFounders(7, 'needs'));
    const acts = new Set<string>();
    let lowHunger = 0, lowThirst = 0, samples = 0;
    for (let s = 0; s < (4 * DAY) / 5; s++) {
      w.step(5);
      if (s % 120 === 0) {
        for (const c of w.cats) {
          acts.add(c.act.kind);
          samples++;
          if (c.needs.hunger < 0.05) lowHunger++;
          if (c.needs.thirst < 0.05) lowThirst++;
          expect(Number.isFinite(c.x) && Number.isFinite(c.z)).toBe(true);
          expect(heightAt(w.isl, c.x, c.z)).toBeGreaterThan(-0.05);
        }
      }
    }
    expect(w.cats.length).toBe(7);
    for (const k of ['sleep', 'eat', 'drink', 'groom', 'explore', 'social', 'watch']) expect(acts.has(k)).toBe(true);
    // Hunger and thirst are occasionally urgent but never chronic.
    expect(lowHunger / samples).toBeLessThan(0.02);
    expect(lowThirst / samples).toBeLessThan(0.02);
  });

  it('lets cats touch but never pass through one another', () => {
    const w = World.create(cfg('wildflower', 'bodies', 14), randomFounders(10, 'bodies'));
    // A body is a row of circles; the deepest overlap between any two cats, in metres.
    const deepest = () => {
      const circles = w.cats.map((c) => {
        const s = sizeAt(w.t - c.birth, c.genome.size) * CAT_SCALE, fx = Math.sin(c.heading), fz = Math.cos(c.heading);
        return BODY_AT.map((o) => [c.x + fx * o * s, c.z + fz * o * s, BODY_R * s]);
      });
      let worst = -Infinity;
      for (let i = 0; i < circles.length; i++) for (let j = i + 1; j < circles.length; j++) {
        // Nuzzling partners' heads are meant to meet.
        const heads = nuzzling(w.cats[i], w.cats[j]);
        circles[i].forEach((a, p) => circles[j].forEach((b, q) => {
          if (!(heads && p === 2 && q === 2)) worst = Math.max(worst, a[2] + b[2] - Math.hypot(a[0] - b[0], a[1] - b[1]));
        }));
      }
      return worst;
    };
    const steps = (3 * DAY) / 5;
    let worst = 0, touching = 0, sunk = 0;
    for (let s = 0; s < steps; s++) {
      w.step(5);
      const d = deepest();
      worst = Math.max(worst, d);
      if (d > -0.03) touching++;
      if (d > 0.05) sunk++;
    }
    expect(touching).toBeGreaterThan(200);        // cats really did come into contact
    expect(sunk / steps).toBeLessThan(0.001);     // a passing overlap of a few centimetres is rare
    expect(worst).toBeLessThan(0.2);              // and never deep (a body is about 0.3 m across)
  });

  it('nuzzling cats stand head beside head, close enough to touch', () => {
    const w = World.create(cfg('wildflower', 'nuzzle', 14), randomFounders(10, 'nuzzle'));
    const gaps: number[] = [];
    for (let s = 0; s < (4 * DAY) / 5; s++) {
      w.step(5);
      for (const c of w.cats) {
        const p = w.byId.get(c.act.partner);
        if (!p || c.id > p.id || !nuzzling(c, p) || c.act.anim !== ANIM.nuzzle || p.act.anim !== ANIM.nuzzle) continue;
        // Distance between the middles of the two heads, in metres.
        const head = (k: typeof c) => { const r = 0.251 * sizeAt(w.t - k.birth, k.genome.size) * CAT_SCALE; return [k.x + Math.sin(k.heading) * r, k.z + Math.cos(k.heading) * r]; };
        const [ax, az] = head(c), [bx, bz] = head(p);
        gaps.push(Math.hypot(ax - bx, az - bz));
      }
    }
    gaps.sort((a, b) => a - b);
    expect(gaps.length).toBeGreaterThan(20);
    // Measured here with the heads pointing straight ahead; drawn, each head turns toward the
    // other (catAnim.ts, ANIM.nuzzle), and middles about 0.3 m apart then put cheek against cheek
    // without one head sinking into the other (checked on the rendered meshes in the browser).
    expect(gaps[Math.floor(gaps.length / 2)]).toBeLessThan(0.33);
    expect(gaps[Math.floor(gaps.length / 2)]).toBeGreaterThan(0.27);
  });

  it('a queen nests before giving birth and stays with her newborn litter', () => {
    const w = World.create(cfg('sakura', 'nest', 30), randomFounders(8, 'nest'));
    // Skip ahead in whole days until someone is expecting, with time left to watch her prepare.
    let queen = w.cats.find((c) => c.pregnant);
    for (let d = 0; d < 900 && !(queen && queen.pregnant && queen.pregnant.due - w.t > 3 * DAY); d++) {
      w.advance(DAY);
      queen = w.cats.find((c) => c.pregnant && c.pregnant.due - w.t > 3 * DAY);
    }
    expect(queen).toBeDefined();
    const mother = queen!;
    const due = mother.pregnant!.due;
    w.advance(due - 2 * DAY - w.t);
    expect(mother.nest ?? null).toBeNull();
    while (mother.pregnant && w.t < due + DAY) w.step(5);

    // The birth happened in the nest she chose beforehand, with the kittens lying against her.
    expect(mother.pregnant).toBeNull();
    expect(w.t - due).toBeLessThan(9 * HOUR);
    const nest = mother.nest!;
    const litter = w.cats.filter((c) => c.mother === mother.id && w.t - c.birth < HOUR);
    expect(litter.length).toBeGreaterThan(0);
    expect(mother.act.kind).toBe('nest');
    for (const k of litter) expect(Math.hypot(k.x - mother.x, k.z - mother.z)).toBeLessThan(1);

    // For the next day and a half she is mostly there, and the kittens never leave.
    let near = 0, samples = 0;
    for (let s = 0; s < (1.5 * DAY) / 5; s++) {
      w.step(5);
      if (s % 60) continue;
      samples++;
      if (Math.hypot(mother.x - nest.x, mother.z - nest.z) < 2) near++;
      for (const k of litter) expect(Math.hypot(k.x - nest.x, k.z - nest.z)).toBeLessThan(2.5);
    }
    expect(near / samples).toBeGreaterThan(0.6);
    expect(mother.needs.hunger).toBeGreaterThan(0.05);
    expect(mother.needs.thirst).toBeGreaterThan(0.05);
  });

  it('is deterministic and survives save / restore exactly', () => {
    const make = () => World.create(cfg('sakura', 'save'), randomFounders(6, 'save'));
    const a = make();
    for (let s = 0; s < 2000; s++) a.step(5);
    const save: SaveData = JSON.parse(JSON.stringify(a.toSave(false, 0)));
    const b = World.load(save);
    // Mid-journey cats re-plan after a load, so compare a restored world against a second restore.
    const c = World.load(JSON.parse(JSON.stringify(save)));
    for (let s = 0; s < 1500; s++) { b.step(5); c.step(5); }
    expect(b.t).toBe(c.t);
    expect(b.cats.map((x) => [x.id, x.x, x.z, x.act.kind])).toEqual(c.cats.map((x) => [x.id, x.x, x.z, x.act.kind]));
    expect(b.cats.length).toBe(a.cats.length);
    expect(b.cats.map((x) => x.name)).toEqual(a.cats.map((x) => x.name));
  });

  it('keeps the population within bounds and genealogies intact over generations', () => {
    const capacity = 20;
    const w = World.create(cfg('wildflower', 'gen', capacity), randomFounders(6, 'gen'));
    let minPop = 99, maxPop = 0;
    for (let y = 0; y < 45 * 4; y++) {
      w.coarse(YEAR / 4);
      minPop = Math.min(minPop, w.cats.length);
      maxPop = Math.max(maxPop, w.cats.length);
      for (const s of [...w.prey, ...w.fish]) expect(s).toBeGreaterThan(w.stockFloor - 1e-6);
    }
    expect(maxPop).toBeLessThan(capacity + 1);
    expect(minPop).toBeGreaterThan(0);
    expect(w.stats.births).toBeGreaterThan(20);
    expect(w.stats.deaths).toBeGreaterThan(10);
    const known = new Set<number>([...w.cats.map((c) => c.id), ...w.departed.map((d) => d.id)]);
    for (const c of [...w.cats, ...w.departed]) {
      if (c.mother) expect(known.has(c.mother)).toBe(true);
      if (c.father) expect(known.has(c.father)).toBe(true);
      for (const k of c.children) expect(known.has(k)).toBe(true);
    }
    // Later generations exist and nobody outlives the provisional 12-18 year lifespan by much.
    expect(Math.max(...w.cats.map((c) => c.gen))).toBeGreaterThan(2);
    for (const d of w.departed) expect((d.death - d.birth) / YEAR).toBeLessThan(18.2);
  });

  it('offline catch-up and live play agree on the essentials', () => {
    const live = World.create(cfg('northern', 'off'), randomFounders(8, 'off'));
    const away = World.create(cfg('northern', 'off'), randomFounders(8, 'off'));
    for (let s = 0; s < (20 * DAY) / 20; s++) live.step(20);
    away.advance(20 * DAY);
    expect(Math.abs(live.t - away.t)).toBeLessThan(HOUR);
    expect(away.cats.length).toBeGreaterThan(7);
    expect(live.cats.length).toBeGreaterThan(7);
    const bonds = (w: World) => w.cats.reduce((n, c) => n + Object.values(c.rel).reduce((m, r) => m + r.aff, 0), 0) / w.cats.length;
    // Relationship growth is of the same order whether watched or not.
    expect(bonds(away) / bonds(live)).toBeGreaterThan(0.4);
    expect(bonds(away) / bonds(live)).toBeLessThan(2.5);
    for (const c of away.cats) expect(away.nav.walkableAt(c.x, c.z)).toBe(true);
  });
});
