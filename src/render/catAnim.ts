/**
 * Lightweight procedural animation: each behaviour is a target pose (joint angles) plus small
 * cyclic motions; the rig eases toward it. No animation clips, no per-vertex work on the CPU.
 *
 * The poses follow how cats really carry themselves (the cat in the film "Flow" was the
 * reference for how much posture, ears, tail and eyes can say without a word): an upright sit
 * with the tail wrapped round the paws, slow blinks and ear swivels while sitting, a long
 * stretch on waking, a shake on reaching shelter from the rain, ears pinned back at a run or
 * while rubbing a friend and pricked forward on the hunt. The mesh is the cat's fur envelope,
 * not a hard body: a resting cat's legs fold into the torso as fur compresses, so the sit and
 * the lying poses tuck the limbs deep into the body rather than holding them apart.
 */
import * as THREE from 'three';
import { ANIM } from '../sim/types';
import { B, BONE_COUNT, ELBOW_BACK, ELBOW_Y, HIP_Z, HOCK_BACK, HOCK_Y, KNEE_FWD, KNEE_Y, SHOULDER_Z } from './catModel';

export interface CatRig {
  bones: THREE.Bone[];
  rot: Float32Array;     // current joint Euler angles, 3 per bone
  rootY: number;
  eye: number;
  phase: number;         // gait phase
  time: number;
  animTime: number;      // seconds in the current animation
  anim: number;
  seed: number;
  baseY: number[];       // rest-pose y of each bone (root offsets are applied on top)
  baseZ: number[];       // rest-pose z of each bone (shoulders and hips slide on top while walking)
  slide: Float32Array;   // current fore-aft slide of each leg's top joint
}

export function makeRig(bones: THREE.Bone[], seed: number): CatRig {
  return {
    bones, rot: new Float32Array(BONE_COUNT * 3), rootY: 0, eye: 1, phase: seed * 6.28, time: seed * 50,
    animTime: 0, anim: -1, seed, baseY: bones.map((b) => b.position.y), baseZ: bones.map((b) => b.position.z),
    slide: new Float32Array(4),
  };
}

const T = new Float32Array(BONE_COUNT * 3);
const SL = new Float32Array(4);
let tRootY = 0;
let tEye = 1;
let earX = 0, earOut = 0;   // ear carriage: forward (+) or pinned back (-), and turned out to the sides
const set = (b: number, x: number, y = 0, z = 0) => { T[b * 3] = x; T[b * 3 + 1] = y; T[b * 3 + 2] = z; };
const add = (b: number, x: number, y = 0, z = 0) => { T[b * 3] += x; T[b * 3 + 1] += y; T[b * 3 + 2] += z; };
/** Fold both front legs: upper arm, forearm, and the paw's flex at the wrist (0 keeps it square to the forearm). */
const fore = (fu: number, fl: number, fp = 0) => { set(B.FLU, fu); set(B.FRU, fu); set(B.FLL, fl); set(B.FRL, fl); set(B.FLP, fp); set(B.FRP, fp); };
const FRONT_PAW = [B.FLP, B.FRP] as const;
const ears = (x: number, out: number) => { earX = x; earOut = out; };

/**
 * Gaits. Each foot is planted on the ground and travels straight back under the body while the
 * body moves over it, then lifts and swings forward to land again. Feet are placed by two-bone
 * IK, so a planted paw stays put instead of sliding. `stride` is the distance the body covers
 * in one full cycle, in model units; `duty` the share of the cycle each foot spends on the
 * ground; `off` each leg's place in the cycle (front left, front right, back left, back right).
 */
interface Gait { stride: number; duty: number; lift: number; crouch: number; off: readonly number[] }
// A cat's walk is a four-beat lateral sequence: left hind, left fore, right hind, right fore.
const WALK: Gait = { stride: 0.34, duty: 0.6, lift: 0.026, crouch: 0.007, off: [0.25, 0.75, 0, 0.5] };
// Running is a rotary gallop: both hind feet, then both fore feet.
const RUN: Gait = { stride: 0.62, duty: 0.36, lift: 0.05, crouch: 0.02, off: [0.58, 0.48, 0.02, 0.1] };
const STALK: Gait = { stride: 0.2, duty: 0.72, lift: 0.018, crouch: 0.075, off: [0.25, 0.75, 0, 0.5] };
export const strideOf = (anim: number) => (anim === ANIM.run ? RUN : anim === ANIM.stalk ? STALK : WALK).stride;

