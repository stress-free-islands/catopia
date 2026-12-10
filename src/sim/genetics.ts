/**
 * Simplified cat genetics. A handful of real coat genes (with dominance and an X-linked orange
 * gene, so tortoiseshell and calico cats are almost always female) plus a few blended numeric
 * traits. Appearance and personality are inherited with variation.
 */
import { Rng, clamp, clamp01 } from './rng';

export type Sex = 'F' | 'M';
type Pair = [number, number];

export interface Genome {
  B: Pair;      // 1 black, 0 chocolate (recessive)
  O: number[];  // X-linked: 1 orange. Two alleles for females, one for males
  D: Pair;      // 1 dense, 0 dilute (recessive): black->blue, orange->cream
  A: Pair;      // 1 agouti (tabby shows), 0 solid (recessive)
  T: Pair;      // 1 striped tabby, 0 spotted (recessive)
  S: Pair;      // white spotting, additive
  W: Pair;      // 1 dominant white (rare)
  C: Pair;      // 1 full colour, 0 colourpoint (recessive)
  L: Pair;      // 1 short hair, 0 long (recessive)
  eye: number;  // 0 amber .. 1 blue
  size: number; // ~0.88..1.14
  tail: number; // ~0.75..1.2
  ear: number;  // ~0.85..1.2
  mark: number; // 0..1 seed for the individual layout of markings
}

export interface Traits { curious: number; social: number; playful: number; calm: number; bold: number }

export interface Phenotype {
  ground: number;     // main coat colour
  mark: number;       // stripe / spot colour
  patch: number;      // second coat colour for tortoiseshell patches, -1 if none
  patchMark: number;
  tabby: 0 | 1 | 2;   // 0 solid, 1 striped, 2 spotted
  point: boolean;
  allWhite: boolean;
  white: number;      // 0..1 extent of white spotting
  long: boolean;
  eye: number;
  nose: number;
  swatch: number;     // representative colour for UI chips
  label: string;
}

const sum = (p: number[]) => p.reduce((a, b) => a + b, 0);
const allele = (rng: Rng, p: number) => (rng.next() < p ? 1 : 0);
const pair = (rng: Rng, p: number): Pair => [allele(rng, p), allele(rng, p)];

function mixHex(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}

const EYES: [number, number][] = [[0, 0xe0a030], [0.4, 0xc4c048], [0.7, 0x66b866], [1, 0x62aee0]];
function eyeColour(v: number): number {
  for (let i = 1; i < EYES.length; i++) {
    if (v <= EYES[i][0]) {
      const t = (v - EYES[i - 1][0]) / (EYES[i][0] - EYES[i - 1][0]);
      return mixHex(EYES[i - 1][1], EYES[i][1], t);
    }
  }
  return EYES[EYES.length - 1][1];
}

const WHITE = 0xf5f1e8;

