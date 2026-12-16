/** A tiny external store for UI state (no dependency needed for something this small). */
import { useSyncExternalStore } from 'react';
import type { PresetId } from '../sim/presets';
import type { CatProfile, ReturnSummary, RosterEntry, WorldConfig, WorldMeta } from '../sim/types';

export type CameraMode = 'orbit' | 'free' | 'follow' | 'eye' | 'cinematic';
export type Screen = 'home' | 'create' | 'loading' | 'world';
/** The look of the world: hand-cut low-poly facets, or soft rounded surfaces. */
export type Style = 'lowpoly' | 'soft';
const STYLE_KEY = 'catopia.style';
const savedStyle = (): Style => {
  try { return localStorage.getItem(STYLE_KEY) === 'lowpoly' ? 'lowpoly' : 'soft'; } catch { return 'soft'; }
};

/** A passing notice. With `follow` it can be clicked to go and watch that cat. */
export interface Toast { id: number; text: string; follow?: number }

export interface State {
  screen: Screen;
  worlds: WorldMeta[];
  cfg: WorldConfig | null;
  presetId: PresetId;
  islandVersion: number;      // bumps whenever live.island is replaced
  paused: boolean;
  speed: number;
  camera: CameraMode;
  selected: number | null;
  hovered: number | null;
  focusCats: boolean;         // creation screen: frame the founders instead of the island
  roster: RosterEntry[];
  profile: CatProfile | null;
  profileOpen: boolean;
  rosterOpen: boolean;
  summary: ReturnSummary | null;
  toasts: Toast[];
  volume: number;
  muted: boolean;
  fps60: boolean;
  style: Style;
  shot: string;               // label of the current cinematic shot
  error: string | null;
}

let state: State = {
  screen: 'home', worlds: [], cfg: null, presetId: 'tropical', islandVersion: 0,
  paused: false, speed: 1, camera: 'orbit', selected: null, hovered: null, focusCats: false,
  roster: [], profile: null, profileOpen: false, rosterOpen: false, summary: null, toasts: [],
  volume: 0.6, muted: false, fps60: false, style: savedStyle(), shot: '', error: null,
};

const listeners = new Set<() => void>();

export const getState = () => state;

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  let changed = false;
  for (const k in p) {
    if ((p as Record<string, unknown>)[k] !== (state as unknown as Record<string, unknown>)[k]) { changed = true; break; }
  }
  if (!changed) return;
  state = { ...state, ...p };
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

/** Select a slice of state. Selectors must return primitives or stable references. */
export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/** Choose the look, and remember it for next time. */
export function setStyle(style: Style) {
  setState({ style });
  try { localStorage.setItem(STYLE_KEY, style); } catch { /* private mode: the choice lasts the session */ }
}

let toastId = 1;
export function toast(text: string, follow?: number) {
  const id = toastId++;
  setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, follow }] }));
  // A notice that can be clicked stays a little longer, to give time to reach it.
  setTimeout(() => dismissToast(id), follow === undefined ? 9000 : 15000);
}
export function dismissToast(id: number) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
