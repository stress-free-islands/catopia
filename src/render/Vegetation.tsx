/** Instanced vegetation and rocks with a subtle, shared wind sway in the vertex shader. */
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { PRESETS, type FloraKind } from '../sim/presets';
import type { FloraItem, Island } from '../sim/terrain';
import type { Style } from '../state/store';
import { CASTS_SHADOW, VARIANTS, buildFlora } from './flora';
import { U } from './shared';
import { softLight } from './soft';

const sharedMaterials = new Map<string, THREE.MeshLambertMaterial>();
/** Ground cover shrinks away right in front of the lens so a blade of grass never fills a close-up. */
const GROUND_COVER: Partial<Record<FloraKind, boolean>> = { grass: true, fern: true, flower: true, reed: true, bush: true };

function floraMaterial(nearFade: boolean, soft: boolean): THREE.MeshLambertMaterial {
  const key = `flora-${nearFade ? 'near' : 'far'}-${soft ? 'soft' : 'poly'}`;
  const cached = sharedMaterials.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  if (nearFade) mat.defines = { NEAR_FADE: '' };
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    if (soft) softLight(shader);
    shader.uniforms.uTime = U.time;
    shader.uniforms.uWind = U.wind;
    shader.uniforms.uWindVec = U.windVec;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aSway;
attribute float aTint;
uniform float uTime;
uniform float uWind;
uniform vec2 uWindVec;`)
      .replace('#include <color_vertex>', `#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
  vColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, aTint);
#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 wpos = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
  float ph = wpos.x * 0.21 + wpos.z * 0.17;
  float gust = sin(uTime * 1.1 + ph) * 0.55 + sin(uTime * 2.3 + ph * 1.9) * 0.3 + 0.45;
  vec3 off = vec3(uWindVec.x, 0.0, uWindVec.y) * (aSway * (0.25 + uWind) * gust);
  float sc = dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz);
  transformed += vec3(dot(off, instanceMatrix[0].xyz), dot(off, instanceMatrix[1].xyz), dot(off, instanceMatrix[2].xyz)) / sc;
  #ifdef NEAR_FADE
    vec3 root = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    transformed *= smoothstep(0.9, 3.0, distance(cameraPosition, root));
  #endif
#endif`);
  };
  sharedMaterials.set(key, mat);
  return mat;
}

function variantOf(f: FloraItem): number {
  if (f.kind === 'palm') {
    const lean = Math.hypot(f.lx, f.lz);
    return lean < 0.12 ? 0 : lean < 0.28 ? 1 : 2;
  }
  return Math.min(VARIANTS[f.kind] - 1, Math.floor(f.v * VARIANTS[f.kind]));
}

export function Vegetation({ island, style }: { island: Island; style: Style }) {
  const meshes = useMemo(() => {
    const soft = style === 'soft';
    const preset = PRESETS[island.presetId];
    const P = preset.palette;
    const groups = new Map<string, FloraItem[]>();
    for (const f of island.flora) {
      const key = `${f.kind}|${variantOf(f)}`;
      let list = groups.get(key);
      if (!list) groups.set(key, (list = []));
      list.push(f);
    }
    const out: THREE.InstancedMesh[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
    const flowers = P.flowers.map((h) => new THREE.Color(h));
    for (const [key, list] of groups) {
      const [kind, v] = key.split('|') as [FloraKind, string];
      const geometry = buildFlora(kind, Number(v), P, island.presetId, soft);
      const mesh = new THREE.InstancedMesh(geometry, floraMaterial(!!GROUND_COVER[kind], soft), list.length);
      list.forEach((f, i) => {
        // Palms bow along +X in model space; turn that toward the sea.
        const rot = kind === 'palm' && (f.lx || f.lz) ? Math.atan2(-f.lz, f.lx) : f.r;
        q.setFromAxisAngle(yAxis, rot);
        const sink = kind === 'boulder' ? 0.25 * f.s : kind === 'rock' ? 0.06 : 0.03;
        p.set(f.x, f.y - sink, f.z);
        s.set(f.s, f.s * (0.9 + f.c * 0.22), f.s);
        mesh.setMatrixAt(i, m.compose(p, q, s));
        if (kind === 'flower') col.copy(flowers[Math.floor(f.c * flowers.length) % flowers.length]);
        else {
          const g = 0.84 + f.c * 0.3;
          col.setRGB(g * (1 + (f.v - 0.5) * 0.12), g, g * (1 - (f.v - 0.5) * 0.12));
        }
        mesh.setColorAt(i, col);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = CASTS_SHADOW[kind];
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      out.push(mesh);
    }
    return out;
  }, [island, style]);

  useEffect(() => () => {
    for (const mesh of meshes) { mesh.geometry.dispose(); mesh.dispose(); }
  }, [meshes]);

  return <>{meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />)}</>;
}
