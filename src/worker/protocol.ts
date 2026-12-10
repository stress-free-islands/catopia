import type { CatProfile, FounderSpec, ReturnSummary, RosterEntry, WorldConfig, WorldEvent } from '../sim/types';

/** Commands from the main thread. The renderer never mutates the world; it can only ask. */
export type ToWorker =
  | { type: 'create'; cfg: WorldConfig; founders: FounderSpec[] }
  | { type: 'load'; id: string }
  | { type: 'speed'; speed: number; paused: boolean }
  | { type: 'select'; id: number | null }
  | { type: 'visible'; visible: boolean }
  | { type: 'save' }
  | { type: 'close' };

/** cloud, rain, wind, windDir, rainbow (0/1), aurora */
export type WeatherTuple = [number, number, number, number, number, number];

export type FromWorker =
  | { type: 'ready'; cfg: WorldConfig; t: number; paused: boolean; roster: RosterEntry[]; summary: ReturnSummary | null }
  | { type: 'snap'; t: number; rate: number; weather: WeatherTuple; cats: Float32Array }
  | { type: 'roster'; roster: RosterEntry[] }
  | { type: 'profile'; profile: CatProfile | null }
  | { type: 'events'; events: WorldEvent[] }
  | { type: 'summary'; summary: ReturnSummary }
  | { type: 'error'; message: string }
  | { type: 'closed' };

/** Time-lapse options offered in the UI, as multiples of the default pace (1 island day per real hour). */
export const SPEEDS = [1, 6, 60, 360];
