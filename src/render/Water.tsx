/**
 * Water: the open ocean (animated swell, Fresnel sky reflections, sun glitter, depth gradient and
 * shoreline foam), plus fresh water — ponds, streams and the waterfall. Shaders only; there is no
 * physical ocean simulation.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { PRESETS } from '../sim/presets';
import { CELL, GRID, HALF, N, NO_WATER, WORLD, vx, type Island } from '../sim/terrain';
import { FOG_GLSL, SKY_GLSL, U, skyUniforms } from './shared';

export function makeHeightTexture(isl: Island): THREE.DataTexture {
  const data = new Uint16Array(N * N);
  for (let i = 0; i < N * N; i++) data[i] = THREE.DataUtils.toHalfFloat(isl.height[i]);
  const t = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

const WAVES = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform float uSea;
// Sum of a few directional swells. Returns height; grad receives d/dx, d/dz. The unit sum of
// amplitudes is SWELL_SUM, for normalising crest height.
#define SWELL_SUM (0.328 + 0.3 * uSea * uSea)
float swell(vec2 p, float amp, out vec2 grad) {
  float h = 0.0;
  grad = vec2(0.0);
  vec2 d; float k; float a; float ph;
  // A long rolling swell that only a blow raises.
  d = normalize(vec2(0.9, 0.4));   k = 6.2832 / 64.0; a = 0.3 * uSea * uSea; ph = dot(d, p) * k - uTime * 0.45;
  h += a * sin(ph); grad += d * (a * k * cos(ph));
  d = normalize(vec2(1.0, 0.25));  k = 6.2832 / 38.0; a = 0.16; ph = dot(d, p) * k - uTime * 0.62;
  h += a * sin(ph); grad += d * (a * k * cos(ph));
  d = normalize(vec2(0.75, -0.6)); k = 6.2832 / 23.0; a = 0.09; ph = dot(d, p) * k - uTime * 0.85;
  h += a * sin(ph); grad += d * (a * k * cos(ph));
  d = normalize(vec2(0.3, 1.0));   k = 6.2832 / 13.0; a = 0.05; ph = dot(d, p) * k - uTime * 1.15;
  h += a * sin(ph); grad += d * (a * k * cos(ph));
  d = normalize(vec2(-0.5, 0.8));  k = 6.2832 / 7.5;  a = 0.028; ph = dot(d, p) * k - uTime * 1.6;
  h += a * sin(ph); grad += d * (a * k * cos(ph));
  grad *= amp;
  return h * amp;
}
`;

const oceanVertex = /* glsl */ `
${WAVES}
uniform sampler2D uHeight;
uniform float uWorld;
uniform float uTexN;
varying vec3 vWorld;
varying float vAmp;
float terrain(vec2 p) {
  vec2 uv = ((p + uWorld * 0.5) / uWorld * (uTexN - 1.0) + 0.5) / uTexN;
  return texture2D(uHeight, uv).r;
}
void main() {
  vec3 p = position;
  float depth = -terrain(p.xz);
  float amp = (0.4 + uSea * 1.6) * smoothstep(0.15, 5.0, depth);
  vec2 g;
  p.y += swell(p.xz, amp, g);
  vAmp = amp;
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const oceanFragment = /* glsl */ `
${SKY_GLSL}
${FOG_GLSL}
${WAVES}
uniform sampler2D uHeight;
uniform sampler2D uWaterNormal;
uniform float uWorld;
uniform float uTexN;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uIrr;
uniform float uSpecAmt;
uniform vec2 uWindVec;
uniform float uRain;
varying vec3 vWorld;
varying float vAmp;

