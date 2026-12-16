/**
 * Scene assembly. The renderer is strictly a presenter: it reads the island and the latest
 * snapshots and never writes to the simulation.
 */
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, advance, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { PRESETS } from '../sim/presets';
import { debug } from '../state/debug';
import { live, simNow } from '../state/live';
import { getState, useStore } from '../state/store';
import { audio } from '../audio/engine';
import { Ambient } from './Ambient';
import { atmo, updateAtmosphere } from './atmosphere';
import { CameraRig, camFocus } from './CameraRig';
import { Cats, catWorld } from './Cats';
import { Sky } from './Sky';
import { U, ensureTextures } from './shared';
import { Backdrop, Terrain } from './Terrain';
import { Vegetation } from './Vegetation';
import { FreshWater, Ocean, makeHeightTexture } from './Water';

/** Drives time, light, fog and the shadow frustum once per frame, before anything else updates. */
function Atmosphere() {
  const { scene, gl } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null!);
  const hemi = useRef<THREE.HemisphereLight>(null!);
  const fog = useMemo(() => new THREE.FogExp2(0xffffff, 0.001), []);

  useEffect(() => {
    scene.fog = fog;
    scene.add(sun.current.target);
    return () => { scene.fog = null; };
  }, [scene, fog]);

  // A variance shadow map stores each texel's mean depth and its spread, and three allocates it
  // in half floats: 11 bits over the shadow camera's 440 units is a step of 0.2 units, so the
  // soft edge of a cat's shadow came out as a few flat levels. Swap in full-float targets once
  // three has made its own (it remakes the map on its first render, when the shadow type is
  // set); the light disposes them with the rest of its shadow.
  const floatShadows = gl.extensions.has('EXT_color_buffer_float') && gl.extensions.has('OES_texture_float_linear');
  const floatShadowMap = (shadow: THREE.DirectionalLightShadow) => {
    const n = shadow.mapSize.x;
    const map = new THREE.WebGLRenderTarget(n, n, {
      format: THREE.RGFormat, type: THREE.FloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    const depth = new THREE.DepthTexture(n, n, THREE.FloatType);
    depth.format = THREE.DepthFormat; depth.compareFunction = null;
    depth.minFilter = THREE.NearestFilter; depth.magFilter = THREE.NearestFilter;
    map.depthTexture = depth;
    shadow.map?.depthTexture?.dispose(); shadow.map?.dispose(); shadow.mapPass?.dispose();
    shadow.map = map;
    shadow.mapPass = new THREE.WebGLRenderTarget(n, n, { format: THREE.RGFormat, type: THREE.FloatType });
  };

  useFrame((_, rawDt) => {
    const isl = live.island;
    if (!isl) return;
    const dt = Math.min(rawDt, 0.1);
    U.time.value += dt;
    updateAtmosphere(PRESETS[isl.presetId], simNow(), live.weather, dt);

    const light = sun.current;
    if (floatShadows && light.shadow.map && light.shadow.map.texture.type !== THREE.FloatType) floatShadowMap(light.shadow);
    light.color.copy(U.lightCol.value);
    light.intensity = atmo.lightIntensity;
    // Fit the shadow map to what the camera is looking at, snapped to texels to avoid shimmer.
    // (Variance shadow maps: the map itself is blurred, radius 3 texels with 8 samples, so a shadow's
    // edge is a short even penumbra. Three's PCF, which samples a 5-tap disc rotated by per-pixel
  // noise, left the penumbra a grain of dots at any radius wide enough to hide the texel steps.)
    const range = camFocus.range;
    const cam = light.shadow.camera;
    if (cam.right !== range) {
      cam.left = -range; cam.right = range; cam.top = range; cam.bottom = -range;
      cam.updateProjectionMatrix();
    }
    const texel = (range * 2) / light.shadow.mapSize.x;
    light.shadow.normalBias = Math.min(0.35, texel * 2.0);
    const fx = Math.round(camFocus.point.x / texel) * texel, fz = Math.round(camFocus.point.z / texel) * texel;
    light.target.position.set(fx, 0, fz);
    light.position.set(fx, 0, fz).addScaledVector(U.lightDir.value, 220);
    light.target.updateMatrixWorld();

    hemi.current.color.copy(atmo.hemiSky);
    hemi.current.groundColor.copy(atmo.hemiGround);
    hemi.current.intensity = atmo.hemiIntensity;
    fog.color.copy(U.fogColor.value);
    fog.density = U.fogDensity.value;
  }, -3);

  return (
    <>
      <hemisphereLight ref={hemi} />
      <directionalLight
        ref={sun}
        castShadow
        shadow-mapSize={[1536, 1536]}
        shadow-radius={3}
        shadow-blurSamples={8}
        shadow-bias={-0.00019}
        shadow-camera-near={20}
        shadow-camera-far={460}
      />
    </>
  );
}

/** Adaptive resolution: step the pixel ratio down when frames run long, and cautiously back up. */
function AdaptiveResolution() {
  const setDpr = useThree((s) => s.setDpr);
  const st = useRef({ dpr: Math.min(window.devicePixelRatio || 1, 1.5), acc: 0, n: 0, calm: 0 });
  useEffect(() => { setDpr(st.current.dpr); }, [setDpr]);
  useFrame((_, dt) => {
    const s = st.current;
    if (dt > 0.5) return;
    s.acc += dt;
    s.n++;
    if (s.n < 45) return;
    const avg = s.acc / s.n;
    s.acc = 0;
    s.n = 0;
    const target = 1 / (getState().fps60 ? 60 : 30);
    const max = Math.min(window.devicePixelRatio || 1, 1.5);
    if (avg > target * 1.18 && s.dpr > 0.7) {
      s.dpr = Math.max(0.7, s.dpr - 0.15);
      s.calm = 0;
      setDpr(s.dpr);
    } else if (avg < target * 1.08 && s.dpr < max && ++s.calm > 12) {
      s.dpr = Math.min(max, s.dpr + 0.1);
      s.calm = 0;
      setDpr(s.dpr);
    }
  });
  return null;
}

/** Feeds the audio engine a few times a second; sound follows the camera and the weather. */
function AudioDriver() {
  const { camera } = useThree();
  const acc = useRef(0);
  const dir = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    acc.current += Math.min(dt, 0.2);
    if (acc.current < 0.15) return;
    const isl = live.island;
    if (isl && audio.running) {
      camera.getWorldDirection(dir);
      audio.update(acc.current, {
        island: isl,
        cam: { x: camera.position.x, y: camera.position.y, z: camera.position.z, fx: dir.x, fy: dir.y, fz: dir.z },
        wind: atmo.wind, rain: atmo.rain, day: Math.min(1, Math.max(0, (atmo.sunAlt + 2) / 8)), night: atmo.night, hour: atmo.hour,
        cats: [...catWorld.values()], inWorld: getState().screen === 'world',
      });
    }
    acc.current = 0;
  });
  return null;
}

