/**
 * The shared preset schema. One generator and one rendering pipeline read these four definitions;
 * a preset only supplies parameters (elevation, palette, flora, water, atmosphere, weather tendencies).
 * Colours are sRGB hex numbers so this file stays free of any rendering dependency.
 */

export type PresetId = 'tropical' | 'wildflower' | 'sakura' | 'northern';

export type FloraKind =
  | 'palm' | 'broadleaf' | 'sakura' | 'pine'
  | 'bush' | 'fern' | 'grass' | 'flower' | 'rock' | 'boulder' | 'reed';

export type Zone = 'beachEdge' | 'grove' | 'inland' | 'meadow' | 'shore' | 'waterside' | 'high' | 'any';

export interface FloraRule {
  kind: FloraKind;
  count: number;
  zone: Zone;
  minDist: number;
  scale: [number, number];
}

export interface TerrainParams {
  radius: number;      // base island radius in metres
  aspect: number;      // elongation, 1 = round
  coastAmp: number;    // coastline wobble as a fraction of radius
  coastFreq: number;   // coastline noise frequency (1/m)
  beachWidth: number;  // metres of beach before the land rises
  beachSlope: number;
  cliff: number;       // 0..1 share of the coast that is cliff instead of beach
  cliffH: number;      // extra height of cliff tops
  shelf: number;       // underwater slope near shore
  inland: number;      // base plateau height
  hillAmp: number;
  hillFreq: number;
  ridged: number;      // 0..1 blend toward ridged, craggy hills
  peak: number;        // height of a single dominant peak, 0 = none
  peakRadius: number;
  lagoon: boolean;     // carve a sheltered west-facing cove
  bays: number;        // extra coves notched into the coast
  ponds: number;
  streams: number;
  waterfall: boolean;
}

export interface Palette {
  sand: number; sandWet: number;
  grassA: number; grassB: number; meadow: number; forest: number; alt: number;
  rock: number; rockDark: number; bed: number;
  shallow: number; deep: number;
  trunk: number; canopyA: number; canopyB: number;
  bushA: number; bushB: number; blade: number; fern: number; reed: number;
  flowers: number[];
}

export interface AtmoParams {
  latitude: number;       // degrees; sets how high the sun climbs
  dayZenith: number; dayHorizon: number;
  goldLight: number;      // sunlight colour at golden hour
  duskHorizon: number; duskBand: number;
  dawnHorizon: number; dawnBand: number;
  twiZenith: number; twiHorizon: number;
  nightZenith: number; nightHorizon: number;
  fog: number;            // base haze density
  dawnMist: number;       // extra mist multiplier around dawn
  aurora: number;         // 0..1 chance of aurora on a clear night
}

export interface Preset {
  id: PresetId;
  name: string;
  tagline: string;
  description: string;
  terrain: TerrainParams;
  flora: FloraRule[];
  palette: Palette;
  atmo: AtmoParams;
  /** Tendencies, 0..1. All four presets stay mild and safe for cats. */
  weather: { cloud: number; rain: number; wind: number };
  names: { grove: string; high: string; shore: string };
}

export const PRESET_ORDER: PresetId[] = ['tropical', 'wildflower', 'sakura', 'northern'];