void main() {
  vec2 uv = ((vWorld.xz + uWorld * 0.5) / uWorld * (uTexN - 1.0) + 0.5) / uTexN;
  float ground = texture2D(uHeight, uv).r;
  float depth = max(0.0, vWorld.y - ground);
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  // Surface normal: analytic swell plus two scrolling ripple layers that fade with distance.
  vec2 g;
  float hh = swell(vWorld.xz, vAmp, g);
  float rip = (0.3 + uWind * 0.9) * (0.25 + 0.75 * smoothstep(0.0, 1.5, depth));
  vec2 r1 = texture2D(uWaterNormal, vWorld.xz * 0.045 + uWindVec * uTime * 0.012).rg - 0.5;
  vec2 r2 = texture2D(uWaterNormal, vWorld.zx * 0.13 - uWindVec.yx * uTime * 0.02 + 0.3).rg - 0.5;
  vec2 r3 = texture2D(uWaterNormal, vWorld.xz * 0.008 + uTime * 0.003).rg - 0.5;
  g += (r1 * 0.9 + r2 * 0.55 + r3 * 0.7) * rip;
  // Rain dimples the surface: a fine, fast-changing ripple that shows near the camera.
  vec2 r4 = texture2D(uWaterNormal, vWorld.xz * 0.5 + vec2(uTime * 0.07, -uTime * 0.09)).rg - 0.5;
  g += r4 * uRain * 0.55 * smoothstep(70.0, 12.0, dist);
  vec3 Nn = normalize(vec3(-g.x, 1.0, -g.y));

  float ndv = max(dot(Nn, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, Nn);
  R.y = abs(R.y) + 0.02;
  R = normalize(R);
  vec3 refl = skyReflect(R);

  // Body colour: turquoise over the shallows, deepening offshore, lit by the ambient light.
  float absorb = 1.0 - exp(-depth * 0.2);
  vec3 body = mix(uShallow, uDeep, absorb) * uIrr;
  body += uShallow * uIrr * 0.25 * pow(max(dot(Nn.xz, uLightDir.xz), 0.0), 2.0) * vAmp;
  vec3 col = mix(body, refl, fres);

  // Sun glitter.
  float rl = max(dot(R, uLightDir), 0.0);
  float spec = pow(rl, 420.0) * 32.0 + pow(rl, 48.0) * 0.45;
  col += uLightCol * spec * uSpecAmt;

  // Shoreline foam: a lapping edge plus soft bands rolling in over the shallows.
  float n = texture2D(uNoise, vWorld.xz * 0.07 + uTime * 0.008).g;
  float n2 = texture2D(uNoise, vWorld.xz * 0.22 - uTime * 0.013).r;
  float lap = sin(uTime * 0.7 + n * 6.28) * 0.5 + 0.5;
  float edge = 1.0 - smoothstep(0.0, 0.16 + lap * 0.22, depth);
  float bands = smoothstep(0.82, 1.0, sin(depth * 4.2 - uTime * 0.9 + n * 5.0) * 0.5 + 0.5)
    * (1.0 - smoothstep(0.25, 1.9, depth)) * smoothstep(0.3, 0.75, n2 + n * 0.4);
  float foam = clamp(edge * (0.55 + n2 * 0.6) + bands * 0.6, 0.0, 1.0) * step(0.001, depth);
  // Whitecaps: in a blow the crests of the swell break into streaks of foam offshore.
  float crest = smoothstep(0.45, 0.95, hh / max(vAmp * SWELL_SUM, 0.001));
  float caps = crest * smoothstep(0.45, 0.85, uSea) * smoothstep(0.35, 0.7, n2 + n * 0.3) * smoothstep(0.5, 4.0, depth);
  foam = clamp(foam + caps * 0.75, 0.0, 1.0);
  col = mix(col, vec3(1.0) * (uIrr * 0.95 + 0.03), foam);

  float alpha = clamp(mix(1.0 - exp(-depth * 0.85), 1.0, max(fres, foam)) + spec * uSpecAmt, 0.0, 1.0);
  col = applyFog(col, dist);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function oceanGeometry(): THREE.BufferGeometry {
  // Polar grid: fine near the island, stretching to the horizon.
  const radii: number[] = [0];
  let r = 0;
  while (r < 150) { r += 2.4; radii.push(r); }
  while (r < 5200) { r *= 1.16; radii.push(r); }
  const seg = 128;
  const pos = new Float32Array(radii.length * seg * 3);
  for (let i = 0; i < radii.length; i++) for (let j = 0; j < seg; j++) {
    const a = (j / seg) * Math.PI * 2;
    const o = (i * seg + j) * 3;
    pos[o] = Math.cos(a) * radii[i];
    pos[o + 1] = 0;
    pos[o + 2] = Math.sin(a) * radii[i];
  }
  const idx: number[] = [];
  for (let i = 0; i < radii.length - 1; i++) for (let j = 0; j < seg; j++) {
    const a = i * seg + j, b = i * seg + ((j + 1) % seg), c = (i + 1) * seg + j, d = (i + 1) * seg + ((j + 1) % seg);
    if (i === 0) idx.push(a, d, c);
    else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

export function Ocean({ island, heightTex }: { island: Island; heightTex: THREE.Texture }) {
  const geometry = useMemo(oceanGeometry, []);
  const material = useMemo(() => {
    const P = PRESETS[island.presetId].palette;
    return new THREE.ShaderMaterial({
      vertexShader: oceanVertex,
      fragmentShader: oceanFragment,
      uniforms: {
        ...skyUniforms(),
        uTime: U.time, uWind: U.wind, uWindVec: U.windVec, uSea: U.sea, uRain: U.rain, uHeight: { value: heightTex }, uWaterNormal: U.waterNormal,
        uWorld: { value: WORLD }, uTexN: { value: N },
        uShallow: { value: new THREE.Color(P.shallow) }, uDeep: { value: new THREE.Color(P.deep) },
        uLightDir: U.lightDir, uLightCol: U.lightCol, uIrr: U.irr, uSpecAmt: U.specAmt,
        uFogColor: U.fogColor, uFogDensity: U.fogDensity,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }, [island, heightTex]);
  useEffect(() => () => material.dispose(), [material]);
  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />;
}

// ------------------------------------------------------------------ fresh water

const freshVertex = /* glsl */ `
attribute float aDepth;
varying vec3 vWorld;
varying float vDepth;
void main() {
  vWorld = position;
  vDepth = aDepth;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const freshFragment = /* glsl */ `
${SKY_GLSL}
${FOG_GLSL}
uniform sampler2D uWaterNormal;
uniform float uTime;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uIrr;
uniform float uSpecAmt;
uniform float uRain;
varying vec3 vWorld;
varying float vDepth;
void main() {
  if (vDepth < -0.02) discard;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  vec2 r1 = texture2D(uWaterNormal, vWorld.xz * 0.16 + vec2(uTime * 0.02, uTime * 0.011)).rg - 0.5;
  vec2 r2 = texture2D(uWaterNormal, vWorld.zx * 0.41 - vec2(uTime * 0.03, -uTime * 0.017)).rg - 0.5;
  // Rain dimples a pond too.
  vec2 r4 = texture2D(uWaterNormal, vWorld.xz * 0.9 + vec2(uTime * 0.09, -uTime * 0.11)).rg - 0.5;
  vec2 g = (r1 + r2 * 0.6) * 0.22 + r4 * uRain * 0.3 * smoothstep(40.0, 8.0, dist);
  vec3 Nn = normalize(vec3(-g.x, 1.0, -g.y));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(Nn, V), 0.0), 5.0);
  vec3 R = reflect(-V, Nn);
  R.y = abs(R.y) + 0.02;
  vec3 refl = skyReflect(normalize(R));
  float d = max(vDepth, 0.0);
  vec3 body = mix(uShallow, uDeep, 1.0 - exp(-d * 1.6)) * uIrr;
  vec3 col = mix(body, refl, fres);
  float rl = max(dot(normalize(R), uLightDir), 0.0);
  col += uLightCol * (pow(rl, 300.0) * 14.0) * uSpecAmt;
  float edge = (1.0 - smoothstep(0.0, 0.07, d)) * 0.35;
  col = mix(col, uIrr, edge);
  float alpha = clamp(mix(0.25 + (1.0 - exp(-d * 3.0)) * 0.6, 1.0, fres) + edge, 0.0, 1.0);
  col = applyFog(col, dist);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const fallVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vWorld = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

const fallFragment = /* glsl */ `
${FOG_GLSL}
uniform sampler2D uNoise;
uniform float uTime;
uniform vec3 uIrr;
uniform vec3 uTint;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  float fall = vUv.y;
  // Long vertical streaks: noise stretched along the fall, two layers sliding at different speeds.
  float a = texture2D(uNoise, vec2(vUv.x * 0.9, fall * 0.035 - uTime * 0.12)).r;
  float b = texture2D(uNoise, vec2(vUv.x * 2.3 + 0.3, fall * 0.06 - uTime * 0.21)).r;
  float streak = smoothstep(0.3, 0.75, a * 0.65 + b * 0.5);
  float side = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
  // The sheet builds up over the last stretch of the channel, so the calm water whitens into the fall at the lip.
  float alpha = (0.5 + streak * 0.5) * side * smoothstep(0.0, 3.6, fall);
  vec3 col = mix(uTint, vec3(1.0), 0.45 + streak * 0.55) * (uIrr + 0.02);
  col = applyFog(col, length(cameraPosition - vWorld));
  gl_FragColor = vec4(col, alpha * 0.92);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const mistVertex = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uScale;
varying float vAlpha;
void main() {
  float life = fract(uTime * (0.16 + aSeed.w * 0.1) + aSeed.x);
  vec3 p = position;
  p.x += (aSeed.y - 0.5) * (1.2 + life * 3.2);
  p.z += (aSeed.z - 0.5) * (1.2 + life * 3.2);
  p.y += life * (1.2 + aSeed.w * 1.6);
  vAlpha = sin(life * 3.1416) * 0.5;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uScale * (0.9 + life * 2.2) / -mv.z;
}
`;

const mistFragment = /* glsl */ `
uniform vec3 uIrr;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.05, d) * vAlpha;
  gl_FragColor = vec4(uIrr * 0.95 + 0.03, a * 0.55);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function FreshWater({ island }: { island: Island }) {
  const built = useMemo(() => {
    const P = PRESETS[island.presetId].palette;
    const H = island.height, W = island.water;
    const pos: number[] = [], dep: number[] = [];
    const has = (o: number) => W[o] > NO_WATER / 2;
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const o = j * N + i;
      const c = [o, o + 1, o + N, o + N + 1];
      let n = 0, sum = 0;
      for (const q of c) if (has(q)) { n++; sum += W[q]; }
      if (!n) continue;
      const avg = sum / n;
      // A dry corner far below the water is a cliff face (the lip of the fall), not a bank: that
      // cell is left out, or its surface would jut out over the drop as a shelf.
      if (c.some((q) => !has(q) && H[q] < avg - 2)) continue;
      // Dry corners borrow the level of their wet neighbours; the bank hides the overlap.
      const lv = c.map((q) => (has(q) ? W[q] : avg));
      const put = (k: number) => {
        const q = c[k];
        pos.push(vx(q % N), lv[k], vx(Math.floor(q / N)));
        dep.push(lv[k] - H[q]);
      };
      if (((i + j) & 1) === 0) { put(0); put(3); put(1); put(0); put(2); put(3); }
      else { put(0); put(2); put(1); put(1); put(2); put(3); }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(dep, 1));
    const shallow = new THREE.Color(P.shallow).lerp(new THREE.Color(0x9fd8c8), 0.3);
    const material = new THREE.ShaderMaterial({
      vertexShader: freshVertex,
      fragmentShader: freshFragment,
      uniforms: {
        ...skyUniforms(), uTime: U.time, uWaterNormal: U.waterNormal, uRain: U.rain,
        uShallow: { value: shallow }, uDeep: { value: new THREE.Color(P.deep).lerp(shallow, 0.35) },
        uLightDir: U.lightDir, uLightCol: U.lightCol, uIrr: U.irr, uSpecAmt: U.specAmt,
        uFogColor: U.fogColor, uFogDensity: U.fogDensity,
      },
      transparent: true,
      depthWrite: false,
    });

    let fall: { geometry: THREE.BufferGeometry; material: THREE.ShaderMaterial } | null = null;
    let mist: { geometry: THREE.BufferGeometry; material: THREE.ShaderMaterial } | null = null;
    const wf = island.waterfall;
    if (wf) {
      const fp: number[] = [], fu: number[] = [], fi: number[] = [];
      const segs = 14, hw = wf.width / 2;
      const px = -wf.dz, pz = wf.dx;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const along = -1.3 + t * 3.3;                         // from over the end of the channel out over the pool
        const y = along <= 0 ? wf.top + 0.02 : wf.top - (wf.top - wf.bottom + 0.05) * (along / 2) * (along / 2); // level to the lip, then a ballistic arc
        const cx = wf.x + wf.dx * along, cz = wf.z + wf.dz * along;
        const w = hw * (0.85 + t * 0.35);
        fp.push(cx - px * w, y, cz - pz * w, cx + px * w, y, cz + pz * w);
        const len = t * (wf.top - wf.bottom) * 1.4;
        fu.push(0, len, 1, len);
        if (s < segs) { const a = s * 2; fi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
      fg.setAttribute('uv', new THREE.Float32BufferAttribute(fu, 2));
      fg.setIndex(fi);
      fall = {
        geometry: fg,
        material: new THREE.ShaderMaterial({
          vertexShader: fallVertex, fragmentShader: fallFragment,
          uniforms: { uNoise: U.noise, uTime: U.time, uIrr: U.irr, uTint: { value: shallow }, uFogColor: U.fogColor, uFogDensity: U.fogDensity },
          transparent: true, depthWrite: false, side: THREE.DoubleSide,
        }),
      };
      const count = 46;
      const mp = new Float32Array(count * 3), ms = new Float32Array(count * 4);
      const bx = wf.x + wf.dx * 1.8, bz = wf.z + wf.dz * 1.8;
      for (let k = 0; k < count; k++) {
        mp[k * 3] = bx; mp[k * 3 + 1] = wf.bottom + 0.1; mp[k * 3 + 2] = bz;
        for (let q = 0; q < 4; q++) ms[k * 4 + q] = ((Math.sin((k + 1) * (12.9898 + q * 7.233)) * 43758.5453) % 1 + 1) % 1;
      }
      const mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
      mg.setAttribute('aSeed', new THREE.BufferAttribute(ms, 4));
      mist = {
        geometry: mg,
        material: new THREE.ShaderMaterial({
          vertexShader: mistVertex, fragmentShader: mistFragment,
          uniforms: { uTime: U.time, uIrr: U.irr, uScale: { value: 900 } },
          transparent: true, depthWrite: false,
        }),
      };
    }
    return { geometry, material, fall, mist };
  }, [island]);

  useEffect(() => () => {
    built.geometry.dispose();
    built.material.dispose();
    built.fall?.geometry.dispose();
    built.fall?.material.dispose();
    built.mist?.geometry.dispose();
    built.mist?.material.dispose();
  }, [built]);

  return (
    <>
      <mesh geometry={built.geometry} material={built.material} renderOrder={6} />
      {built.fall && <mesh geometry={built.fall.geometry} material={built.fall.material} renderOrder={7} />}
      {built.mist && <points geometry={built.mist.geometry} material={built.mist.material} renderOrder={8} frustumCulled={false} />}
    </>
  );
}

export const cellSize = CELL;
export const halfWorld = HALF;
