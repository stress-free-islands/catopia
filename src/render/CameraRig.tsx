/**
 * The five ways of looking at the island: orbit overview, free exploration, cat-follow, cat-eye
 * and an automatic cinematic director. All motion is damped; the camera never dips into the
 * ground or the sea, and switching modes glides rather than cuts.
 */
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { HALF, N, heightAt, vx, type Island } from '../sim/terrain';
import { ANIM, CAT_SCALE } from '../sim/types';
import { live } from '../state/live';
import { getState, setState, type CameraMode } from '../state/store';
import { atmo } from './atmosphere';
import { catWorld, type CatPose } from './Cats';
import { touchInput } from './touch';

/** Optional fixed framing from URL parameters (development aid for screenshots). */
export const viewOverride: { yaw?: number; pitch?: number; dist?: number; tx?: number; tz?: number } = {};

/** Where the camera is looking and how wide the view is; used to fit shadows and audio. */
export const camFocus = { point: new THREE.Vector3(), range: 100 };

const ground = (isl: Island, x: number, z: number) =>
  Math.abs(x) < HALF && Math.abs(z) < HALF ? Math.max(0, heightAt(isl, x, z)) : 0;
/** Solid things the lens must stay out of: tree trunks and boulders, bucketed on a coarse grid. */
interface Solid { x: number; z: number; r: number; top: number }
const SOLID_CELL = 6;
const solidKey = (x: number, z: number) => (Math.floor(x / SOLID_CELL) + 512) * 1024 + Math.floor(z / SOLID_CELL) + 512;
const solidCache = new WeakMap<Island, Map<number, Solid[]>>();
function solidsOf(isl: Island): Map<number, Solid[]> {
  let grid = solidCache.get(isl);
  if (grid) return grid;
  grid = new Map();
  for (const f of isl.flora) {
    const tree = f.kind === 'palm' || f.kind === 'broadleaf' || f.kind === 'sakura' || f.kind === 'pine';
    if (!tree && f.kind !== 'boulder') continue;
    // Radius includes room for the near plane. A trunk only counts below its crown; leaves are left alone.
    const o: Solid = tree ? { x: f.x, z: f.z, r: 0.4 * f.s + 0.32, top: f.y + 2.4 * f.s } : { x: f.x, z: f.z, r: 1.45 * f.s + 0.3, top: f.y + 1.35 * f.s };
    const k = solidKey(f.x, f.z);
    const list = grid.get(k);
    if (list) list.push(o); else grid.set(k, [o]);
  }
  solidCache.set(isl, grid);
  return grid;
}
/** Slide a camera position sideways out of any trunk or boulder it has entered. One grid lookup per frame. */
function avoidSolids(isl: Island, pos: THREE.Vector3, look: THREE.Vector3) {
  const grid = solidsOf(isl);
  const cx = Math.floor(pos.x / SOLID_CELL), cz = Math.floor(pos.z / SOLID_CELL);
  for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
    const list = grid.get((ix + 512) * 1024 + iz + 512);
    if (!list) continue;
    for (const o of list) {
      if (pos.y > o.top) continue;
      let dx = pos.x - o.x, dz = pos.z - o.z;
      const d = Math.hypot(dx, dz);
      if (d >= o.r) continue;
      // Dead centre: step off to the side of the line of sight.
      if (d < 1e-3) { dx = -(look.z - pos.z); dz = look.x - pos.x; }
      const l = Math.hypot(dx, dz) || 1;
      pos.x = o.x + (dx / l) * o.r;
      pos.z = o.z + (dz / l) * o.r;
    }
  }
}

