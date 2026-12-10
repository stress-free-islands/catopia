/** Ambient enrichment drawn locally and cheaply: butterflies, gulls, fireflies, falling blossom and rain. Purely visual. */
import { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Rng, hashString } from '../sim/rng';
import type { Island } from '../sim/terrain';
import { atmo } from './atmosphere';
import { U } from './shared';

const fx = { day: { value: 1 }, night: { value: 0 }, rain: { value: 0 }, petals: { value: 1 }, cam: { value: new THREE.Vector3() } };

const flyerVertex = /* glsl */ `
attribute vec3 aCenter;
attribute vec4 aSeed;     // phase, radius, speed, height wobble
attribute vec3 aTint;
uniform float uTime;
uniform float uFlap;
uniform float uSize;
uniform float uShow;
varying vec3 vCol;
void main() {
  float t = uTime * aSeed.z + aSeed.x * 6.283;
  vec3 c = aCenter + vec3(cos(t) * aSeed.y, sin(t * 1.7 + aSeed.x) * aSeed.w, sin(t) * aSeed.y);
  float heading = -t + (aSeed.z > 0.0 ? 0.0 : 3.1416);
  // Wings hinge along the body axis; position.x is the signed span.
  float flap = sin(uTime * uFlap * (0.8 + aSeed.x * 0.4) + aSeed.x * 40.0) * (uFlap > 6.0 ? 1.1 : 0.45);
  vec3 p = position * uSize * uShow;
  float span = p.x;
  p.x = span * cos(flap);
  p.y += abs(span) * sin(flap);
  float ch = cos(heading), sh = sin(heading);
  vec3 w = c + vec3(p.x * ch + p.z * sh, p.y, -p.x * sh + p.z * ch);
  vCol = aTint;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
const flyerFragment = /* glsl */ `
uniform vec3 uIrr;
varying vec3 vCol;
void main() {
  gl_FragColor = vec4(vCol * (uIrr + 0.04), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function flyers(count: number, wing: number[], place: (i: number, rng: Rng) => { c: [number, number, number]; seed: [number, number, number, number]; tint: THREE.Color }, rng: Rng) {
  const base = new THREE.BufferGeometry();
  base.setAttribute('position', new THREE.Float32BufferAttribute(wing, 3));
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', base.getAttribute('position'));
  const c = new Float32Array(count * 3), s = new Float32Array(count * 4), t = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const p = place(i, rng);
    c.set(p.c, i * 3);
    s.set(p.seed, i * 4);
    t.set([p.tint.r, p.tint.g, p.tint.b], i * 3);
  }
  g.setAttribute('aCenter', new THREE.InstancedBufferAttribute(c, 3));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
  g.setAttribute('aTint', new THREE.InstancedBufferAttribute(t, 3));
  g.instanceCount = count;
  return g;
}

const fireflyVertex = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uShow;
varying float vGlow;
void main() {
  float t = uTime * 0.25 + aSeed.x * 6.283;
  vec3 p = position + vec3(sin(t * 1.3 + aSeed.y * 9.0), sin(t * 0.9 + aSeed.z * 7.0) * 0.5, cos(t * 1.1 + aSeed.w * 5.0)) * 1.4;
  vGlow = smoothstep(0.2, 1.0, sin(uTime * (0.7 + aSeed.y) + aSeed.z * 30.0)) * uShow;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = 70.0 * (0.6 + aSeed.w * 0.6) / -mv.z;
}
`;
const fireflyFragment = /* glsl */ `
varying float vGlow;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  gl_FragColor = vec4(vec3(0.85, 1.0, 0.35) * 2.2, a * a * vGlow);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const rainVertex = /* glsl */ `
attribute float aEnd;
uniform float uTime;
uniform vec3 uCam;
uniform vec2 uWindVec;
uniform float uWind;
void main() {
  vec3 p = position;
  float fall = uTime * (17.0 + fract(p.x * 7.13) * 6.0);
  p.y = mod(p.y - fall, 34.0);
  vec2 slant = uWindVec * (0.35 + uWind * 1.6);
  p.xz += slant * (p.y * 0.25);
  // Wrap the volume around the camera so rain is everywhere the viewer goes.
  p.xz = mod(p.xz - uCam.xz + 28.0, 56.0) - 28.0 + uCam.xz;
  p.y += uCam.y - 13.0;
  p.y -= aEnd * 0.75;
  p.xz -= slant * aEnd * 0.19;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;
const rainFragment = /* glsl */ `
uniform float uRain;
uniform vec3 uIrr;
void main() {
  gl_FragColor = vec4((uIrr * 1.25 + 0.12), 0.5 * uRain);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Blossom petals: each one falls from its own tree's crown, drifts downwind, flutters and
// tumbles, and starts again at the top; more of them show, and they travel further, in a wind.
const petalVertex = /* glsl */ `
attribute vec3 aTree;     // the crown it falls from
attribute vec4 aSeed;     // phase, speed, spin, size
uniform float uTime;
uniform vec2 uWindVec;
uniform float uWind;
uniform float uShow;
varying vec3 vCol;
void main() {
  float speed = 0.16 + aSeed.y * 0.08;
  float u = fract(uTime * speed + aSeed.x);          // 0 at the crown, 1 on the ground
  float ph = uTime * (1.4 + aSeed.z) + aSeed.x * 40.0;
  vec3 p = aTree;
  p.y += 3.4 - u * 4.6 + sin(ph * 0.7) * 0.12;
  p.xz += uWindVec * u * (1.2 + uWind * 7.0) * (0.7 + aSeed.w * 0.6) + vec2(sin(ph), cos(ph * 0.8)) * (0.2 + uWind * 0.3);
  float a = ph * 1.3, b = aSeed.z * 6.283 + uTime * 0.9;
  vec3 q = position * (0.016 + aSeed.w * 0.012) * uShow * smoothstep(0.0, 0.08, u) * smoothstep(1.0, 0.94, u);
  vec3 r1 = vec3(q.x * cos(a) - q.z * sin(a), q.y, q.x * sin(a) + q.z * cos(a));
  vec3 r2 = vec3(r1.x, r1.y * cos(b) - r1.z * sin(b), r1.y * sin(b) + r1.z * cos(b));
  vCol = mix(vec3(1.0, 0.74, 0.84), vec3(1.0, 0.94, 0.96), aSeed.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(p + r2, 1.0);
}
`;

function petals(trees: { x: number; y: number; z: number; s: number }[], each: number, rng: Rng) {
  const count = trees.length * each;
  const g = new THREE.InstancedBufferGeometry();
  // A petal: a small diamond, two triangles, lying in the xz plane.
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -1, 0.8, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 1, -0.8, 0, 0], 3));
  const t = new Float32Array(count * 3), s = new Float32Array(count * 4);
  let i = 0;
  for (const tr of trees) for (let k = 0; k < each; k++, i++) {
    const a = rng.range(0, 6.28), r = rng.range(0.3, 1.9) * tr.s;
    t.set([tr.x + Math.cos(a) * r, tr.y + tr.s * 0.4, tr.z + Math.sin(a) * r], i * 3);
    s.set([rng.next(), rng.next(), rng.next(), rng.next()], i * 4);
  }
  g.setAttribute('aTree', new THREE.InstancedBufferAttribute(t, 3));
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s, 4));
  g.instanceCount = count;
  return g;
}

