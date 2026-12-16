import { expect, test } from 'vitest';
import { catGeometry, DETAIL } from '../src/render/catModel';
import { randomGenome } from '../src/sim/genetics';
import { Rng } from '../src/sim/rng';

for (const detail of Object.values(DETAIL)) {
  test(`the torso and four legs form a closed surface at detail ${detail}`, () => {
    const geometry = catGeometry(randomGenome(new Rng(11), 'F'), 'F', detail);
    const index = geometry.index!.array;
    const edges = new Map<number, number[]>();
    for (let i = 0; i < index.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const a = index[i + k], b = index[i + (k + 1) % 3];
        if (!edges.has(a)) edges.set(a, []);
        edges.get(a)!.push(b);
      }
    }
    // The first vertex is on the rump. Follow only its connected component.
    const seen = new Set([0]);
    const wrists = new Set<string>();
    const pos = geometry.getAttribute('position');
    for (const a of seen) {
      if (pos.getY(a) < 0.04) wrists.add([Math.sign(pos.getX(a)), Math.sign(pos.getZ(a))].join());
      for (const b of edges.get(a)!) {
        if (edges.get(b)!.filter(v => v === a).length !== 1) throw Error(`unpaired edge ${a} to ${b}`);
        seen.add(b);
      }
    }
    expect(wrists.size).toBe(4);
    geometry.dispose();
  });
}