/**
 * The legs as the rig builds them (see the pivots in catModel.ts): the top joint HIP_H above the
 * ground, the paw back under it. A front leg is upper arm and forearm, folding backward at the
 * elbow. A hind leg is thigh, shin and foot: the knee folds forward and the hock backward, as a
 * cat's do. Segment angles here are measured from straight down, positive swinging the lower end
 * backward. `slide` is how far the shoulder or hip follows the foot fore and aft, as a share of
 * the foot's travel.
 */
const HIP_H = 0.19;
const LEGS = [
  { up: B.FLU, slide: 0.36 }, { up: B.FRU, slide: 0.36 },
  { up: B.BLU, slide: 0.3 }, { up: B.BRU, slide: 0.3 },
];
const F1 = Math.hypot(ELBOW_BACK, HIP_H - ELBOW_Y), F2 = Math.hypot(ELBOW_BACK, ELBOW_Y);
const FA1 = Math.atan2(ELBOW_BACK, HIP_H - ELBOW_Y), FA2 = Math.atan2(-ELBOW_BACK, ELBOW_Y);
const H1 = Math.hypot(KNEE_FWD, HIP_H - KNEE_Y), H2 = Math.hypot(KNEE_FWD + HOCK_BACK, KNEE_Y - HOCK_Y), H3 = Math.hypot(HOCK_BACK, HOCK_Y);
const HA1 = Math.atan2(-KNEE_FWD, HIP_H - KNEE_Y), HA2 = Math.atan2(KNEE_FWD + HOCK_BACK, KNEE_Y - HOCK_Y), HA3 = Math.atan2(-HOCK_BACK, HOCK_Y);
const HIND = [[B.BLU, B.BLK, B.BLL, B.BLP], [B.BRU, B.BRK, B.BRL, B.BRP]] as const;
const acosC = (x: number) => Math.acos(Math.max(-1, Math.min(1, x)));

/** The two angles of a two-segment chain (lengths l1, l2) from its top to (tz, ty); fold > 0 bends the middle joint backward. */
function twoBone(l1: number, l2: number, tz: number, ty: number, fold: number): [number, number] {
  const d = Math.min(Math.hypot(tz, ty), (l1 + l2) * 0.9995);
  const aim = Math.atan2(-tz, -ty);
  const a = acosC((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d));
  const b = acosC((l2 * l2 + d * d - l1 * l1) / (2 * l2 * d));
  return [aim + fold * a, aim - fold * b];
}

/**
 * Bend front leg j (0 or 1) so its paw reaches (tz, ty) measured from the shoulder joint in world
 * axes (z forward, y up). `pitch` is the nose-down pitch of the body part the leg hangs from,
 * which the joint angles are relative to.
 */
function ik(j: number, tz: number, ty: number, pitch = 0) {
  const [p1, p2] = twoBone(F1, F2, tz, ty, 1);
  set(LEGS[j].up, p1 - FA1 - pitch);
  set(LEGS[j].up + 1, p2 - p1 + FA1 - FA2);
  // The paw flexes at the wrist to stay level, so it lies flat when the forearm is stretched out
  // along the ground, and does not point its toes down as the leg swings back.
  set(FRONT_PAW[j], Math.max(-0.6, Math.min(1.6, FA2 - p2)));
}

/**
 * Pose hind leg j (0 left, 1 right) by the world angles of its thigh, shin and foot, given the
 * pelvis pitch. The toes flex at the ball of the foot to stay level with the ground, so the paw
 * lies flat whether the cat stands on its toes or sits with the foot laid down.
 */
function hindOne(j: number, t1: number, t2: number, t3: number, hips: number) {
  const [up, kn, lo, toe] = HIND[j];
  set(up, t1 - HA1 - hips);
  set(kn, t2 - t1 - (HA2 - HA1));
  set(lo, t3 - t2 - (HA3 - HA2));
  set(toe, HA3 - t3);
}
const hind = (t1: number, t2: number, t3: number, hips = 0) => { hindOne(0, t1, t2, t3, hips); hindOne(1, t1, t2, t3, hips); };

/**
 * Bend hind leg j (0 or 1) so its paw reaches (tz, ty) from the hip joint, with the foot at the
 * world angle `foot` (by default as it stands): the hock follows from the paw, and thigh and shin
 * meet it with the knee forward.
 */
function ikHind(j: number, tz: number, ty: number, pitch = 0, foot = HA3) {
  const [p1, p2] = twoBone(H1, H2, tz + H3 * Math.sin(foot), ty + H3 * Math.cos(foot), -1);
  hindOne(j, p1, p2, foot, pitch);
}