function IslandLayers() {
  const version = useStore((s) => s.islandVersion);
  const style = useStore((s) => s.style);
  // live.island is replaced, never mutated, so the store's version number is the dependency.
  const island = useMemo(() => live.island, [version]);
  const heightTex = useMemo(() => (island ? makeHeightTexture(island) : null), [island]);
  useEffect(() => () => heightTex?.dispose(), [heightTex]);
  if (!island || !heightTex) return null;
  return (
    <>
      <Terrain island={island} style={style} />
      <Backdrop island={island} />
      <Vegetation island={island} style={style} />
      <Ocean island={island} heightTex={heightTex} />
      <FreshWater island={island} />
      <Ambient island={island} />
    </>
  );
}

export function Scene() {
  ensureTextures();

  // Our own frame clock: 30 FPS by default (optionally 60), and nothing at all while the tab is hidden.
  useEffect(() => {
    let raf = 0, last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const interval = 1000 / (getState().fps60 ? 60 : 30);
      if (now - last < interval - 3) return;
      last = now;
      advance(now / 1000);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <Canvas
      frameloop="never"
      shadows="variance"
      dpr={1}
      gl={{ antialias: true, alpha: false, powerPreference: 'default', stencil: false }}
      camera={{ fov: 42, near: 0.12, far: 9000, position: [0, 60, 160] }}
      onCreated={({ gl, scene, camera }) => {
        if (debug) Object.assign(debug, { gl, scene, camera });
        gl.toneMappingExposure = 0.95;
        gl.setClearColor(0x0b1830);
      }}
    >
      <Atmosphere />
      <AdaptiveResolution />
      <Sky />
      <IslandLayers />
      <Cats />
      <CameraRig />
      <AudioDriver />
    </Canvas>
  );
}
