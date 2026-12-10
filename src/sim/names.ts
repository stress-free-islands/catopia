import type { Rng } from './rng';

export const CAT_NAMES = [
  'Mochi', 'Miso', 'Tama', 'Kuro', 'Sora', 'Yuki', 'Hana', 'Nori', 'Kiki', 'Momo',
  'Luna', 'Olive', 'Pepper', 'Willow', 'Hazel', 'Juniper', 'Clover', 'Poppy', 'Maple', 'Fern',
  'Biscuit', 'Pumpkin', 'Ginger', 'Sesame', 'Peanut', 'Waffle', 'Nutmeg', 'Honey', 'Basil', 'Saffron',
  'Shadow', 'Smokey', 'Ash', 'Ember', 'Storm', 'Misty', 'Dusk', 'Echo', 'Onyx', 'Pearl',
  'Oscar', 'Felix', 'Milo', 'Otis', 'Jasper', 'Simba', 'Leo', 'Toby', 'Finn', 'Gus',
  'Cleo', 'Nala', 'Bella', 'Daisy', 'Ruby', 'Stella', 'Zoe', 'Lily', 'Rosie', 'Minnie',
  'Coral', 'Reef', 'Tide', 'Pebble', 'Driftwood', 'Marina', 'Kai', 'Moana', 'Lani', 'Koa',
  'Sakura', 'Ume', 'Kaede', 'Sumi', 'Rin', 'Aki', 'Haru', 'Natsu', 'Fuyu', 'Tsuki',
  'Bjorn', 'Freya', 'Odin', 'Saga', 'Loki', 'Astrid', 'Nils', 'Runa', 'Ylva', 'Thistle',
  'Bramble', 'Heather', 'Sorrel', 'Tansy', 'Yarrow', 'Rowan', 'Aster', 'Briar', 'Linden', 'Sage',
  'Pip', 'Dot', 'Bean', 'Fig', 'Plum', 'Kiwi', 'Mango', 'Papaya', 'Coco', 'Lychee',
  'Atlas', 'Comet', 'Nova', 'Orion', 'Vega', 'Lyra', 'Juno', 'Io', 'Rhea', 'Titan',
];

export function pickName(rng: Rng, used: Set<string>): string {
  for (let i = 0; i < 40; i++) {
    const n = CAT_NAMES[Math.floor(rng.next() * CAT_NAMES.length)];
    if (!used.has(n)) { used.add(n); return n; }
  }
  for (let gen = 2; gen < 50; gen++) {
    const base = CAT_NAMES[Math.floor(rng.next() * CAT_NAMES.length)];
    const n = `${base} ${toRoman(gen)}`;
    if (!used.has(n)) { used.add(n); return n; }
  }
  const n = `Cat ${used.size + 1}`;
  used.add(n);
  return n;
}

function toRoman(n: number): string {
  const map: [number, string][] = [[40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of map) while (n >= v) { out += s; n -= v; }
  return out;
}