// Where the shoulder and hip joints are once the body is posed: the hips bone turns about
// (0.215, -0.13), the spine about a point 0.13 ahead of it, and the leg roots hang 0.025 below,
// the shoulder SHOULDER_Z ahead of the spine's pivot and the hip HIP_Z behind the body's centre.
const turn = (a: number, y: number, z: number): [number, number] => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
function shoulderAt(hips: number, spine: number): [number, number] {
  const [y1, z1] = turn(hips, 0, 0.13), [y2, z2] = turn(hips + spine, -0.025, SHOULDER_Z);
  return [0.215 + tRootY + y1 + y2, -0.13 + z1 + z2];
}
function hipAt(hips: number): [number, number] {
  const [y, z] = turn(hips, -0.025, HIP_Z + 0.13);
  return [0.215 + tRootY + y, -0.13 + z];
}
/** Stand the front paws on the ground `ahead` of the shoulder joint, given the body's pose. */
function plantFront(hips: number, spine: number, ahead: number, lift = 0) {
  const [y] = shoulderAt(hips, spine);
  ik(0, ahead, lift - y, hips + spine); ik(1, ahead, lift - y, hips + spine);
}
function plantHind(hips: number, ahead: number, lift = 0, foot = HA3) {
  const [y] = hipAt(hips);
  ikHind(0, ahead, lift - y, hips, foot); ikHind(1, ahead, lift - y, hips, foot);
}

function gait(g: Gait, ph: number, rootY: number) {
  const p = ph / (Math.PI * 2);
  const S = g.duty * g.stride;          // how far a planted foot travels back under the body
  const m = -S * (1 - g.duty) / g.duty; // its speed then, in swing time: the swing starts and ends at it
  for (let j = 0; j < 4; j++) {
    const L = LEGS[j];
    let u = (p + g.off[j]) % 1;
    if (u < 0) u += 1;
    let fz: number, fy: number;
    if (u < g.duty) {
      fz = S / 2 - S * (u / g.duty);
      fy = 0;
    } else {
      // Swing: a Hermite curve from back to front that leaves and meets the ground at stance speed.
      const t = (u - g.duty) / (1 - g.duty), t2 = t * t, t3 = t2 * t;
      fz = (2 * t3 - 3 * t2 + 1) * (-S / 2) + (t3 - 2 * t2 + t) * m + (-2 * t3 + 3 * t2) * (S / 2) + (t3 - t2) * m;
      fy = g.lift * Math.sin(Math.PI * t);
    }
    const dz = L.slide * fz;
    SL[j] = dz;
    if (j < 2) ik(j, fz - dz, fy - (HIP_H + rootY));
    // A hind foot stands on its toes: it leans back as the leg reaches forward, forward as it
    // pushes off behind, and folds under the hock in the swing.
    else ikHind(j - 2, fz - dz, fy - (HIP_H + rootY), 0, HA3 - 3 * fz + 0.6 * (fy / g.lift));
  }
}

function tailSway(t: number, seed: number, lift: number, amp: number) {
  set(B.T1, lift, Math.sin(t * 1.1 + seed) * 0.25 * amp);
  set(B.T2, lift * 0.6, Math.sin(t * 1.1 + seed - 0.9) * 0.32 * amp);
  set(B.T3, lift * 0.5, Math.sin(t * 1.1 + seed - 1.8) * 0.38 * amp);
}

/**
 * The tail laid on the ground and curled round the body to one side. Tail angles are each
 * segment's own pitch from level and its turn from the segment before (see poseCat), so x1..x3
 * take the tail from the height of its root down onto the ground and along it.
 */
function tailWrap(side: number, x1: number, x2: number, x3: number) {
  set(B.T1, x1, 1.4 * side);
  set(B.T2, x2, 0.9 * side);
  set(B.T3, x3, 0.6 * side);
}
/** Tail pitches that bring a tail rooted `h` above the ground down onto it over two segments. */
const TAIL_DOWN = (h: number): [number, number, number] => { const a = -Math.asin(Math.min(1, h / 0.2)); return [a, 0, -a]; };

/** A slow blink: eyes closing over most of a second and opening again, as a content cat does. */
function slowBlink(t: number, seed: number, every: number) {
  const u = (t + seed * 29) % every;
  if (u < 1.8) tEye = Math.min(tEye, 1 - 0.9 * Math.pow(Math.sin((u / 1.8) * Math.PI), 0.6));
}

/** Ears turning one at a time to sounds, as a sitting cat's do. */
function earSwivel(t: number, seed: number) {
  const u = (t + seed * 17) % 7.3, v = (t + seed * 5 + 3.1) % 9.1;
  if (u < 1.1) add(B.EARL, 0, -0.5 * Math.sin((u / 1.1) * Math.PI));
  if (v < 1.1) add(B.EARR, 0, 0.5 * Math.sin((v / 1.1) * Math.PI));
}

