/**
 * Simulation worker: owns the clock, agents, navigation, ecology, genetics and events.
 * It sends compact snapshots to the main thread (which interpolates motion) and autosaves to
 * IndexedDB. Nothing about cameras or graphics quality ever reaches this file, so observation
 * cannot change long-term outcomes.
 */
import { BASE_RATE, YEAR } from '../sim/clock';
import { rainbowVisible } from '../sim/weather';
import { World } from '../sim/world';
import type { ReturnSummary } from '../sim/types';
import { loadWorld, saveWorld } from '../storage/db';
import type { FromWorker, ToWorker } from './protocol';

const ctx = self as unknown as {
  postMessage(m: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};

const TICK_MS = 100;
const SAVE_EVERY_MS = 20000;
/** Time away always passes at the default pace, however fast the session was running. */
const MAX_CATCHUP = 60 * YEAR;

let world: World | null = null;
let paused = false;
let speed = 1;
let visible = true;
let selected: number | null = null;
let last = 0;
let carry = 0;
let lastSave = 0;
let lastRoster = 0;
let lastProfile = 0;
let hiddenAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let saving = false;

function post(m: FromWorker, transfer?: Transferable[]) {
  ctx.postMessage(m, transfer);
}

async function save() {
  if (!world || saving) return;
  saving = true;
  try {
    const now = Date.now();
    await saveWorld(world.toSave(paused, now), world.meta(now));
    lastSave = performance.now();
  } catch (e) {
    post({ type: 'error', message: `Could not save: ${String(e)}` });
  } finally {
    saving = false;
  }
}

/** Advance for real time spent away and describe what happened. */
function catchUp(realMs: number): ReturnSummary | null {
  if (!world || paused || realMs <= 0) return null;
  const t0 = world.t;
  const sim = Math.min(MAX_CATCHUP, (realMs / 1000) * BASE_RATE);
  world.advance(sim);
  world.fresh.length = 0;
  if (realMs < 120000) return null;
  const events = world.events.filter((e) => e.t > t0 && e.w >= 2).sort((a, b) => b.w - a.w || b.t - a.t).slice(0, 14).sort((a, b) => a.t - b.t);
  return { realSeconds: realMs / 1000, simSeconds: world.t - t0, events, population: world.cats.length };
}

function stepSize(): number {
  return speed <= 1 ? 2 : speed <= 6 ? 6 : speed <= 60 ? 20 : 60;
}

function sendSnapshot() {
  if (!world) return;
  const w = world.weather;
  const cats = world.snapshot();
  post({
    type: 'snap', t: world.t, rate: paused ? 0 : BASE_RATE * speed,
    weather: [w.cloud, w.rain, w.wind, w.windDir, rainbowVisible(w, world.t) ? 1 : 0, w.aurora], cats,
  }, [cats.buffer]);
}

function tick() {
  if (!world || !visible) return;
  const now = performance.now();
  const real = (now - last) / 1000;
  last = now;
  if (!paused) {
    if (real > 5) {
      // The machine slept or the timer stalled: treat it like time away.
      const summary = catchUp(real * 1000);
      if (summary) {
        // Names first: the summary's lines are worded from the roster.
        world.rosterDirty = false;
        post({ type: 'roster', roster: world.roster() });
        post({ type: 'summary', summary });
      }
    } else {
      carry += real * BASE_RATE * speed;
      const dt = stepSize();
      let guard = 0;
      while (carry >= dt && guard++ < 400) {
        world.step(dt);
        carry -= dt;
      }
      if (guard >= 400) carry = 0;
    }
  }
  sendSnapshot();
  // The roster goes out before any notices, so a notice can name a kitten born this very tick.
  if (world.rosterDirty || now - lastRoster > 2500) {
    world.rosterDirty = false;
    lastRoster = now;
    post({ type: 'roster', roster: world.roster() });
  }
  if (world.fresh.length) {
    const events = world.fresh.filter((e) => e.w >= 2 || e.k === 'rainbow' || e.k === 'aurora');
    world.fresh.length = 0;
    if (events.length) post({ type: 'events', events });
  }
  if (selected !== null && now - lastProfile > 1000) {
    lastProfile = now;
    post({ type: 'profile', profile: world.profile(selected) });
  }
  if (now - lastSave > SAVE_EVERY_MS) void save();
}

function start(summary: ReturnSummary | null) {
  if (!world) return;
  world.wake();
  last = performance.now();
  lastSave = last;
  carry = 0;
  post({ type: 'ready', cfg: world.cfg, t: world.t, paused, roster: world.roster(), summary });
  world.rosterDirty = false;
  sendSnapshot();
  if (timer) clearInterval(timer);
  timer = setInterval(tick, TICK_MS);
  void save();
}

ctx.onmessage = async (e) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'create':
        world = World.create(m.cfg, m.founders);
        paused = false;
        speed = 1;
        start(null);
        break;
      case 'load': {
        const data = await loadWorld(m.id);
        if (!data) { post({ type: 'error', message: 'That island could not be found in this browser.' }); return; }
        world = World.load(data);
        paused = data.paused;
        speed = 1;
        const summary = catchUp(Date.now() - data.lastReal);
        start(summary);
        break;
      }
      case 'speed':
        speed = m.speed;
        paused = m.paused;
        last = performance.now();
        sendSnapshot();
        break;
      case 'select':
        selected = m.id;
        lastProfile = performance.now();
        post({ type: 'profile', profile: selected !== null && world ? world.profile(selected) : null });
        break;
      case 'visible':
        if (!m.visible && visible) {
          visible = false;
          hiddenAt = Date.now();
          await save();
        } else if (m.visible && !visible) {
          visible = true;
          const summary = catchUp(Date.now() - hiddenAt);
          last = performance.now();
          if (world) post({ type: 'roster', roster: world.roster() });
          if (summary) post({ type: 'summary', summary });
        }
        break;
      case 'save':
        await save();
        break;
      case 'close':
        if (timer) clearInterval(timer);
        timer = null;
        await save();
        world = null;
        post({ type: 'closed' });
        break;
    }
  } catch (err) {
    post({ type: 'error', message: String(err instanceof Error ? err.message : err) });
  }
};