/** Centre and radius of the land, so the overview frames islands of any shape and size. */
function landFrame(isl: Island): { x: number; z: number; r: number } {
  let sx = 0, sz = 0, n = 0;
  for (let j = 0; j < N; j += 2) for (let i = 0; i < N; i += 2) {
    if (isl.height[j * N + i] > 0.15) { sx += vx(i); sz += vx(j); n++; }
  }
  if (!n) return { x: 0, z: 0, r: 70 };
  const x = sx / n, z = sz / n;
  let r2 = 0;
  for (let j = 0; j < N; j += 2) for (let i = 0; i < N; i += 2) {
    if (isl.height[j * N + i] > 0.15) r2 = Math.max(r2, (vx(i) - x) ** 2 + (vx(j) - z) ** 2);
  }
  return { x, z, r: Math.sqrt(r2) };
}
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (t: number) => t * t * (3 - 2 * t);

function angleTo(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

const ANIM_INTEREST: Record<number, number> = {
  [ANIM.nuzzle]: 5, [ANIM.pounce]: 4.2, [ANIM.run]: 3.6, [ANIM.fish]: 3.6, [ANIM.stalk]: 3.6, [ANIM.groom]: 2.6,
  [ANIM.eat]: 2.6, [ANIM.drink]: 2.8, [ANIM.watch]: 2.6, [ANIM.walk]: 2.2, [ANIM.sit]: 1.6, [ANIM.loaf]: 1.3,
  [ANIM.idle]: 1.2, [ANIM.sleep]: 0.9, [ANIM.stretch]: 3.2, [ANIM.shake]: 3.4,
};
const ANIM_CAPTION: Record<number, string> = {
  [ANIM.nuzzle]: 'with a friend', [ANIM.pounce]: 'at play', [ANIM.run]: 'on the move', [ANIM.fish]: 'fishing',
  [ANIM.stalk]: 'hunting', [ANIM.groom]: 'grooming', [ANIM.eat]: 'eating', [ANIM.drink]: 'drinking',
  [ANIM.watch]: 'watching the horizon', [ANIM.walk]: 'out walking', [ANIM.sit]: 'sitting', [ANIM.loaf]: 'resting',
  [ANIM.idle]: '', [ANIM.sleep]: 'asleep', [ANIM.stretch]: 'just woken', [ANIM.shake]: 'shaking off the rain',
};

interface Shot {
  kind: 'anchor' | 'cat';
  end: number;
  start: number;
  catId: number;
  cx: number; cy: number; cz: number;     // look-at centre (anchor shots)
  radius: number; height: number; angle: number; spin: number; fov: number;
}

export function CameraRig() {
  const { camera, gl } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const s = useRef({
    mode: 'orbit' as CameraMode,
    screen: '',
    islandVersion: -1,
    // orbit: desired (d*) and smoothed values
    home: { x: 0, z: 0, dist: 150 }, lift: 0,
    tx: 0, ty: 0, tz: 0, dist: 150, yaw: -2.3, pitch: 0.5,
    dtx: 0, dtz: 0, ddist: 150, dyaw: -2.3, dpitch: 0.5,
    // free
    fx: 0, fy: 20, fz: 80, fyaw: Math.PI, fpitch: -0.15, vx: 0, vy: 0, vz: 0,
    // follow
    oyaw: 0, opitch: 0.3, odist: 5.5, lastInput: 0, ftx: 0, fty: 0, ftz: 0, followInit: false,
    // eye
    eyaw: 0,
    // cinematic
    shot: null as Shot | null, recent: [] as number[], anchorTurn: 0, fade: 0,
    // blending between modes
    blend: 1, fromPos: new THREE.Vector3(), fromQuat: new THREE.Quaternion(), fromFov: 42,
    keys: new Set<string>(),
    time: 0,
  });

  useEffect(() => {
    const el = gl.domElement;
    const st = s.current;
    // Pointers currently down: one drags (or pans with the right button / Shift), two pinch to zoom
    // and, in the overview, pan together.
    const pts = new Map<number, { x: number; y: number }>();
    let panning = false, lx = 0, ly = 0, pinch = 0;
    const modeNow = () => (st.screen === 'world' ? st.mode : 'orbit');
    const pan = (dx: number, dy: number) => {
      const k = st.ddist * 0.0016;
      const rx = Math.cos(st.dyaw), rz = -Math.sin(st.dyaw);
      const fx = Math.sin(st.dyaw), fz = Math.cos(st.dyaw);
      st.dtx += (-dx * rx - dy * fx) * k;
      st.dtz += (-dx * rz - dy * fz) * k;
      const r = Math.hypot(st.dtx, st.dtz);
      if (r > 95) { st.dtx *= 95 / r; st.dtz *= 95 / r; }
    };
    /** Zoom by a factor (k > 1 moves away); in free flight it is a push along the view instead. */
    const zoom = (k: number) => {
      const mode = modeNow();
      if (mode === 'orbit') st.ddist = clamp(st.ddist * k, 9, 320);
      else if (mode === 'follow') st.odist = clamp(st.odist * k, 2, 28);
      else if (mode === 'free') {
        const sp = -Math.log(k) * 40;
        st.vx += Math.sin(st.fyaw) * Math.cos(st.fpitch) * sp;
        st.vy += Math.sin(st.fpitch) * sp;
        st.vz += Math.cos(st.fyaw) * Math.cos(st.fpitch) * sp;
      }
    };
    const two = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
    const down = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture(e.pointerId);
      if (pts.size === 1) { panning = e.button === 2 || e.shiftKey; lx = e.clientX; ly = e.clientY; }
      else if (pts.size === 2) { const t = two(); lx = t.x; ly = t.y; pinch = t.d; }
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX; p.y = e.clientY;
      st.lastInput = st.time;
      const mode = modeNow();
      if (pts.size >= 2) {
        const t = two();
        const dx = t.x - lx, dy = t.y - ly;
        lx = t.x; ly = t.y;
        if (pinch > 0 && t.d > 0) zoom(pinch / t.d);
        pinch = t.d;
        if (mode === 'orbit') pan(dx, dy);
        return;
      }
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      if (mode === 'orbit') {
        if (panning) pan(dx, dy);
        else {
          st.dyaw -= dx * 0.005;
          st.dpitch = clamp(st.dpitch + dy * 0.004, 0.07, 1.45);
        }
      } else if (mode === 'free') {
        st.fyaw -= dx * 0.0035;
        st.fpitch = clamp(st.fpitch - dy * 0.0035, -1.3, 1.3);
      } else if (mode === 'follow') {
        st.oyaw -= dx * 0.005;
        st.opitch = clamp(st.opitch + dy * 0.004, 0.03, 1.3);
      }
    };
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      // Back to one finger: start its drag from where it is, so the view does not jump.
      if (pts.size === 1) { const [a] = [...pts.values()]; lx = a.x; ly = a.y; panning = false; pinch = 0; }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      st.lastInput = st.time;
      const d = clamp(e.deltaY, -120, 120);
      zoom(modeNow() === 'free' ? Math.exp(d * 0.00125) : Math.exp(d * (e.ctrlKey ? 0.008 : 0.0016)));
    };
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
    };
    const kd = (e: KeyboardEvent) => { if (!typing(e)) st.keys.add(e.code); };
    const ku = (e: KeyboardEvent) => st.keys.delete(e.code);
    const blur = () => st.keys.clear();
    const menu = (e: Event) => e.preventDefault();
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('contextmenu', menu);
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', blur);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('contextmenu', menu);
      window.removeEventListener('keydown', kd);
      window.removeEventListener('keyup', ku);
      window.removeEventListener('blur', blur);
    };
  }, [gl]);

  const pos = useRef(new THREE.Vector3()).current;
  const look = useRef(new THREE.Vector3()).current;
  const quat = useRef(new THREE.Quaternion()).current;
  const mat = useRef(new THREE.Matrix4()).current;
  const UP = useRef(new THREE.Vector3(0, 1, 0)).current;

  useFrame((_, rawDt) => {
    const isl = live.island;
    if (!isl) return;
    const dt = Math.min(rawDt, 0.1);
    const st = s.current;
    const state = getState();
    st.time += dt;
    const inWorld = state.screen === 'world';
    const mode: CameraMode = inWorld ? state.camera : 'orbit';
    let fov = 42;

    const startBlend = () => {
      st.blend = 0;
      st.fromPos.copy(cam.position);
      st.fromQuat.copy(cam.quaternion);
      st.fromFov = cam.fov;
    };

    // New island or screen: reset the overview to a flattering default.
    if (st.islandVersion !== state.islandVersion || st.screen !== state.screen) {
      const firstFrame = st.islandVersion < 0;
      if (st.islandVersion !== state.islandVersion || state.screen === 'home') {
        const fr = landFrame(isl);
        st.home.x = fr.x; st.home.z = fr.z; st.home.dist = clamp(fr.r * 2.25, 110, 210);
        st.dtx = fr.x; st.dtz = fr.z;
        st.ddist = st.home.dist * (state.screen === 'home' ? 1.2 : 1);
        st.dyaw = isl.lagoon ? Math.atan2(isl.lagoon.x, isl.lagoon.z) - 0.75 : -2.3;
        st.dpitch = state.screen === 'home' ? 0.25 : 0.32;
        if (viewOverride.yaw !== undefined) st.dyaw = viewOverride.yaw;
        if (viewOverride.pitch !== undefined) st.dpitch = viewOverride.pitch;
        if (viewOverride.dist !== undefined) st.ddist = viewOverride.dist;
        if (viewOverride.tx !== undefined) st.dtx = viewOverride.tx;
        if (viewOverride.tz !== undefined) st.dtz = viewOverride.tz;
      }
      st.islandVersion = state.islandVersion;
      st.screen = state.screen;
      if (firstFrame) { st.tx = st.dtx; st.tz = st.dtz; st.dist = st.ddist; st.yaw = st.dyaw; st.pitch = st.dpitch; st.blend = 1; }
      else startBlend();
    }

    if (mode !== st.mode) {
      startBlend();
      if (mode === 'free') {
        // Start free flight from wherever the camera currently is.
        const dir = cam.getWorldDirection(look);
        st.fx = cam.position.x; st.fy = cam.position.y; st.fz = cam.position.z;
        st.fyaw = Math.atan2(dir.x, dir.z);
        st.fpitch = Math.asin(clamp(dir.y, -1, 1));
        st.vx = st.vy = st.vz = 0;
      }
      if (mode === 'follow') { st.followInit = false; st.lastInput = -10; }
      if (mode === 'cinematic') { st.shot = null; st.fade = 1; }
      if (st.mode === 'cinematic') { st.fade = 0; setState({ shot: '' }); }
      st.mode = mode;
    }

    const subject: CatPose | undefined = state.selected !== null ? catWorld.get(state.selected) : undefined;

    if (mode === 'orbit' || ((mode === 'follow' || mode === 'eye') && !subject)) {
      // --- Island overview / orbit
      if (!inWorld) {
        if (state.screen === 'create' && state.focusCats) {
          const who = (state.selected !== null ? catWorld.get(state.selected) : undefined) ?? { x: isl.spawn.x, z: isl.spawn.z };
          st.dtx = who.x; st.dtz = who.z;
          st.ddist = viewOverride.dist ?? (state.selected !== null && catWorld.has(state.selected) ? 2.45 : 9.5);
          st.dpitch = viewOverride.pitch ?? (subject ? 0.095 : 0.24);
        } else if (state.screen === 'create' && viewOverride.dist === undefined) {
          st.dtx = st.home.x; st.dtz = st.home.z; st.ddist = st.home.dist; st.dpitch = 0.32;
        }
        if (state.screen === 'create' && state.focusCats && subject && viewOverride.yaw === undefined && st.time - st.lastInput > 2.5) {
          st.dyaw = angleTo(st.dyaw, subject.heading + 0.24, damp(1.6, dt));
        } else if (st.time - st.lastInput > 2.5 && viewOverride.yaw === undefined) st.dyaw += dt * (state.screen === 'create' && state.focusCats ? 0.05 : 0.022);
      }
      const k = damp(5, dt);
      st.tx += (st.dtx - st.tx) * k;
      st.tz += (st.dtz - st.tz) * k;
      st.dist += (st.ddist - st.dist) * k;
      st.yaw += (st.dyaw - st.yaw) * k;
      st.pitch += (st.dpitch - st.pitch) * k;
      st.ty += (ground(isl, st.tx, st.tz) + 0.6 - st.ty) * damp(3, dt);
      const cp = Math.cos(st.pitch);
      pos.set(st.tx + Math.sin(st.yaw) * cp * st.dist, st.ty + Math.sin(st.pitch) * st.dist, st.tz + Math.cos(st.yaw) * cp * st.dist);
      // Aim a little above the subject so the horizon and sky share the frame.
      look.set(st.tx, st.ty + st.dist * (state.screen === 'create' && state.focusCats && subject ? 0 : 0.075), st.tz);
      // Shift the framing right while a panel covers the left of the screen.
      if (state.screen === 'create' || state.screen === 'home') {
        const off = st.dist * 0.16;
        look.x -= Math.cos(st.yaw) * off;
        look.z += Math.sin(st.yaw) * off;
        pos.x -= Math.cos(st.yaw) * off;
        pos.z += Math.sin(st.yaw) * off;
      }
      // If a hill or cliff rises between the camera and its subject, lift the camera over it.
      let lift = 0;
      for (let q = 1; q <= 10; q++) {
        const f = q / 10;
        const need = ground(isl, look.x + (pos.x - look.x) * f, look.z + (pos.z - look.z) * f) + 0.6 - (look.y + (pos.y - look.y) * f);
        if (need > 0) lift = Math.max(lift, need / f);
      }
      st.lift += (lift - st.lift) * damp(lift > st.lift ? 8 : 2, dt);
      pos.y += st.lift;
      camFocus.range = clamp(st.dist * 0.75, 14, 108);
    } else if (mode === 'free') {
      // --- Free exploration: WASD / arrows or the touch stick to move, Q/E or the lift buttons for
      // down/up, drag to look. Shift hurries; so does pushing the stick to its edge.
      const kb = st.keys, ti = touchInput;
      const f = clamp((kb.has('KeyW') || kb.has('ArrowUp') ? 1 : 0) - (kb.has('KeyS') || kb.has('ArrowDown') ? 1 : 0) + ti.y, -1, 1);
      const r = clamp((kb.has('KeyD') || kb.has('ArrowRight') ? 1 : 0) - (kb.has('KeyA') || kb.has('ArrowLeft') ? 1 : 0) + ti.x, -1, 1);
      const u = clamp((kb.has('KeyE') ? 1 : 0) - (kb.has('KeyQ') ? 1 : 0) + ti.lift, -1, 1);
      const altitude = st.fy - ground(isl, st.fx, st.fz);
      const hurry = kb.has('ShiftLeft') || kb.has('ShiftRight') ? 2.6 : 1 + 1.6 * clamp((Math.hypot(ti.x, ti.y) - 0.8) / 0.2, 0, 1);
      const speed = hurry * clamp(3 + altitude * 0.35, 3.5, 22);
      const sy = Math.sin(st.fyaw), cy = Math.cos(st.fyaw);
      const wantX = (sy * f - cy * r) * speed, wantZ = (cy * f + sy * r) * speed;
      const wantY = (u + f * Math.sin(st.fpitch)) * speed * 0.8;
      const k = damp(3.2, dt);
      st.vx += (wantX - st.vx) * k;
      st.vy += (wantY - st.vy) * k;
      st.vz += (wantZ - st.vz) * k;
      st.fx += st.vx * dt; st.fy += st.vy * dt; st.fz += st.vz * dt;
      const rr = Math.hypot(st.fx, st.fz);
      if (rr > 290) { st.fx *= 290 / rr; st.fz *= 290 / rr; }
      const minY = ground(isl, st.fx, st.fz) + 0.5;
      if (st.fy < minY) st.fy += (minY - st.fy) * damp(12, dt);
      st.fy = Math.min(st.fy, 150);
      pos.set(st.fx, st.fy, st.fz);
      look.set(st.fx + sy * Math.cos(st.fpitch), st.fy + Math.sin(st.fpitch), st.fz + cy * Math.cos(st.fpitch));
      camFocus.range = clamp(30 + altitude * 1.2, 30, 108);
      fov = 50;
    } else if (mode === 'follow' && subject) {
      // --- Cat-follow: damped third-person tracking.
      const sc = subject.scale * CAT_SCALE;
      const gx = subject.x, gy = subject.y + 0.3 * sc, gz = subject.z;
      if (!st.followInit) {
        st.followInit = true;
        st.ftx = gx; st.fty = gy; st.ftz = gz;
        st.oyaw = subject.heading + Math.PI;
      }
      const k = damp(4, dt);
      st.ftx += (gx - st.ftx) * k; st.fty += (gy - st.fty) * k; st.ftz += (gz - st.ftz) * k;
      // Drift back behind the cat when it is travelling and the user is not steering.
      if (st.time - st.lastInput > 3.5 && subject.speed > 0.2) st.oyaw = angleTo(st.oyaw, subject.heading + Math.PI, damp(0.5, dt));
      const cp = Math.cos(st.opitch);
      pos.set(st.ftx + Math.sin(st.oyaw) * cp * st.odist, st.fty + Math.sin(st.opitch) * st.odist, st.ftz + Math.cos(st.oyaw) * cp * st.odist);
      look.set(st.ftx, st.fty, st.ftz);
      camFocus.range = clamp(st.odist * 3.5, 14, 80);
      fov = 44;
    } else if (mode === 'eye' && subject) {
      // --- Cat-eye: passive view from the cat's own height. No controls, no head bob.
      const sc = subject.scale * CAT_SCALE;
      st.eyaw = angleTo(st.eyaw, subject.heading, damp(2.6, dt));
      const fx = Math.sin(st.eyaw), fz = Math.cos(st.eyaw);
      const lying = subject.anim === ANIM.sleep || subject.anim === ANIM.loaf;
      const eyeH = (lying ? 0.17 : subject.anim === ANIM.sit || subject.anim === ANIM.watch ? 0.36 : subject.anim === ANIM.stretch ? 0.22 : 0.31) * sc;
      const k = damp(7, dt);
      const px = subject.x + fx * 0.3 * sc, pz = subject.z + fz * 0.3 * sc;
      const py = Math.max(subject.y, ground(isl, px, pz)) + eyeH;
      if (st.blend >= 1) { pos.lerp(v1.set(px, py, pz), k); } else pos.set(px, py, pz);
      look.set(pos.x + fx, pos.y - 0.03, pos.z + fz);
      camFocus.range = 40;
      fov = 68;
    } else {
      // --- Cinematic: scenic anchors alternate with whoever is doing something interesting.
      let shot = st.shot;
      const cats = [...catWorld.values()];
      if (!shot || st.time >= shot.end || (shot.kind === 'cat' && !catWorld.has(shot.catId))) {
        const wantCat = cats.length > 0 && (st.anchorTurn++ % 5 !== 0 || isl.anchors.length === 0);
        const dur = 15 + Math.random() * 8;
        if (wantCat) {
          let best = cats[0], bs = -1;
          for (const c of cats) {
            let score = (ANIM_INTEREST[c.anim] ?? 1) + Math.random() * 2;
            if (c.anim === ANIM.watch && atmo.sunAlt < 12 && atmo.sunAlt > -4) score += 2.5;
            const litter = ((live.cats.get(c.id)?.flags ?? 0) & 8) !== 0;   // a mother with newborn kittens
            if (litter) score += 6;
            if (st.recent.includes(c.id)) score -= litter ? 6 : 2.5;
            if (score > bs) { bs = score; best = c; }
          }
          st.recent = [...st.recent.slice(-2), best.id];
          const sc = best.scale * CAT_SCALE;
          const radius = (2.6 + Math.random() * 3.4) * Math.max(0.7, sc / 1.7);
          const height = 0.35 + Math.random() * 1.1;
          // Prefer a side that the terrain does not block.
          let angle = Math.random() * Math.PI * 2;
          for (let k2 = 0; k2 < 6; k2++) {
            const a = angle + k2 * 1.05;
            const cx = best.x + Math.sin(a) * radius, cz = best.z + Math.cos(a) * radius;
            if (ground(isl, cx, cz) < best.y + height + 0.3 && ground(isl, (cx + best.x) / 2, (cz + best.z) / 2) < best.y + height * 0.6 + 0.35) { angle = a; break; }
          }
          shot = { kind: 'cat', start: st.time, end: st.time + dur, catId: best.id, cx: best.x, cy: best.y + 0.25 * sc, cz: best.z, radius, height, angle, spin: (Math.random() < 0.5 ? -1 : 1) * (0.012 + Math.random() * 0.02), fov: 34 + Math.random() * 10 };
          const name = live.looks.get(best.id)?.name ?? '';
          const cap = ((live.cats.get(best.id)?.flags ?? 0) & 8) !== 0 ? 'with her newborn kittens' : ANIM_CAPTION[best.anim];
          setState({ shot: cap ? `${name} · ${cap}` : name });
        } else {
          const a = isl.anchors[Math.floor(Math.random() * isl.anchors.length)];
          const dx = a.px - a.lx, dz = a.pz - a.lz;
          shot = { kind: 'anchor', start: st.time, end: st.time + dur, catId: 0, cx: a.lx, cy: a.ly, cz: a.lz, radius: Math.hypot(dx, dz), height: a.py - a.ly, angle: Math.atan2(dx, dz), spin: (Math.random() < 0.5 ? -1 : 1) * (0.003 + Math.random() * 0.004), fov: 40 };
          setState({ shot: a.label });
        }
        st.shot = shot;
        st.blend = 1;
      }
      const tShot = st.time - shot.start;
      if (shot.kind === 'cat') {
        const c = catWorld.get(shot.catId)!;
        const sc = c.scale * CAT_SCALE;
        const k = damp(2.2, dt);
        shot.cx += (c.x - shot.cx) * k; shot.cy += (c.y + 0.25 * sc - shot.cy) * k; shot.cz += (c.z - shot.cz) * k;
      }
      const a = shot.angle + shot.spin * tShot;
      const radius = shot.radius * (1 - Math.min(0.12, tShot * 0.004));
      pos.set(shot.cx + Math.sin(a) * radius, shot.cy + shot.height, shot.cz + Math.cos(a) * radius);
      look.set(shot.cx, shot.cy, shot.cz);
      fov = shot.fov;
      camFocus.range = clamp(shot.radius * 3, 16, 108);
      // Dip to black between shots.
      const edge = Math.min(tShot, shot.end - st.time);
      st.fade = 1 - ease(clamp(edge / 1.1, 0, 1));
    }

    // Clipping prevention: stay out of tree trunks and boulders, and above the terrain and the water.
    if (mode !== 'eye') avoidSolids(isl, pos, look);
    const floor = ground(isl, pos.x, pos.z) + (mode === 'eye' ? 0.08 : 0.4);
    if (pos.y < floor) pos.y = floor;

    mat.lookAt(pos, look, UP);
    quat.setFromRotationMatrix(mat);
    if (st.blend < 1) {
      st.blend = Math.min(1, st.blend + dt / 1.4);
      const e = ease(st.blend);
      cam.position.lerpVectors(st.fromPos, pos, e);
      cam.quaternion.slerpQuaternions(st.fromQuat, quat, e);
      fov = st.fromFov + (fov - st.fromFov) * e;
    } else {
      cam.position.copy(pos);
      cam.quaternion.copy(quat);
    }
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    camFocus.point.copy(look);
    if (mode === 'free' || mode === 'eye') camFocus.point.copy(pos).addScaledVector(v1.copy(look).sub(pos).normalize(), camFocus.range * 0.5);

    const fadeEl = document.getElementById('fade');
    if (fadeEl) fadeEl.style.opacity = mode === 'cinematic' ? st.fade.toFixed(3) : '0';
  }, -1);

  return null;
}

const v1 = new THREE.Vector3();
