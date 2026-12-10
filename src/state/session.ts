/**
 * Session controller: owns the simulation worker and moves the app between the home screen,
 * the creation preview and a live world. The main thread only sends commands and reads snapshots.
 */
import { START_HOUR } from '../sim/clock';
import { sizeAt } from '../sim/world';
import { ANIM, type FounderSpec, type RosterEntry, type WorldConfig, type WorldEvent, type WorldMeta } from '../sim/types';
import type { PresetId } from '../sim/presets';
import { generateIsland, vidx, type Island } from '../sim/terrain';
import { deleteWorld, listWorlds } from '../storage/db';
import type { FromWorker, ToWorker } from '../worker/protocol';
import { eventText } from '../ui/text';
import { applySnapshot, clearLive, live, newCatView, setWeather } from './live';
import { getState, setState, toast, type CameraMode } from './store';

let worker: Worker | null = null;
const islandCache = new Map<string, Island>();

function islandFor(presetId: PresetId, seed: string): Island {
  const key = `${presetId}|${seed}`;
  let isl = islandCache.get(key);
  if (!isl) {
    isl = generateIsland(presetId, seed);
    islandCache.set(key, isl);
    if (islandCache.size > 4) islandCache.delete(islandCache.keys().next().value!);
  }
  return isl;
}

function showIsland(presetId: PresetId, seed: string) {
  const isl = islandFor(presetId, seed);
  if (live.island !== isl) {
    live.island = isl;
    setState((s) => ({ islandVersion: s.islandVersion + 1, presetId }));
  }
}

const hourToT = (hour: number) => (hour - START_HOUR) * 3600;

/** Show an island without a simulation: used behind the home screen and while creating. */
export function showPreview(presetId: PresetId, seed: string, founders: FounderSpec[] = [], hour = 17.35) {
  live.preview = true;
  showIsland(presetId, seed);
  const isl = live.island!;
  clearLive();
  live.simT = hourToT(hour);
  live.rate = 0;
  live.recv = performance.now();
  setWeather([0.3, 0, 0.35, 0.6, 0, 0]);
  const placed: { x: number; z: number }[] = [];
  founders.forEach((f, i) => {
    const id = i + 1;
    // Gather the founders in a loose ring around the spawn so they can be told apart at a glance;
    // anyone whose place is blocked or wet steps outward until there is room.
    const a = (i / Math.max(1, founders.length)) * Math.PI * 2;
    const r0 = founders.length > 1 ? 1.1 + founders.length * 0.16 : 0;
    let x = isl.spawn.x, z = isl.spawn.z;
    search: for (let ring = 0; ring < 12; ring++) {
      for (const da of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.4, -2.4, Math.PI]) {
        const r = r0 + ring * 0.8;
        const tx = isl.spawn.x + Math.cos(a + da) * r, tz = isl.spawn.z + Math.sin(a + da) * r;
        const o = vidx(tx, tz);
        if (!isl.walk[o] || isl.waterDist[o] < 1.5 || placed.some((p) => Math.hypot(p.x - tx, p.z - tz) < 0.9)) continue;
        x = tx; z = tz;
        break search;
      }
    }
    placed.push({ x, z });
    const heading = a;
    const c = newCatView(id, x, z, heading, i % 3 === 1 ? ANIM.idle : ANIM.sit, live.simT);
    c.scale = sizeAt(f.ageYears * 360 * 86400, f.genome.size);
    live.cats.set(id, c);
    live.looks.set(id, { genome: f.genome, sex: f.sex, name: f.name });
  });
  live.version++;
}

export async function refreshWorlds(): Promise<WorldMeta[]> {
  try {
    const worlds = await listWorlds();
    setState({ worlds });
    return worlds;
  } catch {
    setState({ worlds: [] });
    return [];
  }
}

function syncLooks(roster: RosterEntry[]) {
  for (const r of roster) if (r.alive && !live.looks.has(r.id)) live.looks.set(r.id, { genome: r.genome, sex: r.sex, name: r.name });
}

export function nameOf(id: number): string {
  return getState().roster.find((r) => r.id === id)?.name ?? live.looks.get(id)?.name ?? 'an unknown cat';
}

