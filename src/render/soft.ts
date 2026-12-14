/**
 * The soft, stylised shading shared by the ground, the plants and the cats. Light wraps a little
 * way around a surface before it falls into shade, as it does on felt or fur, so a rounded form
 * reads as one gentle gradient rather than a bright side and a dark side.
 */
import * as THREE from 'three';

/** Patch a Lambert material's shader (inside onBeforeCompile) to the wrapped diffuse term. */
export function softLight(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <lights_lambert_pars_fragment>',
    THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
      'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
      'float dotNL = saturate( dot( geometryNormal, directLight.direction ) * 0.62 + 0.38 ); dotNL *= dotNL;',
    ),
  );
}
