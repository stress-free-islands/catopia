/** Sky dome: gradient atmosphere, sun and moon, layered clouds, stars, rainbow and aurora in one shader. */
import { useMemo } from 'react';
import * as THREE from 'three';
import { SKY_GLSL, U, skyUniforms } from './shared';

const vertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}
`;

const fragment = /* glsl */ `
${SKY_GLSL}
uniform vec3 uMoonDir;
uniform vec3 uSunCol;
uniform float uTime;
uniform float uStars;
uniform float uAurora;
uniform float uRainbow;
uniform float uSunVis;
uniform float uMoonVis;
varying vec3 vDir;

float hash3(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

vec3 hsv(float h, float s, float v) {
  vec3 k = abs(fract(vec3(h) + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return v * mix(vec3(1.0), clamp(k - 1.0, 0.0, 1.0), s);
}

void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyBase(d);
  float up = smoothstep(-0.02, 0.03, d.y);
  float y = max(d.y, 0.0);

  // Stars and a faint band of milky light.
  if (uStars > 0.01) {
    vec3 p = d * 190.0;
    vec3 ip = floor(p);
    float h = hash3(ip);
    vec3 off = vec3(hash3(ip + 3.1), hash3(ip + 7.7), hash3(ip + 11.3)) - 0.5;
    float s = smoothstep(0.22, 0.0, length(fract(p) - 0.5 - off * 0.5)) * step(0.972, h);
    float tw = 0.65 + 0.35 * sin(uTime * (1.5 + h * 3.0) + h * 90.0);
    float milky = cloudFbm(d.xz / (abs(d.y) + 0.4) * 0.35 + 3.0, 3);
    col += (vec3(0.85, 0.9, 1.0) * s * tw * 1.6 + vec3(0.3, 0.36, 0.55) * smoothstep(0.5, 0.8, milky) * 0.08) * uStars * up;
  }

  // Aurora curtains to the north.
  if (uAurora > 0.01 && d.y > 0.02) {
    vec2 uv = d.xz / (d.y + 0.3);
    float n = cloudFbm(vec2(uv.x * 0.08 + uTime * 0.004, uv.y * 0.03), 3);
    float band = sin(uv.x * 2.4 + n * 9.0 + uTime * 0.07);
    float curtain = smoothstep(0.35, 1.0, band);
    float rays = 0.55 + 0.45 * texture2D(uNoise, vec2(uv.x * 0.9 + uTime * 0.01, 0.37)).g;
    float hgt = smoothstep(0.04, 0.3, d.y) * smoothstep(0.95, 0.35, d.y);
    float north = smoothstep(-0.25, 0.5, -d.z);
    vec3 ac = mix(vec3(0.15, 1.0, 0.55), vec3(0.55, 0.25, 0.95), smoothstep(0.25, 0.8, d.y + n * 0.2));
    col += ac * curtain * rays * hgt * north * uAurora * 0.55;
  }

  // Sun and moon.
  float cs = dot(d, uSunDir);
  float sunAng = acos(clamp(cs, -1.0, 1.0));
  vec3 sun = uSunCol * (smoothstep(0.026, 0.02, sunAng) * 26.0 + exp(-sunAng * sunAng * 420.0) * 2.2) * uSunVis * up;
  float cm = dot(d, uMoonDir);
  float moonAng = acos(clamp(cm, -1.0, 1.0));
  float crater = texture2D(uNoise, d.xy * 6.0 + d.zx * 3.0).b;
  vec3 moon = vec3(0.95, 0.94, 0.86) * (smoothstep(0.032, 0.028, moonAng) * (1.1 + crater * 0.7) + exp(-moonAng * moonAng * 160.0) * 0.22) * uMoonVis * up;
  col += sun + moon;

  // Rainbow opposite the sun.
  if (uRainbow > 0.01) {
    float ra = degrees(acos(clamp(dot(d, -uSunDir), -1.0, 1.0)));
    float band = smoothstep(39.6, 40.6, ra) * smoothstep(43.2, 42.2, ra);
    vec3 rb = hsv(0.78 * (1.0 - clamp((ra - 40.0) / 2.8, 0.0, 1.0)), 0.75, 1.0);
    col += rb * band * uRainbow * 0.3 * smoothstep(-0.01, 0.12, d.y) * (0.5 + 0.5 * length(uHorizon));
  }

  // Clouds: two scales of noise, lit from the sun side with a silver lining.
  float fade = smoothstep(0.0, 0.2, y);
  if (fade > 0.001) {
    vec2 uv = d.xz / (y + 0.12);
    vec2 p = uv * 0.1 + uCloudOff;
    float base = cloudFbm(p, 5);
    float wisp = cloudFbm(p * 3.3 + vec2(uTime * 0.0015, 0.0), 3);
    float dens = base * 0.78 + wisp * 0.22;
    float cov = mix(0.74, 0.3, uCover);
    float a = smoothstep(cov, cov + 0.2, dens);
    vec2 sdir = normalize(uSunDir.xz + vec2(1e-4)) * 0.012;
    float toward = cloudFbm(p + sdir, 4) * 0.78 + wisp * 0.22;
    float lit = clamp(0.55 + (dens - toward) * 7.0, 0.0, 1.0);
    float thick = smoothstep(cov, cov + 0.45, dens);
    vec3 cc = mix(uCloudDark, uCloudLit, clamp(lit * 1.1 - thick * 0.45 + 0.2, 0.0, 1.0));
    cc += uGlowCol * pow(max(cs, 0.0), 10.0) * (1.0 - thick) * 1.6;
    cc = mix(uHorizon, cc, smoothstep(0.0, 0.35, y));
    // High cirrus streaks.
    float cir = cloudFbm(vec2(uv.x * 0.03 + uCloudOff.x * 0.6, uv.y * 0.11 + uCloudOff.y * 0.6) + 7.0, 4);
    float ca = smoothstep(0.52, 0.8, cir) * 0.35 * (1.0 - uCover * 0.5);
    col = mix(col, mix(uCloudLit, uHorizon, 0.35), ca * fade);
    col = mix(col, cc, a * fade);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function Sky() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        uniforms: {
          ...skyUniforms(),
          uMoonDir: U.moonDir, uSunCol: U.sunCol, uTime: U.time, uStars: U.stars, uAurora: U.aurora,
          uRainbow: U.rainbow, uSunVis: U.sunVis, uMoonVis: U.moonVis,
        },
        side: THREE.BackSide,
        depthTest: false,
        depthWrite: false,
        fog: false,
      }),
    [],
  );
  const geometry = useMemo(() => new THREE.SphereGeometry(1, 48, 24), []);
  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={-1000} />;
}