// The sit: pelvis on the ground with the hip joint SIT_HIP_H above it, the back rising at about
// 40 degrees, chest lifted as high as the straight forelegs allow, head level.
const SIT_HIPS = -0.7, SIT_SPINE = 0.28, SIT_HIP_H = 0.029;
const SIT_ROOT = SIT_HIP_H - 0.215 - turn(SIT_HIPS, -0.025, HIP_Z + 0.13)[0];
function sitBase(t: number, seed: number) {
  tRootY = SIT_ROOT + Math.sin(t * 1.4 + seed) * 0.0015;   // breathing
  set(B.HIPS, SIT_HIPS);
  set(B.SPINE, SIT_SPINE);
  set(B.HEAD, 0.5 + Math.sin(t * 0.5 + seed * 2) * 0.03, Math.sin(t * 0.31 + seed * 4) * 0.3);
  // Forelegs straight down from the shoulder, close together. The hind legs fold as a sitting
  // cat's do: from the hip joint, now low by the ground, the thigh points forward and up to the
  // knee, which shows as the rounded front of the haunch about a third of the way up the body;
  // the shin runs from the knee back down to the hock on the ground beneath the hip; and the
  // foot lies flat on the ground pointing forward and a little outward, toes outside and behind
  // the front paws. Knees and feet are turned out, so the haunches spread into a broad soft base.
  plantFront(SIT_HIPS, SIT_SPINE, -0.01);
  hind(-2.18, 0.84, -1.5, SIT_HIPS);
  add(B.BLU, 0, 0, 0.1); add(B.BRU, 0, 0, -0.1); add(B.BLL, 0, 0, 0.25); add(B.BRL, 0, 0, -0.25);
  tailWrap(seed > 0.5 ? 1 : -1, 0, 0, 0);
  ears(0.1, 0);
}

// Lying down: the body on the ground, forelegs folded under the chest, hind legs under the
// haunches: thigh forward and up along the flank, shin down to the hock on the ground, foot flat
// forward under the belly.
function lieBase() {
  tRootY = -0.125;
  fore(1.0, 0.3);
  hind(-1.9, 0.54, -1.5);
}