export function Ambient({ island }: { island: Island }) {
  const { camera } = useThree();
  const built = useMemo(() => {
    const rng = new Rng(hashString(`ambient|${island.presetId}|${island.seed}`));
    const blooms = island.flora.filter((f) => f.kind === 'flower');
    const perches = blooms.length > 20 ? blooms : island.flora.filter((f) => f.kind === 'grass' || f.kind === 'bush');
    const palette = [0xffd24a, 0xff8a3c, 0xffffff, 0x7fb6ff, 0xff7fb2, 0xb48cff].map((h) => new THREE.Color(h));

    // Butterflies hover over the flowers by day.
    const wing = [0, 0, 0.5, 1, 0, 0.6, 0.75, 0, -0.35, 0, 0, 0.5, 0.75, 0, -0.35, 0, 0, -0.3, 0, 0, 0.5, -0.75, 0, -0.35, -1, 0, 0.6, 0, 0, 0.5, 0, 0, -0.3, -0.75, 0, -0.35];
    const butterflies = perches.length
      ? flyers(Math.min(46, Math.max(12, Math.floor(perches.length / 60))), wing, (_i, r) => {
          const f = perches[r.int(0, perches.length - 1)];
          return { c: [f.x, f.y + r.range(0.5, 1.3), f.z], seed: [r.next(), r.range(0.5, 1.8), r.range(0.5, 1.1) * (r.chance(0.5) ? 1 : -1), r.range(0.15, 0.5)], tint: palette[r.int(0, palette.length - 1)] };
        }, rng)
      : null;

    // Gulls wheel slowly high above the shore.
    const gullWing = [0, 0, 0.35, 1.6, 0, 0.1, 0.5, 0, -0.3, 0, 0, 0.35, 0.5, 0, -0.3, 0, 0, -0.45, 0, 0, 0.35, -0.5, 0, -0.3, -1.6, 0, 0.1, 0, 0, 0.35, 0, 0, -0.45, -0.5, 0, -0.3];
    const gulls = flyers(island.presetId === 'northern' ? 9 : 13, gullWing, (_i, r) => {
      const a = r.range(0, 6.28), d = r.range(15, 70);
      return { c: [Math.cos(a) * d, r.range(16, 42), Math.sin(a) * d], seed: [r.next(), r.range(18, 46), r.range(0.05, 0.11) * (r.chance(0.5) ? 1 : -1), r.range(0.5, 2.5)], tint: new THREE.Color(0.95, 0.95, 0.97) };
    }, rng);

    // Fireflies drift through the groves after dark.
    const homes = island.flora.filter((f) => f.kind === 'bush' || f.kind === 'fern' || f.kind === 'reed');
    const n = Math.min(90, homes.length);
    const fp = new Float32Array(n * 3), fs = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const f = homes[rng.int(0, homes.length - 1)];
      fp.set([f.x + rng.range(-2, 2), f.y + rng.range(0.4, 1.8), f.z + rng.range(-2, 2)], i * 3);
      fs.set([rng.next(), rng.next(), rng.next(), rng.next()], i * 4);
    }
    const fireflies = new THREE.BufferGeometry();
    fireflies.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    fireflies.setAttribute('aSeed', new THREE.BufferAttribute(fs, 4));

    const drops = 3500;   // dense enough to read as rain on screen; still one cheap draw call
    const rp = new Float32Array(drops * 6), re = new Float32Array(drops * 2);
    for (let i = 0; i < drops; i++) {
      const x = rng.range(0, 56), y = rng.range(0, 34), z = rng.range(0, 56);
      rp.set([x, y, z, x, y, z], i * 6);
      re[i * 2 + 1] = 1;
    }
    const rain = new THREE.BufferGeometry();
    rain.setAttribute('position', new THREE.BufferAttribute(rp, 3));
    rain.setAttribute('aEnd', new THREE.BufferAttribute(re, 1));

    // Petals drift down from the cherry trees all day and night.
    const cherries = island.flora.filter((f) => f.kind === 'sakura');
    const blossom = cherries.length ? petals(cherries, 7, rng) : null;

    const flyMat = (flap: number, size: number, show: { value: number }) => new THREE.ShaderMaterial({
      vertexShader: flyerVertex, fragmentShader: flyerFragment, side: THREE.DoubleSide,
      uniforms: { uTime: U.time, uFlap: { value: flap }, uSize: { value: size }, uShow: show, uIrr: U.irr },
    });
    return {
      butterflies, gulls, fireflies, rain, blossom,
      butterflyMat: flyMat(11, 0.11, fx.day), gullMat: flyMat(2.2, 0.5, fx.day),
      petalMat: new THREE.ShaderMaterial({
        vertexShader: petalVertex, fragmentShader: flyerFragment, side: THREE.DoubleSide,
        uniforms: { uTime: U.time, uWindVec: U.windVec, uWind: U.wind, uShow: fx.petals, uIrr: U.irr },
      }),
      fireflyMat: new THREE.ShaderMaterial({
        vertexShader: fireflyVertex, fragmentShader: fireflyFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: U.time, uShow: fx.night },
      }),
      rainMat: new THREE.ShaderMaterial({
        vertexShader: rainVertex, fragmentShader: rainFragment, transparent: true, depthWrite: false,
        uniforms: { uTime: U.time, uCam: fx.cam, uWindVec: U.windVec, uWind: U.wind, uRain: fx.rain, uIrr: U.irr },
      }),
    };
  }, [island]);

  useEffect(() => () => {
    built.butterflies?.dispose(); built.gulls.dispose(); built.fireflies.dispose(); built.rain.dispose(); built.blossom?.dispose();
    built.butterflyMat.dispose(); built.gullMat.dispose(); built.fireflyMat.dispose(); built.rainMat.dispose(); built.petalMat.dispose();
  }, [built]);

  useFrame(() => {
    const dry = 1 - Math.min(1, atmo.rain * 2.5);
    fx.day.value = Math.min(1, Math.max(0, (atmo.sunAlt - 1) / 6)) * dry;
    fx.night.value = atmo.night * dry;
    fx.rain.value = atmo.rain;
    fx.petals.value = 0.75 + atmo.gust * 0.5;   // a breeze shakes more blossom loose
    fx.cam.value.copy(camera.position);
  });

  return (
    <>
      {built.blossom && <mesh geometry={built.blossom} material={built.petalMat} frustumCulled={false} />}
      {built.butterflies && <mesh geometry={built.butterflies} material={built.butterflyMat} frustumCulled={false} />}
      <mesh geometry={built.gulls} material={built.gullMat} frustumCulled={false} />
      <points geometry={built.fireflies} material={built.fireflyMat} frustumCulled={false} renderOrder={9} />
      <lineSegments geometry={built.rain} material={built.rainMat} frustumCulled={false} renderOrder={10} />
    </>
  );
}
