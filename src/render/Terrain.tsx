/**
 * The island's terrain in either look, and the distant mountain silhouettes of the northern
 * preset. Soft: a smooth surface sharing the simulation grid, its colours painted per pixel so
 * biomes meet along crisp, slightly wandering lines instead of blurring across a grid cell.
 * Low-poly: the same triangles as separate flat facets, one colour each.
 */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { Noise2D } from '../sim/noise';
import { PRESETS } from '../sim/presets';
import { hashString, Rng } from '../sim/rng';
import { BIOME, CELL, GRID, HALF, N, vx, type Island } from '../sim/terrain';
import type { Style } from '../state/store';
import { U } from './shared';

export function Terrain({ island, style }: { island: Island; style: Style }) {
  const { geometry, material } = useMemo(() => {
    const P = PRESETS[island.presetId].palette;
    const H = island.height, B = island.biome;
    const noise = new Noise2D(hashString(`colour|${island.seed}`));
    const col = (h: number) => new THREE.Color(h);
    const sand = col(P.sand), sandWet = col(P.sandWet), grassA = col(P.grassA), grassB = col(P.grassB);
    const meadow = col(P.meadow), forest = col(P.forest), alt = col(P.alt), rock = col(P.rock), rockDark = col(P.rockDark), bed = col(P.bed);

    // Per-vertex base colour from biome, height and a little noise.
    const vc = new Float32Array(N * N * 3), tex = new Float32Array(N * N * 4);
    const c = new THREE.Color();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const o = j * N + i, h = H[o];
      const n = noise.get(vx(i) / 9, vx(j) / 9) * 0.5 + 0.5;
      switch (B[o]) {
        case BIOME.sand: {
          const dry = THREE.MathUtils.smoothstep(h, 0.02, 0.5);
          c.copy(sandWet).lerp(sand, dry);
          if (h < 0) c.multiplyScalar(Math.max(0.55, 1 + h * 0.06));
          break;
        }
        case BIOME.rock: c.copy(rock).lerp(rockDark, n); break;
        case BIOME.meadow: c.copy(meadow).lerp(grassA, n * 0.5); break;
        case BIOME.forest: c.copy(forest).lerp(grassB, n * 0.4); break;
        case BIOME.alt: c.copy(alt).lerp(grassA, 0.35 + n * 0.3); break;
        case BIOME.bed: c.copy(bed).lerp(sandWet, n * 0.4); break;
        default: c.copy(grassA).lerp(grassB, n);
      }
      vc[o * 3] = c.r; vc[o * 3 + 1] = c.g; vc[o * 3 + 2] = c.b;
      tex[o * 4] = c.r; tex[o * 4 + 1] = c.g; tex[o * 4 + 2] = c.b; tex[o * 4 + 3] = B[o];
    }
    if (style === 'lowpoly') {
      // Hand-cut facets: each triangle has its own three corners, so one normal and one colour.
      const tris = GRID * GRID * 2;
      const pos = new Float32Array(tris * 9), nor = new Float32Array(tris * 9), colors = new Float32Array(tris * 9);
      const rng = new Rng(hashString(`facets|${island.seed}`));
      const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), e = new THREE.Vector3(), nrm = new THREE.Vector3();
      let k = 0;
      const tri = (o0: number, o1: number, o2: number) => {
        a.set(vx(o0 % N), H[o0], vx(Math.floor(o0 / N)));
        b.set(vx(o1 % N), H[o1], vx(Math.floor(o1 / N)));
        d.set(vx(o2 % N), H[o2], vx(Math.floor(o2 / N)));
        nrm.copy(b).sub(a).cross(e.copy(d).sub(a)).normalize();
        // One colour per facet: the average of its corners, nudged for a hand-cut look.
        let r = 0, g = 0, bl = 0;
        for (const o of [o0, o1, o2]) { r += vc[o * 3]; g += vc[o * 3 + 1]; bl += vc[o * 3 + 2]; }
        const jit = 0.94 + rng.next() * 0.12;
        r = (r / 3) * jit; g = (g / 3) * jit; bl = (bl / 3) * jit;
        for (const p of [a, b, d]) {
          pos[k] = p.x; pos[k + 1] = p.y; pos[k + 2] = p.z;
          nor[k] = nrm.x; nor[k + 1] = nrm.y; nor[k + 2] = nrm.z;
          colors[k] = r; colors[k + 1] = g; colors[k + 2] = bl;
          k += 3;
        }
      };
      // Same diagonal split as triHeight() in the simulation, so cats stand exactly on this surface.
      for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
        const o = j * N + i;
        if (((i + j) & 1) === 0) { tri(o, o + N + 1, o + 1); tri(o, o + N, o + N + 1); }
        else { tri(o, o + N, o + 1); tri(o + 1, o + N, o + N + 1); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      g.computeBoundingSphere();
      return { geometry: g, material: new THREE.MeshLambertMaterial({ vertexColors: true }) };
    }

    // The colour grid as a texture, the biome in alpha: the shader blends shades smoothly inside a
    // biome and switches crisply between biomes, where vertex colours alone would smear a rock
    // outcrop or a sandy patch into a blurry stain across the surrounding grass.
    const colours = new THREE.DataTexture(tex, N, N, THREE.RGBAFormat, THREE.FloatType);
    colours.magFilter = colours.minFilter = THREE.NearestFilter;
    colours.needsUpdate = true;

    const pos = new Float32Array(vc.length);
    for (let o = 0; o < N * N; o++) {
      pos[o * 3] = vx(o % N);
      pos[o * 3 + 1] = H[o];
      pos[o * 3 + 2] = vx(Math.floor(o / N));
    }
    const indices: number[] = [];
    const tri = (a: number, b: number, c: number) => indices.push(a, b, c);
    // Same diagonal split as triHeight() in the simulation, so cats stand exactly on this surface.
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const o = j * N + i;
      if (((i + j) & 1) === 0) { tri(o, o + N + 1, o + 1); tri(o, o + N, o + N + 1); }
      else { tri(o, o + N, o + 1); tri(o + 1, o + N, o + N + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    g.computeBoundingSphere();

    const material = new THREE.MeshLambertMaterial();
    material.customProgramCacheKey = () => 'terrain-painted';
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uColours = { value: colours };
      shader.uniforms.uNoise = U.noise;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGrid;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  vGrid = (position.xz + ${HALF.toFixed(1)}) / ${CELL.toFixed(6)};`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec2 vGrid;
uniform sampler2D uColours;
uniform sampler2D uNoise;
vec4 gridColour(ivec2 at) { return texelFetch(uColours, clamp(at, ivec2(0), ivec2(${GRID})), 0); }`)
        .replace('#include <color_fragment>', `
  // Each grid point owns the ground nearest it; the borders between them wander with a little noise.
  vec2 wob = (texture2D(uNoise, vGrid * 0.031).rg - 0.5) * 1.1;
  vec2 gp = vGrid + wob - 0.5;
  vec2 cell = floor(gp), f = gp - cell;
  ivec2 c0 = ivec2(cell);
  vec4 s00 = gridColour(c0), s10 = gridColour(c0 + ivec2(1, 0)), s01 = gridColour(c0 + ivec2(0, 1)), s11 = gridColour(c0 + ivec2(1, 1));
  float e = clamp(fwidth(gp.x + gp.y) * 0.6, 0.06, 0.5);
  vec2 hard = smoothstep(0.5 - e, 0.5 + e, f);
  vec3 crisp = mix(mix(s00.rgb, s10.rgb, hard.x), mix(s01.rgb, s11.rgb, hard.x), hard.y);
  // Inside one biome the shades blend smoothly; only where biomes differ is the border drawn crisply.
  vec2 g2 = vGrid - 0.5;
  vec2 cell2 = floor(g2), f2 = g2 - cell2;
  ivec2 d0 = ivec2(cell2);
  vec3 smoothCol = mix(mix(gridColour(d0).rgb, gridColour(d0 + ivec2(1, 0)).rgb, f2.x), mix(gridColour(d0 + ivec2(0, 1)).rgb, gridColour(d0 + ivec2(1, 1)).rgb, f2.x), f2.y);
  float differ = step(0.5, abs(s00.a - s10.a) + abs(s00.a - s01.a) + abs(s00.a - s11.a));
  diffuseColor.rgb *= mix(smoothCol, crisp, differ);`);
    };
    material.userData.colours = colours;
    return { geometry: g, material };
  }, [island, style]);

  useEffect(() => () => { geometry.dispose(); material.dispose(); (material.userData.colours as THREE.Texture | undefined)?.dispose(); }, [geometry, material]);
  return <mesh geometry={geometry} material={material} receiveShadow castShadow />;
}