export function phenotype(g: Genome, sex: Sex): Phenotype {
  const dilute = sum(g.D) === 0;
  const choc = sum(g.B) === 0;
  const agouti = sum(g.A) > 0;
  const point = sum(g.C) === 0;
  const long = sum(g.L) === 0;
  const allWhite = sum(g.W) > 0;
  const oCount = sum(g.O);
  const orange = sex === 'F' ? oCount === 2 : oCount >= 1;
  const tortie = sex === 'F' && oCount === 1;
  const sCount = sum(g.S);
  const white = sCount === 0 ? 0 : sCount === 1 ? 0.22 + g.mark * 0.3 : 0.6 + g.mark * 0.32;
  const spotted = sum(g.T) === 0;

  // Eumelanin (black-based) and phaeomelanin (orange-based) colour sets.
  const eu = choc
    ? dilute ? { name: 'lilac', solid: 0xb3a1a6, ground: 0xcfc1c3, mark: 0x9f8c92 } : { name: 'chocolate', solid: 0x5c3d2b, ground: 0xa27c58, mark: 0x5c3d2b }
    : dilute ? { name: 'blue', solid: 0x7f8997, ground: 0xabb2ba, mark: 0x6a7380 } : { name: 'black', solid: 0x2b2a2f, ground: 0x8d7556, mark: 0x2f2723 };
  const ph = dilute
    ? { name: 'cream', ground: 0xf1d7ab, mark: 0xdcb37f }
    : { name: 'ginger', ground: 0xe3974b, mark: 0xb96a2c };

  let ground: number, mark: number, patch = -1, patchMark = -1, tabby: 0 | 1 | 2 = 0, label: string;
  if (orange) {
    ground = ph.ground; mark = ph.mark; tabby = spotted ? 2 : 1;
    label = `${ph.name}${spotted ? ' spotted' : ''} tabby`;
  } else {
    if (agouti) {
      ground = eu.ground; mark = eu.mark; tabby = spotted ? 2 : 1;
      label = `${eu.name === 'black' ? 'brown' : eu.name}${spotted ? ' spotted' : ''} tabby`;
    } else {
      ground = eu.solid; mark = eu.solid;
      label = eu.name === 'blue' ? 'blue-grey' : eu.name;
    }
    if (tortie) {
      patch = ph.ground; patchMark = ph.mark;
      label = dilute ? 'blue-cream tortoiseshell' : agouti ? 'torbie' : 'tortoiseshell';
    }
  }

  let eye = eyeColour(g.eye);
  let nose = orange || dilute ? 0xe9a3a0 : 0x6a4a4a;
  let swatch = ground;
  if (point && !allWhite) {
    const pointName = orange ? (dilute ? 'cream' : 'flame') : tortie ? 'tortie' : eu.name === 'black' ? 'seal' : eu.name;
    label = `${pointName} point`;
    eye = 0x5fa8e6;
    swatch = mixHex(0xefe6d8, ground, 0.25);
  }
  if (allWhite) {
    label = 'white';
    eye = g.eye > 0.45 ? 0x62aee0 : eyeColour(g.eye);
    nose = 0xeeaaaa;
    swatch = WHITE;
  } else if (white > 0) {
    if (tortie && !point) label = dilute ? 'dilute calico' : 'calico';
    else if (label === 'black' && white < 0.58) label = 'tuxedo';
    else label = `${label} & white`;
    if (white > 0.4) nose = 0xe9a3a0;
  }
  if (long) label = `long-haired ${label}`;

  return { ground, mark, patch, patchMark, tabby, point: point && !allWhite, allWhite, white: allWhite ? 1 : white, long, eye, nose, swatch, label };
}

export function randomGenome(rng: Rng, sex: Sex): Genome {
  return {
    B: pair(rng, 0.75),
    O: sex === 'F' ? pair(rng, 0.3) : [allele(rng, 0.3)],
    D: pair(rng, 0.7),
    A: pair(rng, 0.5),
    T: pair(rng, 0.72),
    S: pair(rng, 0.3),
    W: pair(rng, 0.025),
    C: pair(rng, 0.86),
    L: pair(rng, 0.76),
    eye: clamp01(rng.range(-0.1, 1.05)),
    size: clamp(1 + rng.gauss() * 0.05, 0.88, 1.14),
    tail: clamp(1 + rng.gauss() * 0.09, 0.75, 1.2),
    ear: clamp(1 + rng.gauss() * 0.07, 0.85, 1.2),
    mark: rng.next(),
  };
}

export function randomTraits(rng: Rng): Traits {
  const t = () => clamp01(0.5 + rng.gauss() * 0.2);
  return { curious: t(), social: t(), playful: t(), calm: t(), bold: t() };
}

/** One allele from each parent; the orange gene rides on the X chromosome. */
export function breed(mother: Genome, father: Genome, sex: Sex, rng: Rng): Genome {
  const one = (p: number[]) => p[Math.floor(rng.next() * p.length)];
  const cross = (m: Pair, f: Pair): Pair => [one(m), one(f)];
  const blend = (a: number, b: number, sd: number, lo: number, hi: number) => clamp((a + b) / 2 + rng.gauss() * sd, lo, hi);
  return {
    B: cross(mother.B, father.B),
    O: sex === 'F' ? [one(mother.O), father.O[0]] : [one(mother.O)],
    D: cross(mother.D, father.D),
    A: cross(mother.A, father.A),
    T: cross(mother.T, father.T),
    S: cross(mother.S, father.S),
    W: cross(mother.W, father.W),
    C: cross(mother.C, father.C),
    L: cross(mother.L, father.L),
    eye: blend(mother.eye, father.eye, 0.1, 0, 1),
    size: blend(mother.size, father.size, 0.03, 0.88, 1.14),
    tail: blend(mother.tail, father.tail, 0.05, 0.75, 1.2),
    ear: blend(mother.ear, father.ear, 0.04, 0.85, 1.2),
    mark: rng.next(),
  };
}

