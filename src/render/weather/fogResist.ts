// v1.7 weather (docs/SPEC_WEATHER_AND_REAR_VIEW.md 3.4 F-2): lights, reflectors and road markings cut through
// the fog. Once at creation a material gets an onBeforeCompile that replaces three's linear fog factor
// smoothstep(fogNear, fogFar, depth) by smoothstep(fogNear, fogNear + (fogFar − fogNear) × mul, depth), with
// `mul` a uniform object shared by every such material: writing its value changes them all, no recompile.
// 1.0 = the plain fog (CLEAR looks exactly as before). Also the registry of the materials the weather tints
// (wet road colour, sodium lamp pools): their colour / opacity are uniforms too.
import type * as THREE from 'three';
import type { WeatherLook } from '../../config/weather';

export type FogResistKind = 'light' | 'mark';

/** Shared far-end multipliers (Renderer.setWeatherLook writes them). */
export const LIGHT_FOG_MUL = { value: 1 };
export const MARK_FOG_MUL = { value: 1 };

const FOG_FRAGMENT = /* glsl */ `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogNear + ( fogFar - fogNear ) * uFogResist, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;

/** Make `mat` fog-resistant (call once, before it is first drawn). Returns the material. */
export function fogResist<M extends THREE.Material>(mat: M, kind: FogResistKind = 'light'): M {
  if (mat.userData.fogResist) return mat;
  mat.userData.fogResist = kind;
  const uniform = kind === 'light' ? LIGHT_FOG_MUL : MARK_FOG_MUL;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uFogResist = uniform;
    shader.fragmentShader = 'uniform float uFogResist;\n' + shader.fragmentShader.replace('#include <fog_fragment>', FOG_FRAGMENT);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey()}|fogResist-${kind}`;
  return mat;
}

// ---- weather-tinted materials ----

interface Tinted {
  mat: THREE.Material & { color: THREE.Color };
  base: THREE.Color;
}

const roads: Tinted[] = [];
const pools: { mat: THREE.Material; base: number }[] = [];
let current: WeatherLook | null = null;

/** A road surface material: its colour × roadTint (wet asphalt). */
export function registerRoad<M extends THREE.Material & { color: THREE.Color }>(mat: M): M {
  roads.push({ mat, base: mat.color.clone() });
  if (current) mat.color.copy(mat.color).multiplyScalar(current.roadTint);
  return mat;
}

/** A light pool material (sodium lamps): opacity × poolOpacityMul (glare on the wet road). */
export function registerPool<M extends THREE.Material>(mat: M): M {
  pools.push({ mat, base: mat.opacity });
  if (current) mat.opacity = Math.min(1, mat.opacity * current.poolOpacityMul);
  return mat;
}

/** Apply a look to every registered material (uniform values only). */
export function applyWeatherMaterials(look: WeatherLook): void {
  current = look;
  LIGHT_FOG_MUL.value = look.lightFogMul;
  MARK_FOG_MUL.value = look.markFogMul;
  for (const r of roads) r.mat.color.copy(r.base).multiplyScalar(look.roadTint);
  for (const p of pools) p.mat.opacity = Math.min(1, p.base * look.poolOpacityMul);
}