export const PRESETS: Record<PresetId, Preset> = {
  tropical: {
    id: 'tropical',
    name: 'Sunset Cat Cove',
    tagline: 'Tropical Paradise',
    description: 'White-sand crescent beach, palms, a turquoise lagoon, a waterfall and warm coral sunsets.',
    terrain: {
      radius: 70, aspect: 1.0, coastAmp: 0.09, coastFreq: 1 / 55,
      beachWidth: 13, beachSlope: 0.055, cliff: 0.06, cliffH: 2.5, shelf: 0.1,
      inland: 1.5, hillAmp: 4.5, hillFreq: 1 / 46, ridged: 0, peak: 15, peakRadius: 19,
      lagoon: true, bays: 0, ponds: 0, streams: 1, waterfall: true,
    },
    flora: [
      { kind: 'palm', count: 58, zone: 'beachEdge', minDist: 3.4, scale: [0.85, 1.25] },
      { kind: 'palm', count: 30, zone: 'grove', minDist: 3.4, scale: [0.9, 1.3] },
      { kind: 'broadleaf', count: 46, zone: 'grove', minDist: 4.2, scale: [0.8, 1.25] },
      { kind: 'bush', count: 120, zone: 'grove', minDist: 1.6, scale: [0.7, 1.3] },
      { kind: 'bush', count: 40, zone: 'inland', minDist: 2.0, scale: [0.6, 1.1] },
      { kind: 'fern', count: 190, zone: 'grove', minDist: 0.9, scale: [0.7, 1.3] },
      { kind: 'grass', count: 1500, zone: 'inland', minDist: 0.35, scale: [0.7, 1.3] },
      { kind: 'flower', count: 420, zone: 'meadow', minDist: 0.3, scale: [0.8, 1.3] },
      { kind: 'rock', count: 46, zone: 'shore', minDist: 1.5, scale: [0.5, 1.2] },
      { kind: 'boulder', count: 12, zone: 'high', minDist: 5, scale: [0.7, 1.2] },
      { kind: 'reed', count: 60, zone: 'waterside', minDist: 0.5, scale: [0.8, 1.2] },
    ],
    palette: {
      sand: 0xf5ead0, sandWet: 0xd9c79d,
      grassA: 0x69b44a, grassB: 0x4fa040, meadow: 0x86c257, forest: 0x3d8a3c, alt: 0x58a84a,
      rock: 0x8d8478, rockDark: 0x645c54, bed: 0xbfae86,
      shallow: 0x35d4c4, deep: 0x0a4f86,
      trunk: 0x8a6a4a, canopyA: 0x3f9a45, canopyB: 0x2f7d3a,
      bushA: 0x4a9c44, bushB: 0x357f38, blade: 0x7cc455, fern: 0x4fa846, reed: 0x8fb564,
      flowers: [0xff5a6e, 0xffa53b, 0xfff2c9, 0xff7fb2, 0xffd84a],
    },
    atmo: {
      latitude: 12,
      dayZenith: 0x1d6adf, dayHorizon: 0x9fd4f2,
      goldLight: 0xffb877,
      duskHorizon: 0xff9a62, duskBand: 0xff5f4a,
      dawnHorizon: 0xffc296, dawnBand: 0xff8c6a,
      twiZenith: 0x24306e, twiHorizon: 0xd9617a,
      nightZenith: 0x040814, nightHorizon: 0x0e1a36,
      fog: 0.0011, dawnMist: 1.3, aurora: 0,
    },
    weather: { cloud: 0.35, rain: 0.22, wind: 0.4 },
    names: { grove: 'palm grove', high: 'waterfall hill', shore: 'beach' },
  },

  wildflower: {
    id: 'wildflower',
    name: 'Wildflower Coast',
    tagline: 'Meadows by the sea',
    description: 'Rolling grassy hills, colourful flower meadows, rocky coves and golden coastal light.',
    terrain: {
      radius: 72, aspect: 1.14, coastAmp: 0.15, coastFreq: 1 / 40,
      beachWidth: 5.5, beachSlope: 0.09, cliff: 0.52, cliffH: 4.2, shelf: 0.3,
      inland: 2.8, hillAmp: 9.5, hillFreq: 1 / 52, ridged: 0, peak: 0, peakRadius: 0,
      lagoon: false, bays: 3, ponds: 1, streams: 1, waterfall: false,
    },
    flora: [
      { kind: 'broadleaf', count: 26, zone: 'grove', minDist: 6, scale: [0.8, 1.2] },
      { kind: 'bush', count: 90, zone: 'grove', minDist: 2.0, scale: [0.6, 1.2] },
      { kind: 'bush', count: 40, zone: 'inland', minDist: 2.5, scale: [0.5, 0.9] },
      { kind: 'grass', count: 2700, zone: 'inland', minDist: 0.35, scale: [0.8, 1.5] },
      { kind: 'flower', count: 3300, zone: 'meadow', minDist: 0.25, scale: [0.8, 1.35] },
      { kind: 'flower', count: 500, zone: 'inland', minDist: 0.3, scale: [0.7, 1.1] },
      { kind: 'rock', count: 110, zone: 'shore', minDist: 1.4, scale: [0.6, 1.5] },
      { kind: 'boulder', count: 24, zone: 'shore', minDist: 5, scale: [0.7, 1.3] },
      { kind: 'rock', count: 36, zone: 'inland', minDist: 3, scale: [0.4, 0.9] },
      { kind: 'reed', count: 50, zone: 'waterside', minDist: 0.5, scale: [0.8, 1.2] },
    ],
    palette: {
      sand: 0xe6d6ae, sandWet: 0xc4b188,
      grassA: 0x8cbc52, grassB: 0x78ad48, meadow: 0xa3c95e, forest: 0x5f9c44, alt: 0xb5c764,
      rock: 0x9a938a, rockDark: 0x6d675f, bed: 0xa89f84,
      shallow: 0x4fc3c9, deep: 0x124a78,
      trunk: 0x6f5642, canopyA: 0x5f9f3f, canopyB: 0x4a8636,
      bushA: 0x6aa246, bushB: 0x8aa33c, blade: 0x9ccc5c, fern: 0x6fae4c, reed: 0xa7b866,
      flowers: [0xff4d4d, 0x5d8bff, 0xffd93b, 0xffffff, 0xb46bff, 0xff8fc0, 0xff9a3b],
    },
    atmo: {
      latitude: 38,
      dayZenith: 0x2f76d6, dayHorizon: 0xb7d9ee,
      goldLight: 0xffc66a,
      duskHorizon: 0xffbf72, duskBand: 0xff8a3c,
      dawnHorizon: 0xffd9a0, dawnBand: 0xffab6e,
      twiZenith: 0x283a78, twiHorizon: 0xd9825e,
      nightZenith: 0x050915, nightHorizon: 0x101c38,
      fog: 0.0013, dawnMist: 1.6, aurora: 0,
    },
    weather: { cloud: 0.42, rain: 0.2, wind: 0.62 },
    names: { grove: 'oak copse', high: 'high meadow', shore: 'cove' },
  },

  sakura: {
    id: 'sakura',
    name: 'Sakura Island',
    tagline: 'Blossom & still water',
    description: 'Pink blossom groves, freshwater ponds, winding streams and misty pastel dawns.',
    terrain: {
      radius: 70, aspect: 1.06, coastAmp: 0.11, coastFreq: 1 / 48,
      beachWidth: 6.5, beachSlope: 0.07, cliff: 0.16, cliffH: 2.6, shelf: 0.17,
      inland: 1.9, hillAmp: 5.2, hillFreq: 1 / 44, ridged: 0, peak: 0, peakRadius: 0,
      lagoon: false, bays: 1, ponds: 3, streams: 2, waterfall: false,
    },
    flora: [
      { kind: 'sakura', count: 92, zone: 'grove', minDist: 4.4, scale: [0.8, 1.25] },
      { kind: 'sakura', count: 14, zone: 'waterside', minDist: 5, scale: [0.8, 1.1] },
      { kind: 'broadleaf', count: 16, zone: 'grove', minDist: 5, scale: [0.7, 1.0] },
      { kind: 'bush', count: 90, zone: 'grove', minDist: 1.8, scale: [0.6, 1.1] },
      { kind: 'fern', count: 70, zone: 'grove', minDist: 1.0, scale: [0.7, 1.1] },
      { kind: 'grass', count: 1700, zone: 'inland', minDist: 0.35, scale: [0.7, 1.2] },
      { kind: 'flower', count: 800, zone: 'meadow', minDist: 0.3, scale: [0.7, 1.2] },
      { kind: 'rock', count: 50, zone: 'shore', minDist: 1.5, scale: [0.5, 1.1] },
      { kind: 'boulder', count: 14, zone: 'waterside', minDist: 4, scale: [0.45, 0.8] },
      { kind: 'reed', count: 130, zone: 'waterside', minDist: 0.45, scale: [0.8, 1.3] },
    ],
    palette: {
      sand: 0xeadfc9, sandWet: 0xcbbd9f,
      grassA: 0x7dbb6a, grassB: 0x6aab5e, meadow: 0x97c97a, forest: 0x6f9f63, alt: 0xe9b8cb,
      rock: 0x8f8a8c, rockDark: 0x67636a, bed: 0x9d9a84,
      shallow: 0x62c8c0, deep: 0x1a5676,
      trunk: 0x4a3832, canopyA: 0xf7b3cb, canopyB: 0xffd2e0,
      bushA: 0x5fa25a, bushB: 0xe58fb0, blade: 0x8fca7a, fern: 0x5fae5a, reed: 0x9dbb74,
      flowers: [0xffffff, 0xffc4dc, 0xc9a6ff, 0xffe9a8],
    },
    atmo: {
      latitude: 34,
      dayZenith: 0x4a86dc, dayHorizon: 0xcfe2f1,
      goldLight: 0xffc49a,
      duskHorizon: 0xf9a88f, duskBand: 0xf0708f,
      dawnHorizon: 0xf8c5d6, dawnBand: 0xf7a3be,
      twiZenith: 0x3b4687, twiHorizon: 0xd98aae,
      nightZenith: 0x060a17, nightHorizon: 0x151f3d,
      fog: 0.0016, dawnMist: 2.5, aurora: 0,
    },
    weather: { cloud: 0.4, rain: 0.26, wind: 0.3 },
    names: { grove: 'cherry grove', high: 'blossom hill', shore: 'shore' },
  },

  northern: {
    id: 'northern',
    name: 'Northern Escape',
    tagline: 'Evergreens & blue hour',
    description: 'Evergreen groves, mossy rocks, sheltered bays, mountain silhouettes and cool blue-hour skies.',
    terrain: {
      radius: 72, aspect: 1.1, coastAmp: 0.17, coastFreq: 1 / 36,
      beachWidth: 4.5, beachSlope: 0.1, cliff: 0.48, cliffH: 3.6, shelf: 0.4,
      inland: 2.4, hillAmp: 6.5, hillFreq: 1 / 40, ridged: 0.55, peak: 21, peakRadius: 21,
      lagoon: false, bays: 3, ponds: 1, streams: 1, waterfall: false,
    },
    flora: [
      { kind: 'pine', count: 185, zone: 'grove', minDist: 3.2, scale: [0.75, 1.35] },
      { kind: 'pine', count: 26, zone: 'inland', minDist: 5, scale: [0.6, 1.0] },
      { kind: 'bush', count: 80, zone: 'inland', minDist: 2.0, scale: [0.5, 1.0] },
      { kind: 'fern', count: 160, zone: 'grove', minDist: 0.9, scale: [0.7, 1.2] },
      { kind: 'grass', count: 1400, zone: 'inland', minDist: 0.35, scale: [0.7, 1.2] },
      { kind: 'flower', count: 320, zone: 'meadow', minDist: 0.3, scale: [0.8, 1.2] },
      { kind: 'rock', count: 130, zone: 'shore', minDist: 1.4, scale: [0.6, 1.5] },
      { kind: 'boulder', count: 30, zone: 'inland', minDist: 6, scale: [0.6, 1.2] },
      { kind: 'boulder', count: 14, zone: 'shore', minDist: 5, scale: [0.7, 1.3] },
      { kind: 'reed', count: 50, zone: 'waterside', minDist: 0.5, scale: [0.8, 1.2] },
    ],
    palette: {
      sand: 0xb9b3a4, sandWet: 0x8f8a7e,
      grassA: 0x5f9a5a, grassB: 0x4f8a52, meadow: 0x7aa862, forest: 0x3c7048, alt: 0x86a84a,
      rock: 0x7f858c, rockDark: 0x596068, bed: 0x7d8078,
      shallow: 0x3aa3b5, deep: 0x0d3a5f,
      trunk: 0x5a4636, canopyA: 0x2f6b4a, canopyB: 0x24573f,
      bushA: 0x4b8452, bushB: 0x8a6fa8, blade: 0x7fae62, fern: 0x4f9a52, reed: 0x9aa868,
      flowers: [0xb48cff, 0xffffff, 0xff9ac8, 0x8ab8ff],
    },
    atmo: {
      latitude: 54,
      dayZenith: 0x2c6fc4, dayHorizon: 0xb5d3e6,
      goldLight: 0xffc08a,
      duskHorizon: 0xf0a982, duskBand: 0xe8747a,
      dawnHorizon: 0xe9c1b4, dawnBand: 0xe89a94,
      twiZenith: 0x14306e, twiHorizon: 0x6f8fc4,
      nightZenith: 0x030816, nightHorizon: 0x0d2140,
      fog: 0.0015, dawnMist: 1.9, aurora: 0.55,
    },
    weather: { cloud: 0.45, rain: 0.24, wind: 0.45 },
    names: { grove: 'pinewood', high: 'high crag', shore: 'bay' },
  },
};