/** Far-off mountain silhouettes for the northern preset; they sit in the haze and never block the sunset. */
export function Backdrop({ island }: { island: Island }) {
  const geometry = useMemo(() => {
    if (island.presetId !== 'northern') return null;
    const rng = new Rng(hashString(`backdrop|${island.seed}`));
    const noise = new Noise2D(rng.u32());
    const pos: number[] = [];
    // Two ridgelines to the north and east.
    for (const ridge of [{ r: 760, h: 150, a0: -2.5, a1: -0.25 }, { r: 980, h: 250, a0: -2.2, a1: 0.25 }]) {
      const steps = 46;
      let prev: [number, number, number, number, number] | null = null;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const ang = ridge.a0 + (ridge.a1 - ridge.a0) * t;
        const env = Math.sin(t * Math.PI);
        const h = ridge.h * env * (0.45 + 0.55 * Math.abs(noise.fbm(t * 7 + ridge.r, 0.3, 4))) + (s % 2 ? ridge.h * 0.12 * env : 0);
        const x = Math.cos(ang) * ridge.r, z = Math.sin(ang) * ridge.r;
        const bx = Math.cos(ang) * (ridge.r - 150), bz = Math.sin(ang) * (ridge.r - 150);
        if (prev) {
          pos.push(prev[3], -2, prev[4], bx, -2, bz, prev[0], prev[1], prev[2]);
          pos.push(bx, -2, bz, x, h, z, prev[0], prev[1], prev[2]);
        }
        prev = [x, h, z, bx, bz];
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }, [island]);
  const material = useMemo(() => new THREE.MeshLambertMaterial({ color: 0x4f6274, side: THREE.DoubleSide }), []);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return <mesh geometry={geometry} material={material} frustumCulled={false} />;
}