function target(rig: CatRig) {
  T.fill(0);
  SL.fill(0);
  tRootY = 0;
  tEye = 1;
  earX = 0; earOut = 0;
  const t = rig.time, seed = rig.seed, ph = rig.phase, at = rig.animTime;
  switch (rig.anim) {
    case ANIM.walk: {
      // A level back: the body dips slightly twice a cycle, as each hind foot takes the weight.
      tRootY = -WALK.crouch - 0.003 * Math.cos(ph * 2);
      gait(WALK, ph, tRootY);
      // Only a trace of side-to-side sway: the legs are placed in the body's own plane, so a
      // swaying spine would drag the planted paws sideways. The head glances about as it goes.
      set(B.SPINE, 0, 0.015 * Math.sin(ph));
      set(B.HEAD, 0.06 + 0.02 * Math.cos(ph * 2), -0.04 * Math.sin(ph) + Math.sin(t * 0.29 + seed * 6) * 0.2);
      // Tail carriage is a matter of temperament: some cats stroll with it high, some low.
      tailSway(t, seed, 0.35 + seed * 0.45, 0.8);
      break;
    }
    case ANIM.run: {
      tRootY = -RUN.crouch + 0.022 * Math.max(0, Math.sin(ph + 0.5));
      gait(RUN, ph, tRootY);
      set(B.HIPS, 0.08 * Math.sin(ph));
      set(B.SPINE, -0.12 * Math.sin(ph));
      set(B.HEAD, -0.08 + 0.05 * Math.sin(ph));
      tailSway(t, seed, 0.25, 0.5);
      ears(-0.5, 0.25);
      break;
    }
    case ANIM.sit:
    case ANIM.watch:
      sitBase(t, seed);
      if (rig.anim === ANIM.watch) set(B.HEAD, 0.42, Math.sin(t * 0.17 + seed * 5) * 0.22);
      // The tail tip stirs now and then; a slow blink; ears turning to sounds.
      add(B.T3, 0, Math.max(0, Math.sin(t * 0.7 + seed)) * Math.sin(t * 5) * 0.22);
      slowBlink(t, seed, 11.5);
      earSwivel(t, seed);
      break;
    case ANIM.groom: {
      // A grooming round, as cats do it: lick a forepaw, wipe it over the face and ear, then
      // turn to wash a flank. The poses were solved on the rig itself, and so were the moves
      // between them: poses ease in a straight line through joint angles, and the straight line
      // from mouth to ear, or from ear to ground, runs through the head. So the paw swings out to
      // the side (the shoulder turned outward), travels, and swings back in, a step at a time.
      sitBase(t, seed);
      const u = (at + seed * 14) % 15;
      const OUT = 0.5;   // shoulder turned outward while the paw travels past the head
      if (u < 6) {
        // Lick: the forepaw curled up under the mouth (elbow bent, so the paw meets the muzzle
        // rather than passing into it), the head dipping to it two or three times a second.
        const lick = Math.max(0, Math.sin(t * 16));
        set(B.SPINE, 0.3);
        set(B.FLU, -1.51 + Math.sin(t * 1.3) * 0.05); set(B.FLL, -0.24);
        set(B.HEAD, 0.38 + lick * 0.09, 0.3, 0.08);
        tEye = 0.45;
      } else if (u < 9) {
        // Wipe: the wet paw swept over the cheek and ear, the head tilted into it, that ear folded flat.
        set(B.SPINE, 0.32);
        if (u < 6.35) {
          // Swing the paw out from the mouth...
          set(B.FLU, -1.51, 0, OUT); set(B.FLL, -0.24); set(B.HEAD, 0.38, 0.3, 0.08);
        } else if (u < 6.7) {
          // ...raise it beside the head as the head tilts toward it...
          set(B.FLU, -2.32, 0, OUT); set(B.FLL, -0.65); set(B.HEAD, 0.62, 0.42, 0.38);
        } else {
          // ...and bring it in against the cheek, wiping.
          const sweep = Math.sin(t * 4.2);
          set(B.FLU, -2.3 + sweep * 0.315); set(B.FLL, -0.645 - sweep * 0.205);
          set(B.HEAD, 0.62 + sweep * 0.08, 0.42, 0.38);
        }
        add(B.EARL, -0.6, 0, -0.3);
        tEye = 0.2;
      } else if (u < 9.7) {
        // Done wiping: swing the paw out from the cheek, then lower it to the ground.
        if (u < 9.35) { set(B.SPINE, 0.32); set(B.FLU, -2.32, 0, OUT); set(B.FLL, -0.65); set(B.HEAD, 0.62, 0.42, 0.38); }
        else set(B.FLU, 0.47, 0, OUT);
        tEye = 0.4;
      } else {
        // Flank: the forequarters curled round to the left and the head turned right back over
        // the shoulder, muzzle down in the fur of the upper flank, nodding as it licks. (The head's
        // pitch is applied about the body's own side axis, after the turn: with the head facing
        // backward, pitching it down means a negative angle.)
        set(B.SPINE, 0.1, 0.95, 0.15);
        set(B.HEAD, -1.1 - Math.max(0, Math.sin(t * 14)) * 0.08, 2.8, 0.5);
        tEye = 0.4;
      }
      ears(-0.15, 0.2);
      break;
    }
    case ANIM.fish: {
      // Sitting, but leaning forward over the water on bent forelegs, intent on it.
      sitBase(t, seed);
      set(B.HIPS, -0.55);
      plantFront(-0.55, SIT_SPINE, 0.02);
      set(B.HEAD, 0.62, Math.sin(t * 0.5 + seed) * 0.12);
      const cyc = (at + seed * 5) % 5.5;
      if (cyc < 0.5) {
        const k = Math.sin((cyc / 0.5) * Math.PI);
        add(B.FRU, -k * 1.4); add(B.FRL, -k * 0.2);
      }
      add(B.T3, 0, Math.sin(t * 4) * 0.2);
      ears(0.25, -0.05);
      break;
    }
    case ANIM.sleep: {
      // Two of the ways cats really sleep, never with the head held up. Half of them lie
      // sphinx-fashion: chest on the ground, upper arms sloping forward to elbows on the ground,
      // forearms flat ahead, and the neck sloping down to lay the head on the paws, cheek first.
      // The others curl in a crescent: the back bowed round, the head tucked in and resting on
      // the ground by the flank, the tail wrapped round the body toward the nose.
      // A third of them sleep on one side with the legs stretched out and the head on the ground.
      lieBase();
      const kind = seed > 0.66 ? 0 : seed > 0.33 ? 1 : 2;
      const s = (seed * 7) % 1 > 0.5 ? 1 : -1;   // which side the head turns to, or lies on
      if (kind === 0) {
        // The chest rests on the elbows rather than sinking to the ground, the forearms lie level
        // on the ground side by side, and the neck dips so the chin and muzzle come down onto
        // them, the head rolled a little to one side. Measured in the browser: the lowest point
        // of the head sits on the top of the forearms, just behind the wrists.
        tRootY = -0.08 + Math.sin(t * 1.3) * 0.003;
        set(B.HIPS, 0, -0.2 * s);
        set(B.SPINE, 0.42, 0.2 * s, 0.08 * s);
        set(B.NECK, 0.45);
        set(B.HEAD, -0.42, 0.3 * s, 0.4 * s);
        fore(-2.05, 0.3, 1.28);   // forearms flat ahead, paws flexed down at the wrist to lie flat
        add(B.FLU, 0, 0, -0.12); add(B.FRU, 0, 0, 0.12);   // drawn together under the chin
        set(B.T1, -0.5, 1.3 * s); set(B.T2, -0.3, 1.1 * s); set(B.T3, 0.8, 0.9 * s);
      } else {
        // Rolled onto the right side (s = 1) or the left: the body turned about its own axis
        // until that flank is on the ground, the legs then swinging in the ground plane. The
        // spine and neck bend toward the ground side so the cheek rests on it; the upper pair of
        // legs is laid down on the lower pair.
        tRootY = -0.15 + Math.sin(t * 1.3) * 0.003;
        const roll = kind === 1 ? 1.25 : 1.45;
        set(B.HIPS, 0, 0, roll * s);
        if (kind === 1) {
          set(B.SPINE, 0.05, -0.05 * s);
          set(B.HEAD, 0.15, -0.15 * s, 0.1 * s);
          fore(-0.6, 0.25); hind(-0.4, 0.5, 0.2);
          set(B.T1, 0, -0.6 * s); set(B.T2, 0, -0.5 * s); set(B.T3, 0, -0.3 * s);
        } else {
          // The crescent: the spine flexed so the back bows round (that plane now lies along the
          // ground), legs drawn up, chin tucked toward the chest by the paws, tail round to the nose.
          // (The head is turned a little away from the ground: with the body rolled this far, the
          // cheek is a full head's half-width below the skull's centre.)
          set(B.SPINE, 0.6, 0);
          set(B.HEAD, 0.3, 0.12 * s, 0.1 * s);
          fore(-1.2, 1.9); hind(-1.7, 0.5, -0.9);
          set(B.T1, 0, -1.3 * s); set(B.T2, 0, -1.1 * s); set(B.T3, 0, -0.9 * s);
          for (const b of s > 0 ? [B.FLU, B.BLU] : [B.FRU, B.BRU]) add(b, 0, 0, -0.25 * s);
        }
        const [a1, , a3] = TAIL_DOWN(0.075);
        add(B.T1, a1); add(B.T3, a3);
        // The lower pair of legs, which the body's roll short of 90 degrees would point into the ground, lifted level.
        for (const b of s > 0 ? [B.FRU, B.BRU] : [B.FLU, B.BLU]) add(b, 0, 0, (Math.PI / 2 - roll) * 1.0 * s);
      }
      tEye = 0.07;
      ears(-0.3, 0.4);
      break;
    }
    case ANIM.loaf:
      lieBase();
      set(B.HEAD, 0.08, Math.sin(t * 0.23 + seed * 3) * 0.4);
      tailWrap(seed > 0.5 ? 1 : -1, ...TAIL_DOWN(0.12));
      tRootY += Math.sin(t * 1.2 + seed) * 0.002;
      tEye = 0.75;
      slowBlink(t, seed, 9);
      ears(-0.05, 0.2);
      break;
    case ANIM.eat:
    case ANIM.drink: {
      const fast = rig.anim === ANIM.drink;
      set(B.HIPS, 0.2);
      tRootY = -0.012;
      plantFront(0.2, 0, 0.02);
      plantHind(0.2, 0);
      set(B.HEAD, (fast ? 0.86 : 0.74) + Math.sin(t * (fast ? 9 : 6.5)) * (fast ? 0.045 : 0.075), Math.sin(t * 0.8) * 0.06);
      tailSway(t, seed, 0.2, 0.6);
      ears(-0.1, 0.15);
      break;
    }
    case ANIM.pounce: {
      const u = (at % 1.6) / 1.6;
      if (u < 0.45 || u > 0.82) {
        // Crouch and wiggle before the leap (and land back into it).
        tRootY = -0.06;
        set(B.HIPS, 0.12, Math.sin(t * 15) * 0.07 * (u < 0.45 ? 1 : 0));
        plantFront(0.12, 0, 0.01);
        plantHind(0.12, 0, 0, -1.0);   // hocks down near the ground, knees up by the flanks
        set(B.HEAD, -0.05);
        tailSway(t * 3, seed, 0.35, 1.2);
        ears(0.25, -0.05);
      } else {
        const k = (u - 0.45) / 0.37;
        tRootY = Math.sin(k * Math.PI) * 0.2;
        set(B.HIPS, -0.38 + k * 0.62);
        fore(-1.03, 0.02);
        hind(0.6, 0.9, 0.9, -0.38 + k * 0.62);   // hind legs stretched out behind
        set(B.HEAD, 0.25);
        tailSway(t, seed, 0.75, 0.4);
        ears(-0.3, 0.2);
      }
      break;
    }
    case ANIM.stalk: {
      tRootY = -STALK.crouch;
      gait(STALK, ph, tRootY);
      set(B.HIPS, 0.05);
      set(B.HEAD, -0.08);
      set(B.T1, -0.15); set(B.T2, 0.05); set(B.T3, 0.1, Math.sin(t * 5.5) * 0.35);
      ears(0.3, -0.05);
      break;
    }
    case ANIM.nuzzle:
      // The partner stands at this cat's left (see nuzzleTick in behavior.ts): turn the head that
      // way, lean into the partner and rub along its cheek, eyes half closed, ears laid back.
      set(B.HEAD, 0.14 + Math.sin(t * 1.7 + seed) * 0.08, -0.26 + Math.sin(t * 1.7 + seed) * 0.05, 0.16 + Math.sin(t * 1.7 + seed + 1.2) * 0.06);
      set(B.SPINE, 0, -0.08, Math.sin(t * 1.7 + seed) * 0.04);
      set(B.T1, 1.15); set(B.T2, 0.12); set(B.T3, -0.35 + Math.sin(t * 9) * 0.1, 0.25);
      tEye = 0.5;
      ears(-0.35, 0.3);
      break;
    case ANIM.stretch: {
      // Waking up: first the long bow, forelegs reaching out along the ground, chest down and
      // rump high; then up, back arched; then one hind leg stretched out behind.
      if (at < 2.6) {
        const k = Math.min(1, at / 0.8);
        tRootY = -0.01;
        set(B.HIPS, 0.52 * k);
        set(B.SPINE, 0.12 * k);
        plantFront(0.52 * k, 0.12 * k, 0.06 + 0.12 * k);
        plantHind(0.52 * k, 0.01);
        set(B.HEAD, -0.95 * k);
        set(B.T1, 0.6); set(B.T2, 0.1); set(B.T3, 0.05);
        tEye = 0.2;
        ears(-0.35, 0.25);
      } else if (at < 4.1) {
        tRootY = 0;
        set(B.HIPS, -0.4);
        set(B.SPINE, 0.8);
        plantFront(-0.4, 0.8, -0.01);
        plantHind(-0.4, 0.01);
        set(B.HEAD, 0.45);
        set(B.T1, -0.3); set(B.T2, 0.1);
        tEye = 0.3;
        ears(-0.2, 0.2);
      } else {
        // One hind leg out behind, toes pointed, then shaken back under.
        const k = Math.min(1, (at - 4.1) / 0.5);
        set(B.HEAD, Math.sin(t * 0.23 + seed) * 0.07, Math.sin(t * 0.37 + seed * 3) * 0.2);
        plantFront(0, 0, 0);
        ikHind(0, 0, -HIP_H);
        const sh = Math.sin(at * 30) * 0.08 * (at > 5.1 ? 1 : 0);
        hindOne(1, HA1 + (1.75 - HA1) * k, HA2 + (1.6 - HA2) * k, HA3 + (1.9 - HA3) * k + sh, 0);
        add(B.BRU, 0, 0, -0.1 * k);
        tailSway(t, seed, 0.6, 0.8);
      }
      break;
    }
    case ANIM.shake: {
      // Shaking the wet off: a fast twist that starts at the head and runs down the body.
      const env = at < 1.0 ? 1 : Math.max(0, 1 - (at - 1.0) / 0.4), w = at * 70;
      plantFront(0, 0, 0); plantHind(0, 0);
      set(B.HEAD, 0.12, Math.sin(w) * 0.3 * env, Math.sin(w) * 0.6 * env);
      set(B.SPINE, 0, Math.sin(w - 1.3) * 0.08 * env, Math.sin(w - 1.3) * 0.35 * env);
      set(B.HIPS, 0, 0, Math.sin(w - 2.6) * 0.25 * env);
      set(B.T1, 0.4, 0, Math.sin(w - 3.5) * 0.4 * env); set(B.T2, 0, 0, Math.sin(w - 4.2) * 0.4 * env); set(B.T3, 0, 0, Math.sin(w - 5) * 0.4 * env);
      tEye = 0.1 + 0.9 * (1 - env);
      ears(-0.75 * env, 0.45 * env);
      break;
    }
    default: {
      // Standing idle: look around, tail swaying.
      set(B.HEAD, Math.sin(t * 0.23 + seed) * 0.07, Math.sin(t * 0.37 + seed * 3) * 0.38);
      tailSway(t, seed, 0.5, 1);
    }
  }
  // Ear carriage, blinks and the occasional ear flick keep a still cat alive.
  if (tEye > 0.5 && (t + seed * 7) % 4.3 < 0.13) tEye = 0.08;
  const flick = (t + seed * 11) % 6.1 < 0.18 ? 0.35 : 0;
  add(B.EARL, earX, 0, -earOut - flick);
  add(B.EARR, earX, 0, earOut + flick * ((t % 12) < 6 ? 1 : 0));
}