export function inheritTraits(a: Traits, b: Traits, rng: Rng): Traits {
  const t = (x: number, y: number) => clamp01((x + y) / 2 + rng.gauss() * 0.13);
  return {
    curious: t(a.curious, b.curious), social: t(a.social, b.social), playful: t(a.playful, b.playful),
    calm: t(a.calm, b.calm), bold: t(a.bold, b.bold),
  };
}

export type CoatChoice = 'black' | 'grey' | 'chocolate' | 'lilac' | 'ginger' | 'cream' | 'tortie' | 'white';
export type PatternChoice = 'solid' | 'tabby' | 'spotted' | 'point';
export interface Look { coat: CoatChoice; pattern: PatternChoice; white: 0 | 1 | 2; long: boolean; eye: number }

export const COATS: { id: CoatChoice; label: string; swatch: number }[] = [
  { id: 'black', label: 'Black', swatch: 0x2b2a2f },
  { id: 'grey', label: 'Blue-grey', swatch: 0x7f8997 },
  { id: 'chocolate', label: 'Chocolate', swatch: 0x5c3d2b },
  { id: 'lilac', label: 'Lilac', swatch: 0xb3a1a6 },
  { id: 'ginger', label: 'Ginger', swatch: 0xe3974b },
  { id: 'cream', label: 'Cream', swatch: 0xf1d7ab },
  { id: 'tortie', label: 'Tortoiseshell', swatch: 0x7a4a2e },
  { id: 'white', label: 'White', swatch: 0xf5f1e8 },
];

/** Build a genotype that shows the requested look; hidden recessives stay random for variety in kittens. */
export function genomeFromLook(look: Look, sex: Sex, rng: Rng): Genome {
  const g = randomGenome(rng, sex);
  const hid = () => allele(rng, 0.5);
  const choc = look.coat === 'chocolate' || look.coat === 'lilac';
  const dilute = look.coat === 'grey' || look.coat === 'lilac' || look.coat === 'cream';
  const orange = look.coat === 'ginger' || look.coat === 'cream';
  g.W = look.coat === 'white' ? [1, 0] : [0, 0];
  if (look.coat !== 'white') {
    g.B = choc ? [0, 0] : [1, hid()];
    g.D = dilute ? [0, 0] : [1, hid()];
    if (look.coat === 'tortie' && sex === 'F') g.O = [1, 0];
    else g.O = sex === 'F' ? (orange ? [1, 1] : [0, 0]) : [orange ? 1 : 0];
  }
  g.C = look.pattern === 'point' ? [0, 0] : [1, hid()];
  if (look.pattern === 'tabby') { g.A = [1, hid()]; g.T = [1, hid()]; }
  else if (look.pattern === 'spotted') { g.A = [1, hid()]; g.T = [0, 0]; }
  else g.A = [0, 0];
  g.S = look.white === 0 ? [0, 0] : look.white === 1 ? [1, 0] : [1, 1];
  g.L = look.long ? [0, 0] : [1, hid()];
  g.eye = look.eye;
  return g;
}

/** Best-effort inverse of genomeFromLook, so the creation UI can show the current choices. */
export function lookOf(g: Genome, sex: Sex): Look {
  const p = phenotype(g, sex);
  const choc = sum(g.B) === 0, dilute = sum(g.D) === 0;
  const o = sum(g.O);
  const orange = sex === 'F' ? o === 2 : o >= 1;
  let coat: CoatChoice;
  if (p.allWhite) coat = 'white';
  else if (sex === 'F' && o === 1) coat = 'tortie';
  else if (orange) coat = dilute ? 'cream' : 'ginger';
  else coat = choc ? (dilute ? 'lilac' : 'chocolate') : dilute ? 'grey' : 'black';
  const pattern: PatternChoice = p.point ? 'point' : sum(g.A) > 0 ? (sum(g.T) === 0 ? 'spotted' : 'tabby') : 'solid';
  return { coat, pattern, white: Math.min(2, sum(g.S)) as 0 | 1 | 2, long: p.long, eye: g.eye };
}
