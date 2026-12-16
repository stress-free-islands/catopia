/**
 * Draws every cat from the latest simulation snapshots: interpolated motion, terrain following,
 * procedural animation, hover/selection picking and a small floating name label.
 */
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Genome, Sex } from '../sim/genetics';
import { heightAt } from '../sim/terrain';
import { ANIM, CAT_SCALE } from '../sim/types';
import { debug } from '../state/debug';
import { advanceClock, live, sampleCat } from '../state/live';
import { selectCat } from '../state/session';
import { getState, setState } from '../state/store';
import { makeRig, poseCat, type CatRig } from './catAnim';
import { DETAIL, buildCat, catGeometry } from './catModel';
import { POLY_DETAIL, buildPolyCat, polyCatGeometry } from './catModelPoly';

/**
 * Level of detail: the few cats nearest the camera wear the finely faceted mesh; every other cat
 * wears the coarse one. A cat switches to fine inside NEAR_IN metres and back beyond NEAR_OUT.
 * Fine meshes are built one at a time when first needed and freed when the cat moves away, so
 * they never cost more than NEAR_MAX meshes of memory.
 */
const NEAR_MAX = 8, NEAR_IN = 12, NEAR_OUT = 14, LOD_EVERY = 0.1;

export interface CatPose { id: number; x: number; y: number; z: number; heading: number; anim: number; scale: number; speed: number }
/** World-space cat poses for this frame, shared with the camera rig and the audio engine. */
export const catWorld = new Map<number, CatPose>();
if (debug) debug.catWorld = catWorld;

/** The smooth cat's head is drawn this much larger than the model's; the low-poly cat keeps its own proportions. */
const SOFT_HEAD = 1.21;

interface Entry {
  holder: THREE.Group; mesh: THREE.SkinnedMesh; rig: CatRig; pose: CatPose; pitch: number; init: boolean;
  far: THREE.BufferGeometry; near: THREE.BufferGeometry | null; dist: number;
  genome: Genome; sex: Sex;   // the look this mesh was built from, so an edited founder is rebuilt
  soft: boolean;              // the style it was built in
  hopH: number; ox: number; oz: number; sx: number; sz: number;   // the pounce: leap direction, offset from the simulated spot, and the offset a leap started from
  yaw: number;   // the yaw shown, which may differ from the simulated heading
}
const smoothstep = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const freeEntry = (e: Entry) => { e.far.dispose(); e.near?.dispose(); };
const nearest: Entry[] = [];