const RESTING = new Set<number>([ANIM.sit, ANIM.watch, ANIM.sleep, ANIM.loaf]);
const NECK_SHARE = 0.45;
const qPrev = new THREE.Quaternion(), qWorld = new THREE.Quaternion(), eul = new THREE.Euler();

/** Advance a rig by dt seconds. `stride` is the distance covered this frame in model units. */
export function poseCat(rig: CatRig, anim: number, stride: number, dt: number, headScale: number, noticed = false) {
  if (anim !== rig.anim) { rig.anim = anim; rig.animTime = 0; }
  rig.time += dt;
  rig.animTime += dt;
  rig.phase += Math.min((stride / strideOf(anim)) * Math.PI * 2, dt * 26);
  target(rig);
  // Relax into a slow blink and lean one cheek toward the viewer.
  if (noticed && (anim === ANIM.sit || anim === ANIM.idle || anim === ANIM.loaf)) {
    const lean = Math.sin(rig.time * 1.35);
    add(B.HEAD, -0.14, 0, lean * 0.21);
    add(B.T3, 0, lean * 0.34);
    slowBlink(rig.time, 0, 6.8);
  }
  // Poses ease into one another; once a gait is under way the legs follow it closely, or the
  // easing would drag the paws along the ground. Settling down to sit or lie is unhurried.
  const moving = anim === ANIM.walk || anim === ANIM.run || anim === ANIM.stalk;
  const rate = moving && rig.animTime > 0.3 ? 60 : RESTING.has(anim) && rig.animTime < 1.5 ? 6 : 13;
  const k = 1 - Math.exp(-dt * rate);
  const r = rig.rot;
  for (let i = 0; i < BONE_COUNT; i++) {
    const o = i * 3;
    r[o] += (T[o] - r[o]) * k;
    r[o + 1] += (T[o + 1] - r[o + 1]) * k;
    r[o + 2] += (T[o + 2] - r[o + 2]) * k;
    rig.bones[i].rotation.set(r[o], r[o + 1], r[o + 2]);
  }
  // A head turn is shared between the neck and the head, as a cat's is: the neck carries a
  // little under half of the pitch and yaw and a share of the tilt, the head the rest.
  const h = B.HEAD * 3;
  // A pose may also dip the neck on its own (its slot in the targets), as a sleeper does to lay
  // the head down with the face still level.
  rig.bones[B.NECK].rotation.set(r[h] * NECK_SHARE + r[B.NECK * 3], r[h + 1] * NECK_SHARE, r[h + 2] * 0.3);
  rig.bones[B.HEAD].rotation.set(r[h] * (1 - NECK_SHARE), r[h + 1] * (1 - NECK_SHARE), r[h + 2] * 0.7);
  // Tail joints: each segment's x is its pitch from the segment before, measured against the
  // level ground, and its y its turn about the upright axis, whatever the pelvis is doing. So
  // a tail laid along the ground and curled round stays on the ground, and a raised tail
  // keeps its curve as the hips rock.
  qPrev.copy(rig.bones[B.HIPS].quaternion).invert();
  let pitch = 0, yaw = 0;
  for (const b of [B.T1, B.T2, B.T3]) {
    pitch += r[b * 3]; yaw += r[b * 3 + 1];
    qWorld.setFromEuler(eul.set(pitch, yaw, r[b * 3 + 2], 'YXZ'));
    rig.bones[b].quaternion.copy(qPrev).multiply(qWorld);
    qPrev.copy(qWorld).invert();
  }
  for (let j = 0; j < 4; j++) {
    rig.slide[j] += (SL[j] - rig.slide[j]) * k;
    const up = LEGS[j].up;
    rig.bones[up].position.z = rig.baseZ[up] + rig.slide[j];
  }
  rig.rootY += (tRootY - rig.rootY) * k;
  rig.bones[B.ROOT].position.y = rig.baseY[B.ROOT] + rig.rootY;
  rig.eye += (tEye - rig.eye) * (1 - Math.exp(-dt * 30));
  rig.bones[B.EYEL].scale.y = rig.eye;
  rig.bones[B.EYER].scale.y = rig.eye;
  rig.bones[B.HEAD].scale.setScalar(headScale * 1.21);
}
