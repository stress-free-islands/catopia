import type { Genome, Sex, Traits } from './genetics';
import type { PresetId } from './presets';

export type Stage = 'kitten' | 'juvenile' | 'adult' | 'elder';

export type ActKind =
  | 'idle' | 'sleep' | 'eat' | 'drink' | 'groom' | 'shelter'
  | 'social' | 'play' | 'explore' | 'watch' | 'nurse' | 'follow' | 'nest';

/** Animation codes sent to the renderer. */
export const ANIM = {
  idle: 0, walk: 1, run: 2, sit: 3, sleep: 4, eat: 5, drink: 6, groom: 7,
  pounce: 8, stalk: 9, fish: 10, nuzzle: 11, watch: 12, loaf: 13, stretch: 14, shake: 15,
} as const;

export const TRAVEL = 0, PERFORM = 1, FINISH = 2;

/** Cats are drawn a little larger than life so they read clearly on a 150 m island. Shared with the
 *  simulation so that bodies take up the same room as they appear to. */
export const CAT_SCALE = 1.7;

/** All needs are satisfaction levels: 1 = content, 0 = urgent. Nothing here can kill a cat. */
export interface Needs { hunger: number; thirst: number; energy: number; comfort: number; social: number }

export interface Relation {
  aff: number;      // affinity 0..1
  n: number;        // interactions
  last: number;     // sim time of last interaction
  friend?: boolean;
  mate?: boolean;
  kin?: 'mother' | 'father' | 'child' | 'sibling';
}

export interface FavSpot { x: number; z: number; w: number; kind: 'rest' | 'vista' | 'play'; label: string }

export type MemoryKind =
  | 'founder' | 'born' | 'arrived' | 'grewUp' | 'elder' | 'firstCatch' | 'friend' | 'mate'
  | 'kittens' | 'sibling' | 'loss' | 'favorite' | 'rainbow' | 'aurora';

export interface Memory { t: number; k: MemoryKind; o?: number; p?: string; n?: number }

export interface Act {
  kind: ActKind;
  phase: number;       // TRAVEL | PERFORM | FINISH
  until: number;       // sim time the current phase ends
  started: number;
  path: Float32Array | null;
  pi: number;          // next waypoint index
  tx: number; tz: number;   // destination
  fx: number; fz: number;   // point to face while performing
  partner: number;     // cat id or 0
  res: number;         // resource index (prey zone / fish spot) or -1
  fishing: boolean;
  run: boolean;
  fails: number;
  meal: number;        // hunger restored by the current meal
  anim: number;
  sub: number;         // sim time of the next sub-step (repath, dash, ...)
  moving: boolean;
  host: boolean;       // true for the cat that started a shared activity
}

export interface Cat {
  id: number;
  name: string;
  sex: Sex;
  birth: number;       // sim time; negative for founders
  lifespan: number;    // seconds
  genome: Genome;
  traits: Traits;
  needs: Needs;
  x: number; z: number; heading: number;
  act: Act;
  mother: number; father: number;   // 0 = unknown (founders)
  children: number[];
  mates: number[];
  rel: Record<number, Relation>;
  spots: FavSpot[];
  memories: Memory[];
  pregnant: { due: number; father: number; n: number } | null;
  /** Where a queen settles to give birth and stays with her newborn litter, until the given time. */
  nest?: { x: number; z: number; until: number } | null;
  lastLitter: number;
  stage: Stage;
  fishLover: number;   // 0..1 preference for fishing over hunting
  lastExplore: number;
  passing: boolean;    // will pass away peacefully in its sleep
  catches: number;
  gen: number;         // generation, founders = 1
}

export interface Departed {
  id: number; name: string; sex: Sex; birth: number; death: number;
  genome: Genome; traits: Traits; mother: number; father: number;
  children: number[]; mates: number[]; memories: Memory[]; gen: number; place: string;
}

export type EventKind =
  | 'founded' | 'birth' | 'death' | 'friends' | 'mates' | 'grewUp' | 'elder'
  | 'arrival' | 'rainbow' | 'aurora' | 'firstCatch' | 'favorite';

/** Structured events exist only to support profiles and return summaries — never scene replay. */
export interface WorldEvent { t: number; k: EventKind; cats: number[]; n?: number; p?: string; w: number }

export interface WeatherState {
  regime: number;      // 0 clear, 1 fair, 2 cloudy, 3 rain
  cloud: number; rain: number; wind: number; windDir: number;
  tCloud: number; tRain: number; tWind: number;
  next: number;        // sim time of the next regime change
  rainbowUntil: number;
  aurora: number; auroraDay: number;
}

export interface WorldConfig {
  id: string;
  name: string;
  presetId: PresetId;
  seed: string;
  capacity: number;    // population ceiling
  createdAt: number;   // real ms
}

export interface FounderSpec { name: string; sex: Sex; genome: Genome; traits: Traits; ageYears: number }

export interface SaveData {
  v: number;
  cfg: WorldConfig;
  genVersion: number;
  t: number;
  rng: number;
  nextId: number;
  cats: Cat[];
  departed: Departed[];
  prey: number[];
  fish: number[];
  weather: WeatherState;
  events: WorldEvent[];
  usedNames: string[];
  paused: boolean;
  lastReal: number;     // real ms timestamp of the last save
  acc: { life: number; eco: number; day: number; arrival: number };
  stats: { births: number; deaths: number };
}

export interface WorldMeta {
  id: string; name: string; presetId: PresetId; seed: string;
  createdAt: number; lastSaved: number; t: number; population: number; swatches: number[];
}

export interface RosterEntry {
  id: number; name: string; sex: Sex; genome: Genome; birth: number; stage: Stage;
  mother: number; father: number; alive: boolean; death: number; gen: number; activity: string;
}

export interface ProfileRelation { id: number; aff: number; friend: boolean; mate: boolean; kin: string }

export interface CatProfile {
  id: number; alive: boolean; name: string; sex: Sex; genome: Genome; traits: Traits;
  birth: number; death: number; lifespanStage: Stage; needs: Needs | null;
  activity: string; place: string;
  mother: number; father: number; children: number[]; mates: number[];
  relations: ProfileRelation[];
  spots: { label: string; kind: string; w: number }[];
  memories: Memory[];
  pregnant: boolean; gen: number; catches: number;
}

export interface ReturnSummary {
  realSeconds: number;
  simSeconds: number;
  events: WorldEvent[];
  population: number;
}

export const SNAP_STRIDE = 8; // id, x, z, heading, anim, scale, flags, spare