const v = new THREE.Vector3();
const at = { x: 0, z: 0, heading: 0, anim: 0 };

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function Cats() {
  const group = useRef<THREE.Group>(null!);
  const entries = useRef(new Map<number, Entry>());
  const version = useRef(-1);
  const styleRef = useRef(true);
  const lodClock = useRef(0);
  const { gl, camera } = useThree();

  useEffect(() => {
    const map = entries.current;
    return () => {
      for (const e of map.values()) freeEntry(e);
      map.clear();
      catWorld.clear();
    };
  }, []);

  // Picking: nearest cat to the pointer in screen space. Clicks only count if the pointer did not drag.
  useEffect(() => {
    const el = gl.domElement;
    let downX = 0, downY = 0;
    const pick = (ev: PointerEvent): number | null => {
      const rect = el.getBoundingClientRect();
      const px = ev.clientX - rect.left, py = ev.clientY - rect.top;
      let best: number | null = null, bd = 34;
      for (const p of catWorld.values()) {
        v.set(p.x, p.y + 0.3 * p.scale * CAT_SCALE, p.z).project(camera);
        if (v.z > 1) continue;
        const d = Math.hypot((v.x * 0.5 + 0.5) * rect.width - px, (-v.y * 0.5 + 0.5) * rect.height - py);
        if (d < bd) { bd = d; best = p.id; }
      }
      return best;
    };
    const down = (ev: PointerEvent) => { downX = ev.clientX; downY = ev.clientY; };
    const up = (ev: PointerEvent) => {
      if (ev.button !== 0 || Math.hypot(ev.clientX - downX, ev.clientY - downY) > 5) return;
      const id = pick(ev);
      const s = getState();
      if (s.screen === 'world') { if (id !== null) selectCat(id); }
      else if (s.screen === 'create' && id !== null) setState({ selected: id, focusCats: true });
    };
    const move = (ev: PointerEvent) => {
      if (ev.buttons) return;
      const id = getState().screen === 'home' ? null : pick(ev);
      if (id !== getState().hovered) setState({ hovered: id });
      el.style.cursor = id !== null ? 'pointer' : '';
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointermove', move);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointermove', move);
    };
  }, [gl, camera]);

  useFrame((_, rawDt) => {
    const isl = live.island;
    if (!isl) return;
    const dt = Math.min(rawDt, 0.1);
    const map = entries.current;

    const soft = getState().style === 'soft';
    if (version.current !== live.version || styleRef.current !== soft) {
      version.current = live.version;
      styleRef.current = soft;
      for (const [id, e] of map) {
        const look = live.looks.get(id);
        // Gone, given another look (a founder's coat changed on the creation screen), or drawn
        // in the other style: rebuild.
        if (!live.cats.has(id) || e.soft !== soft || (look && (look.genome !== e.genome || look.sex !== e.sex))) {
          group.current.remove(e.holder);
          freeEntry(e);
          map.delete(id);
          catWorld.delete(id);
        }
      }
      for (const id of live.cats.keys()) {
        const look = live.looks.get(id);
        if (map.has(id) || !look) { if (!look) version.current = -1; continue; }
        const built = soft ? buildCat(look.genome, look.sex) : buildPolyCat(look.genome, look.sex);
        const holder = new THREE.Group();
        holder.rotation.order = 'YXZ';
        holder.add(built.mesh);
        group.current.add(holder);
        map.set(id, {
          holder, mesh: built.mesh, rig: makeRig(built.bones, (id * 0.6180339) % 1),
          pose: { id, x: 0, y: 0, z: 0, heading: 0, anim: 0, scale: 1, speed: 0 }, pitch: 0, init: false,
          far: built.mesh.geometry, near: null, dist: Infinity, genome: look.genome, sex: look.sex, soft,
          hopH: 0, ox: 0, oz: 0, sx: 0, sz: 0, yaw: 0,
        });
      }
    }

    advanceClock(dt);
    const state = getState();
    const hideId = state.camera === 'eye' && state.screen === 'world' ? state.selected : null;
    for (const [id, e] of map) {
      const c = live.cats.get(id);
      if (!c) continue;
      const p = e.pose;
      if (live.preview) { at.x = c.x; at.z = c.z; at.heading = c.heading; at.anim = c.anim; }
      else sampleCat(c, live.rt, at);
      const x = at.x, z = at.z, fresh = !e.init;
      let anim = at.anim;   // the pose shown; it departs from the simulated one only to finish a pounce or walk back from one
      const moved = e.init ? Math.hypot(x - p.x, z - p.z) : 0;
      const scale = c.scale * CAT_SCALE;
      p.speed += (moved / Math.max(dt, 1e-3) - p.speed) * Math.min(1, dt * 8);
      p.x = x; p.z = z;
      p.y = heightAt(isl, x, z);
      p.heading = e.init ? lerpAngle(p.heading, at.heading, 1 - Math.exp(-dt * 9)) : at.heading;
      if (!e.init) e.yaw = at.heading;
      p.anim = at.anim;
      p.scale = c.scale;
      e.init = true;

      // A pounce leaps forward. The simulation keeps a pouncing cat at one spot, so the renderer
      // carries it most of a body length out along its heading during the leap, turns it round
      // as it crouches, and leaps it back: a cat pouncing to and fro on the spot. The leap follows
      // the pose's own cycle (1.6 s, the jump in its middle: see catAnim).
      const wasOut = Math.hypot(e.ox, e.oz) > 0.02 * scale;
      let tx = e.ox, tz = e.oz;
      if (anim === ANIM.pounce) {
        const D = 0.8 * scale;
        if (e.rig.anim !== anim) {
          // A pounce begins, or resumes after a break: carry on from where the cat is and the way
          // it faces, with the leap back if it is still out, and set the pose's clock to match.
          e.rig.anim = anim; e.rig.animTime = Math.hypot(e.ox, e.oz) > 0.5 * D ? 1.6 : 0;
          e.hopH = e.yaw;
        }
        const cyc = e.rig.animTime / 1.6, n = Math.floor(cyc), u = cyc - n;
        const out = n % 2 === 0;                       // even cycles leap out, odd ones back
        if (u < 0.45) {
          // The crouch: the cat holds its spot and, before leaping out, eases round toward the
          // way the simulation has it facing (once any turn-about is done); the leap starts here.
          if (out && (n === 0 || u > 0.35)) { const dh = lerpAngle(e.hopH, p.heading, 1 - Math.exp(-dt * 6)) - e.hopH, cap = 6 * dt; e.hopH += Math.max(-cap, Math.min(cap, dh)); }
          e.sx = e.ox; e.sz = e.oz;
        } else {
          const k = Math.min(1, (u - 0.45) / 0.37);
          const dx = out ? Math.sin(e.hopH) * D : 0, dz = out ? Math.cos(e.hopH) * D : 0;
          tx = e.sx + (dx - e.sx) * k; tz = e.sz + (dz - e.sz) * k;
        }
        // After each landing the cat turns about through the first part of the next crouch,
        // half a second, to face the way of its next leap: no snap at either end.
        e.yaw = e.hopH + (n === 0 ? 0 : Math.PI * (n - 1 + smoothstep(u / 0.35)));
        e.ox += (tx - e.ox) * (1 - Math.exp(-dt * 14)); e.oz += (tz - e.oz) * (1 - Math.exp(-dt * 14));
      } else if (wasOut) {
        // The pounce ended with the cat away from its simulated spot. A cat the simulation is
        // moving absorbs the offset over the next second or two of its run; a cat it has standing
        // still walks back at a walk. Either way it faces the way it actually travels (below).
        const moving = p.speed > 0.3 * scale;
        const k = 1 - Math.exp(-dt * (moving ? 1.5 : 4)), cap = 0.7 * scale * dt;
        let mx = -e.ox * k, mz = -e.oz * k;
        const m = Math.hypot(mx, mz);
        if (!moving && m > cap) { mx *= cap / m; mz *= cap / m; }
        e.ox += mx; e.oz += mz;
        if (!moving && !(anim === ANIM.walk || anim === ANIM.run || anim === ANIM.stalk)) anim = ANIM.walk;
      } else { e.ox = 0; e.oz = 0; }
      const hx = p.x + e.ox, hz = p.z + e.oz, hy = e.ox || e.oz ? heightAt(isl, hx, hz) : p.y;
      // The distance the mesh itself travels drives the gait, and the way it travels its facing.
      const mvx = fresh ? 0 : hx - e.holder.position.x, mvz = fresh ? 0 : hz - e.holder.position.z, mv = Math.hypot(mvx, mvz);
      if (anim !== ANIM.pounce) {
        const want = mv > 0.3 * scale * dt && (wasOut || moved > 0) ? Math.atan2(mvx, mvz) : p.heading;
        const dy = lerpAngle(e.yaw, want, 1 - Math.exp(-dt * 10)) - e.yaw, cap = 6 * dt;
        e.yaw += Math.max(-cap, Math.min(cap, dy));   // the short way round, at no more than a cat's turn
      }
      const yaw = e.yaw;

      // Lean with the slope when standing or moving; resting cats lie flat on the ground.
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const len = 0.22 * scale;
      const upright = anim === ANIM.walk || anim === ANIM.run || anim === ANIM.idle || anim === ANIM.stalk || anim === ANIM.stretch || anim === ANIM.shake;
      const slope = Math.atan2(heightAt(isl, hx - fx * len, hz - fz * len) - heightAt(isl, hx + fx * len, hz + fz * len), len * 2);
      e.pitch += ((upright ? slope : slope * 0.6) - e.pitch) * (1 - Math.exp(-dt * 8));

      e.holder.position.set(hx, hy, hz);
      e.holder.rotation.set(e.pitch, yaw, 0);
      e.holder.scale.setScalar(scale);
      e.holder.visible = id !== hideId;
      const kitten = c.scale < 0.78 ? 1 + (0.78 - c.scale) * 0.75 : 1;
      poseCat(e.rig, anim, mv / scale, dt, kitten * (e.soft ? SOFT_HEAD : 1), state.hovered === id || state.selected === id);
      catWorld.set(id, p);
    }

    // Level of detail, a few times a second: fine meshes for the nearest cats, coarse for the rest.
    lodClock.current += dt;
    if (lodClock.current >= LOD_EVERY) {
      lodClock.current = 0;
      nearest.length = 0;
      for (const e of map.values()) {
        e.dist = Math.hypot(e.pose.x - camera.position.x, e.pose.y - camera.position.y, e.pose.z - camera.position.z);
        if (e.init && e.holder.visible && e.dist < (e.near ? NEAR_OUT : NEAR_IN)) nearest.push(e);
      }
      nearest.sort((a, b) => a.dist - b.dist);
      nearest.length = Math.min(nearest.length, NEAR_MAX);
      let built = false;
      for (const e of map.values()) {
        if (nearest.includes(e)) {
          if (!e.near && !built) {
            const look = live.looks.get(e.pose.id);
            if (look) { e.near = e.soft ? catGeometry(look.genome, look.sex, DETAIL.near) : polyCatGeometry(look.genome, look.sex, POLY_DETAIL.near); built = true; }   // at most one build per pass
          }
          if (e.near && e.mesh.geometry !== e.near) e.mesh.geometry = e.near;
        } else if (e.near) {
          e.mesh.geometry = e.far;
          e.near.dispose();
          e.near = null;
        }
      }
    }

    // Floating name label: the hovered cat, or the selected cat in Follow and Cinematic, where
    // the camera is on it anyway. The Overview and Explore stay clean (a label sitting in a free
    // look round the island gets in the way), so there a name appears only while the pointer is
    // on a cat.
    const label = document.getElementById('cat-label');
    if (label) {
      const named = state.screen === 'world' && (state.camera === 'follow' || state.camera === 'cinematic') && state.selected !== null;
      const who = state.hovered !== null ? catWorld.get(state.hovered) : named ? catWorld.get(state.selected!) : undefined;
      const name = who ? live.looks.get(who.id)?.name : undefined;
      if (who && name) {
        v.set(who.x, who.y + 0.52 * who.scale * CAT_SCALE, who.z).project(camera);
        const rect = gl.domElement.getBoundingClientRect();
        if (v.z < 1) {
          label.textContent = name;
          label.style.opacity = '1';
          label.style.transform = `translate(-50%, -100%) translate(${((v.x * 0.5 + 0.5) * rect.width).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * rect.height - 8).toFixed(1)}px)`;
        } else label.style.opacity = '0';
      } else label.style.opacity = '0';
    }
  }, -2);

  return <group ref={group} />;
}