function onMessage(m: FromWorker) {
  switch (m.type) {
    case 'ready':
      syncLooks(m.roster);
      setState({
        screen: 'world', cfg: m.cfg, paused: m.paused, speed: 1, roster: m.roster, summary: m.summary,
        selected: null, profile: null, profileOpen: false, rosterOpen: false, camera: 'orbit', focusCats: false,
      });
      break;
    case 'snap':
      applySnapshot(m.t, m.rate, m.cats);
      setWeather(m.weather);
      break;
    case 'roster':
      syncLooks(m.roster);
      setState({ roster: m.roster });
      break;
    case 'profile':
      setState({ profile: m.profile });
      break;
    case 'events':
      for (const e of m.events) toast(eventText(e, nameOf), e.k === 'birth' ? birthSubject(e) : undefined);
      break;
    case 'summary':
      setState({ summary: m.summary });
      break;
    case 'error':
      setState({ error: m.message });
      if (getState().screen === 'loading') void goHome();
      break;
    case 'closed':
      break;
  }
}

function send(m: ToWorker) {
  worker?.postMessage(m);
}

function startWorker(): Worker {
  worker?.terminate();
  worker = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<FromWorker>) => onMessage(e.data);
  worker.onerror = (e) => setState({ error: `Simulation error: ${e.message}` });
  return worker;
}

function enter(presetId: PresetId, seed: string) {
  setState({ screen: 'loading', error: null, toasts: [], summary: null });
  live.preview = false;
  clearLive();
  showIsland(presetId, seed);
  startWorker();
}

export function createWorld(cfg: WorldConfig, founders: FounderSpec[]) {
  enter(cfg.presetId, cfg.seed);
  send({ type: 'create', cfg, founders });
}

export function openWorld(meta: WorldMeta) {
  enter(meta.presetId, meta.seed);
  send({ type: 'load', id: meta.id });
}

export async function removeWorld(id: string) {
  await deleteWorld(id);
  await refreshWorlds();
}

/** Save, stop the worker and return to the list of islands. */
export async function goHome() {
  const w = worker;
  worker = null;
  if (w) {
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 2500);
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'closed') { clearTimeout(timeout); resolve(); }
      };
      w.postMessage({ type: 'close' } satisfies ToWorker);
    });
    w.terminate();
  }
  const worlds = await refreshWorlds();
  setState({ screen: 'home', cfg: null, roster: [], selected: null, profile: null, profileOpen: false, rosterOpen: false, summary: null, camera: 'orbit', focusCats: false });
  const recent = worlds[0];
  showPreview(recent?.presetId ?? 'tropical', recent?.seed ?? 'catopia');
}

export function setSpeed(speed: number) {
  setState({ speed, paused: false });
  send({ type: 'speed', speed, paused: false });
}

export function setPaused(paused: boolean) {
  setState({ paused });
  send({ type: 'speed', speed: getState().speed, paused });
}

/** Who to watch for a birth: the mother, or one of that litter if she is no longer alive. */
export function birthSubject(e: WorldEvent): number | undefined {
  const roster = getState().roster;
  return [e.cats[0], ...e.cats.slice(2)].find((id) => roster.some((r) => r.id === id && r.alive));
}

/** Go and watch a cat: select it without opening its profile and switch to the Follow camera. */
export function followCat(id: number) {
  selectCat(id, false);
  setCamera('follow');
}

export function selectCat(id: number | null, openProfile = true) {
  setState({ selected: id, profileOpen: id !== null && openProfile, profile: id === null ? null : getState().profile });
  send({ type: 'select', id });
}

export function setCamera(mode: CameraMode) {
  const s = getState();
  if ((mode === 'follow' || mode === 'eye') && s.selected === null) {
    // These views need a subject: pick someone who is up and about.
    const awake = [...live.cats.values()].filter((c) => c.anim !== ANIM.sleep);
    const pick = (awake.length ? awake : [...live.cats.values()])[0];
    if (pick) selectCat(pick.id, false);
  }
  setState({ camera: mode });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => send({ type: 'visible', visible: !document.hidden }));
  window.addEventListener('pagehide', () => send({ type: 'save' }));
}
